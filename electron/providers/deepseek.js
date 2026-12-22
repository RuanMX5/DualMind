// DeepSeek (API compatible con OpenAI) con streaming SSE y herramientas.
// Sin límite de rondas: el modelo trabaja hasta terminar o hasta que el
// usuario lo detenga. Cada respuesta guarda su transcripción exacta para que
// los siguientes mensajes recuerden lo que se leyó e hizo.
const { StringDecoder } = require('string_decoder');
const axios = require('axios');
const { openAITools, executeTool } = require('../tools');
const { toTurns, assistantTextFor, systemPrompt } = require('../history');
const { workDir } = require('../fileTools');
const shell = require('../shell');
const { AppError, abortError, isAbort } = require('./errors');
const { CONTINUE_NOTE, CANCELLED_PREFIX, isInternalText, sleep, throttleSave } = require('./turns');

const BASE_URL = 'https://api.deepseek.com';
const CONTEXT_WINDOW = 1000000;
const MAX_OUTPUT_TOKENS = 393216; // máximo que admite la API (384K)
const COMPACT_AT = 850000; // tokens estimados a partir de los que se libera contexto
const INACTIVITY_MS = 5 * 60 * 1000;
const MAX_RETRIES = 4;
const IMAGE_TOKENS_ESTIMATE = 1600;

// Precios oficiales (USD por millón de tokens): [caché, sin caché, salida].
// Hora punta: lunes a viernes 01:00–04:00 y 06:00–10:00 UTC.
const PRICES = {
  'deepseek-flash': { offpeak: [0.003, 0.15, 0.6], peak: [0.006, 0.3, 1.2] },
  'deepseek-v4-pro': { offpeak: [0.022, 0.66, 1.98], peak: [0.044, 1.32, 3.96] },
};

function priceTable(model) {
  if (PRICES[model]) return PRICES[model];
  if (/pro/i.test(model)) return PRICES['deepseek-v4-pro'];
  if (/flash|chat/i.test(model)) return PRICES['deepseek-flash'];
  return null;
}

function isPeak(date) {
  const day = date.getUTCDay();
  if (day === 0 || day === 6) return false;
  const h = date.getUTCHours();
  return (h >= 1 && h < 4) || (h >= 6 && h < 10);
}

// Coste de una llamada separado en entrada y salida.
function roundCostParts(model, usage, date) {
  const table = priceTable(model);
  if (!table) return null;
  const [hit, miss, out] = isPeak(date) ? table.peak : table.offpeak;
  const hitTokens = usage.prompt_cache_hit_tokens || 0;
  const missTokens = usage.prompt_cache_miss_tokens ?? Math.max(0, (usage.prompt_tokens || 0) - hitTokens);
  return { input: (hitTokens * hit + missTokens * miss) / 1e6, output: ((usage.completion_tokens || 0) * out) / 1e6 };
}

function roundCost(model, usage, date) {
  const parts = roundCostParts(model, usage, date);
  return parts ? parts.input + parts.output : null;
}

// Solo la familia Flash ve imágenes (V4 Pro no).
function hasVision(model) {
  return /flash/i.test(model || '');
}

async function readBody(stream) {
  if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return String(stream || '');
  let text = '';
  for await (const chunk of stream) text += chunk.toString('utf-8');
  return text;
}

async function toAppError(err, signal) {
  if (isAbort(err, signal)) return abortError();
  if (err instanceof AppError) return err;
  if (err.response) {
    const status = err.response.status;
    let detail = '';
    try {
      const body = await readBody(err.response.data);
      const parsed = JSON.parse(body);
      detail = parsed?.error?.message || body;
    } catch {
      detail = '';
    }
    if (status === 401) return new AppError('La API key de DeepSeek no es válida o ha caducado.', 'UNAUTHORIZED');
    if (status === 402) return new AppError('Tu cuenta de DeepSeek no tiene saldo suficiente.', 'NO_BALANCE');
    if (status === 429) return new AppError('DeepSeek está limitando las peticiones. Espera unos segundos y reintenta.', 'RATE_LIMIT');
    if (status >= 500) return new AppError(`DeepSeek no está disponible ahora mismo (${status}). Reintenta en un momento.`, 'SERVER');
    if (status === 400 && /context|too long|maximum.*length/i.test(detail)) {
      return new AppError(`La conversación supera el contexto máximo del modelo. Usa "Compactar en un chat nuevo" en el menú de la conversación. (${detail})`, 'CONTEXT_FULL');
    }
    return new AppError(`DeepSeek respondió ${status}: ${detail || err.message}`, 'API');
  }
  if (['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE'].includes(err.code)) {
    return new AppError('No se pudo conectar con DeepSeek. Revisa tu conexión a internet.', 'NETWORK');
  }
  if (err.code === 'ECONNABORTED') return new AppError('DeepSeek tardó demasiado en responder.', 'TIMEOUT');
  return new AppError(err.message || String(err));
}

function retryable(err) {
  if (err instanceof AppError) return ['RATE_LIMIT', 'SERVER', 'NETWORK', 'TIMEOUT', 'STREAM'].includes(err.code);
  return false;
}

// Lee el stream SSE y emite eventos a la UI a medida que llegan.
async function consumeStream(stream, { onEvent, signal }) {
  // Un carácter (acento, emoji) puede llegar partido entre dos paquetes.
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let content = '';
  let reasoning = '';
  let usage = null;
  let finishReason = null;
  const toolCalls = [];
  let timer = null;
  let started = false;
  const armTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stream.destroy(new AppError('DeepSeek dejó de enviar datos (tiempo de espera agotado).', 'TIMEOUT')), INACTIVITY_MS);
  };

  const handlePayload = (payload) => {
    if (!payload || payload === '[DONE]') return;
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    if (parsed.usage) usage = parsed.usage;
    const choice = parsed.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (delta.reasoning_content) {
      started = true;
      reasoning += delta.reasoning_content;
      onEvent({ type: 'block_delta', kind: 'thinking', text: delta.reasoning_content });
    }
    if (delta.content) {
      started = true;
      content += delta.content;
      onEvent({ type: 'block_delta', kind: 'text', text: delta.content });
    }
    for (const tc of delta.tool_calls || []) {
      started = true;
      const idx = tc.index ?? 0;
      if (!toolCalls[idx]) toolCalls[idx] = { id: '', type: 'function', function: { name: '', arguments: '' }, announced: false };
      const slot = toolCalls[idx];
      if (tc.id) slot.id = tc.id;
      if (tc.function?.name) slot.function.name += tc.function.name;
      if (tc.function?.arguments) slot.function.arguments += tc.function.arguments;
      if (!slot.announced && slot.id && slot.function.name) {
        slot.announced = true;
        onEvent({ type: 'tool_start', toolUseId: slot.id, toolName: slot.function.name });
      }
    }
  };

  try {
    armTimer();
    for await (const chunk of stream) {
      armTimer();
      buffer += decoder.write(chunk);
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) handlePayload(trimmed.slice(5).trim());
      }
    }
    if (buffer.trim().startsWith('data:')) handlePayload(buffer.trim().slice(5).trim());
  } catch (err) {
    if (signal?.aborted) throw abortError();
    const e = err instanceof AppError ? err : new AppError(`Se cortó la conexión con DeepSeek: ${err.message}`, 'STREAM');
    e.streamStarted = started;
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (!finishReason && !usage) {
    const e = new AppError('La respuesta de DeepSeek llegó incompleta.', 'STREAM');
    e.streamStarted = started;
    throw e;
  }
  return { content, reasoning, usage, finishReason, toolCalls: toolCalls.filter(Boolean) };
}

// ===== Construcción del historial =====
function userContent(text, attachments, vision) {
  const valid = (attachments || []).filter((a) => a && typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:image/'));
  if (vision && valid.length) {
    return [{ type: 'text', text: text || 'Mira la(s) imagen(es) adjunta(s).' }, ...valid.map((a) => ({ type: 'image_url', image_url: { url: a.dataUrl } }))];
  }
  let out = text || '';
  if (valid.length) {
    const names = valid.map((a) => a.name || 'imagen').join(', ');
    out += `\n\n[Nota de DualMind: el usuario adjuntó ${valid.length} imagen(es) (${names}), pero este modelo de DeepSeek no puede ver imágenes. Explícaselo y sugiérele cambiar a DeepSeek Flash o a Claude.]`;
  }
  return out.trim() || '(mensaje vacío)';
}

function asParts(content) {
  return typeof content === 'string' ? [{ type: 'text', text: content }] : content;
}

function buildMessages(messages, transcript, system, vision) {
  const out = [{ role: 'system', content: system }];
  const turns = transcript?.turns || {};
  let list = messages || [];
  let replayed = null; // último mensaje que viene de una transcripción
  // Si ya se liberó contexto antes, se parte de esa versión reducida en vez de
  // volver a cargar (y recortar) el historial completo en cada mensaje.
  const cp = transcript?.checkpoint;
  if (cp && cp.provider === 'deepseek' && Array.isArray(cp.messages)) {
    const at = list.findIndex((m) => m && m.role === 'assistant' && m.id === cp.throughId);
    if (at >= 0) {
      out.push(...cp.messages.map((x) => ({ ...x })));
      if (cp.messages.length) replayed = out[out.length - 1];
      list = list.slice(at + 1);
    }
  }
  for (const m of list) {
    if (!m) continue;
    let last = out[out.length - 1];
    if (m.role === 'user') {
      const text = (typeof m.content === 'string' ? m.content : '').trim();
      if (!text && !(m.attachments || []).length) continue;
      const content = userContent(text, m.attachments, vision);
      if (last.role === 'user' && last === replayed) {
        last = { role: 'assistant', content: '(Respuesta interrumpida.)' };
        out.push(last);
      }
      if (last.role === 'user') {
        last.content = typeof last.content === 'string' && typeof content === 'string' ? `${last.content}\n\n${content}` : [...asParts(last.content), ...asParts(content)];
      } else out.push({ role: 'user', content });
    } else if (m.role === 'assistant') {
      const t = m.id ? turns[m.id] : null;
      if (t && t.provider === 'deepseek' && Array.isArray(t.messages) && t.messages.length > 0 && last.role !== 'system') {
        out.push(...t.messages.map((x) => ({ ...x })));
        replayed = out[out.length - 1];
        continue;
      }
      const flat = toTurns([m])[0];
      if (!flat) continue;
      const text = assistantTextFor(flat, 'deepseek');
      if (last.role === 'assistant' && !last.tool_calls) last.content = `${last.content || ''}\n\n${text}`.trim();
      else if (last.role === 'system') out.push({ role: 'user', content: '(Continuación de una conversación anterior.)' }, { role: 'assistant', content: text });
      else out.push({ role: 'assistant', content: text });
    }
  }
  return out;
}

// Trabajo ya hecho de una respuesta interrumpida, para seguir donde se quedó.
function resumeMessages(partial, transcript) {
  const t = partial.id ? transcript?.turns?.[partial.id] : null;
  if (t && t.provider === 'deepseek' && Array.isArray(t.messages) && t.messages.length) {
    const list = t.messages.map((x) => ({ ...x }));
    const last = list[list.length - 1];
    const cancelled = last.role === 'tool' && typeof last.content === 'string' && last.content.startsWith(CANCELLED_PREFIX);
    if (last.role === 'assistant' || cancelled) list.push({ role: 'user', content: CONTINUE_NOTE });
    return { list, exact: true };
  }
  const flat = toTurns([partial])[0];
  if (!flat) return { list: [], exact: false };
  return { list: [{ role: 'assistant', content: assistantTextFor(flat, 'deepseek') }, { role: 'user', content: CONTINUE_NOTE }], exact: false };
}

// ===== Estimación y liberación de contexto =====
function contentChars(content) {
  if (typeof content === 'string') return { chars: content.length, images: 0 };
  let chars = 0;
  let images = 0;
  for (const p of content || []) {
    if (p.type === 'text') chars += (p.text || '').length;
    else if (p.type === 'image_url') images++;
    else if (p.type === 'file') images += 2;
  }
  return { chars, images };
}

function estimateMessage(m) {
  const c = contentChars(m.content);
  let chars = c.chars + (m.reasoning_content || '').length;
  for (const tc of m.tool_calls || []) chars += (tc.function?.arguments || '').length + 40;
  return Math.ceil(chars / 3) + c.images * IMAGE_TOKENS_ESTIMATE + 8;
}

function estimateTokens(list) {
  return list.reduce((sum, m) => sum + estimateMessage(m), 0);
}

const TRIMMED_NOTE = '\n… [resultado antiguo recortado por DualMind para liberar contexto; vuelve a ejecutar la herramienta si lo necesitas]';

function firstText(content) {
  return typeof content === 'string' ? content : (content || []).find((p) => p.type === 'text')?.text || '';
}

// Acorta los textos largos de los argumentos (p. ej. el contenido de un
// write_file antiguo) dejando un JSON válido.
function shortenArguments(raw) {
  try {
    const args = JSON.parse(raw);
    for (const k of Object.keys(args)) {
      if (typeof args[k] === 'string' && args[k].length > 600) args[k] = `${args[k].slice(0, 200)}… [DualMind omitió el resto para liberar contexto]`;
    }
    return JSON.stringify(args);
  } catch {
    return '{}';
  }
}

// Libera contexto por etapas, de lo menos a lo más importante:
// 1) resultados de herramientas e imágenes antiguos, 2) razonamientos y
// argumentos antiguos, 3) turnos más antiguos, 4) primeros pasos del turno
// actual. turnStart: índice donde empieza la respuesta en curso (justo antes
// está el mensaje del usuario, que nunca se toca salvo para añadir una nota).
// Modifica la lista y devuelve { text, turnStart }.
function compactMessages(list, target, turnStart = list.length) {
  const done = [];
  const result = () => ({ text: done.join(', '), turnStart });
  const fits = () => estimateTokens(list) <= target;
  const prompt = turnStart - 1;

  const toolIdx = list.map((m, i) => (i !== prompt && (m.role === 'tool' || (m.role === 'user' && Array.isArray(m.content))) ? i : -1)).filter((i) => i > 0);
  let trimmed = 0;
  for (const i of toolIdx.slice(0, -10)) {
    const m = list[i];
    if (Array.isArray(m.content)) {
      const text = m.content.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
      const hadMedia = m.content.some((p) => p.type !== 'text');
      list[i] = { ...m, content: `${text}${hadMedia ? '\n[imagen o documento antiguo omitido para liberar contexto]' : ''}` };
      trimmed++;
    } else if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > 1500) {
      list[i] = { ...m, content: m.content.slice(0, 600) + TRIMMED_NOTE };
      trimmed++;
    }
  }
  if (trimmed) done.push(`${trimmed} resultados antiguos recortados`);
  if (fits()) return result();

  const assistants = list.map((m, i) => (m.role === 'assistant' ? i : -1)).filter((i) => i > 0);
  let shortened = 0;
  for (const i of assistants.slice(0, -4)) {
    const m = list[i];
    const next = { ...m };
    if ((m.reasoning_content || '').length > 400) next.reasoning_content = m.reasoning_content.slice(0, 300) + ' …';
    if (m.tool_calls?.some((tc) => (tc.function?.arguments || '').length > 2000)) {
      next.tool_calls = m.tool_calls.map((tc) => ((tc.function?.arguments || '').length > 2000 ? { ...tc, function: { ...tc.function, arguments: shortenArguments(tc.function.arguments) } } : tc));
    }
    if (next.reasoning_content !== m.reasoning_content || next.tool_calls !== m.tool_calls) {
      list[i] = next;
      shortened++;
    }
  }
  if (shortened) done.push('pasos antiguos resumidos');
  if (fits()) return result();

  // Turnos completos desde el principio (nunca el mensaje actual).
  const starts = list.map((m, i) => (i < turnStart && m.role === 'user' && !isInternalText(firstText(m.content)) ? i : -1)).filter((i) => i > 0);
  let removed = 0;
  while (starts.length > 1 && !fits()) {
    const from = starts.shift();
    const count = starts[0] - from;
    list.splice(from, count);
    for (let k = 0; k < starts.length; k++) starts[k] -= count;
    turnStart -= count;
    removed += count;
  }
  const addNote = (i, note) => {
    if (!list[i] || firstText(list[i].content).includes(note)) return;
    list[i] = { ...list[i], content: typeof list[i].content === 'string' ? `${note}\n\n${list[i].content}` : [{ type: 'text', text: note }, ...list[i].content] };
  };
  if (removed) {
    addNote(starts[0], '[DualMind: se omitieron los mensajes más antiguos de la conversación para liberar contexto.]');
    done.push(`${removed} mensajes antiguos omitidos`);
  }
  if (fits()) return result();

  // Respuesta en curso enorme: se descartan sus primeros pasos completos.
  let steps = 0;
  for (;;) {
    const rounds = [];
    for (let i = turnStart; i < list.length; i++) if (list[i].role === 'assistant') rounds.push(i);
    if (rounds.length <= 6 || fits()) break;
    list.splice(turnStart, rounds[1] - turnStart);
    steps++;
  }
  if (steps) {
    addNote(turnStart - 1, '[DualMind: se omitieron los primeros pasos de esta tarea para liberar contexto; revisa el estado actual de los archivos si lo necesitas.]');
    done.push(`${steps} pasos antiguos omitidos`);
  }
  return result();
}

// Copia apta para guardar: sin imágenes ni documentos (pesan y caducan) y con
// resultados para toda llamada a herramienta que quedara sin responder.
function forStorage(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    let content = m.content;
    if (Array.isArray(content)) {
      const text = content.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
      const media = content.filter((p) => p.type !== 'text').length;
      content = `${text}${media ? `\n[${media} imagen(es) o documento(s) de un turno anterior: ya no están disponibles]` : ''}`;
    }
    out.push({ ...m, content });
    if (m.role === 'assistant' && m.tool_calls?.length) {
      const answered = new Set();
      for (let j = i + 1; j < list.length && list[j].role === 'tool'; j++) answered.add(list[j].tool_call_id);
      const missing = m.tool_calls.filter((tc) => !answered.has(tc.id));
      if (missing.length) {
        // Se insertan tras las respuestas existentes de este bloque.
        let j = i + 1;
        while (j < list.length && list[j].role === 'tool') {
          out.push({ ...list[j], content: typeof list[j].content === 'string' ? list[j].content : '[resultado con imagen]' });
          j++;
        }
        for (const tc of missing) out.push({ role: 'tool', tool_call_id: tc.id, content: `${CANCELLED_PREFIX} la respuesta se interrumpió antes de completar esta acción.` });
        i = j - 1;
      }
    }
  }
  return out;
}

// Agrupa los fragmentos de salida en directo (comandos) para no saturar la UI.
function progressEmitter(onEvent, toolUseId) {
  let pending = '';
  let timer = null;
  const flush = () => {
    timer = null;
    if (!pending) return;
    onEvent({ type: 'tool_progress', toolUseId, text: pending });
    pending = '';
  };
  const fn = (text) => {
    pending += text;
    if (!timer) timer = setTimeout(flush, 150);
  };
  fn.flush = () => {
    clearTimeout(timer);
    flush();
  };
  return fn;
}

async function sendToDeepSeek(opts) {
  const { apiKey, model, thinking, messages, projectFolder, onEvent, signal, requestApproval, tools = true, settings = {}, transcript, onTranscript, requestId, window, abortRequest, continueTurn } = opts;
  if (!apiKey) throw new AppError('Falta la API key de DeepSeek. Añádela en Configuración.', 'NO_API_KEY');
  const modelId = model || 'deepseek-flash';
  const vision = hasVision(modelId);
  const cwd = workDir(projectFolder);
  const toolCtx = { provider: 'deepseek', projectFolder, cwd, vision, settings, deepseekKey: apiKey, signal, requestApproval, requestId, window, abortRequest };
  const toolList = tools ? openAITools(toolCtx) : [];
  const system = systemPrompt({ provider: 'deepseek', projectFolder, cwd, tools: toolList.map((t) => t.function.name), vision, shellLabel: shell.shellInfo().label });
  // Al continuar una respuesta interrumpida, el último mensaje es esa respuesta.
  const partial = continueTurn && messages[messages.length - 1]?.role === 'assistant' ? messages[messages.length - 1] : null;
  const history = partial ? messages.slice(0, -1) : messages;
  const throughId = [...history].reverse().find((m) => m?.role === 'assistant')?.id || null;
  const apiMessages = buildMessages(history, transcript, system, vision);
  let turnStart = apiMessages.length;
  onEvent({ type: 'meta', provider: 'deepseek', route: 'api', modelId });
  if (partial) {
    const resumed = resumeMessages(partial, transcript);
    apiMessages.push(...resumed.list);
    if (resumed.exact) onEvent({ type: 'round_reset' });
  }

  const totals = { input: 0, cacheRead: 0, output: 0, reasoning: 0, costIn: 0, costOut: 0, toolCost: 0, rounds: 0, priced: !!priceTable(modelId) };
  let lastContext = 0;
  let fullText = '';
  // Tokens reales por token estimado, medido en respuestas anteriores (la
  // estimación por caracteres se queda alta y liberaba contexto antes de tiempo).
  let ratio = transcript?.turns?.[partial?.id]?.tokenRatio || transcript?.turns?.[throughId]?.tokenRatio || 1;
  let estimate = Math.round(estimateTokens(apiMessages) * ratio);
  let compacted = false;
  let forceCompact = false;

  const saveTranscript = () => {
    if (!onTranscript) return;
    const entry = { provider: 'deepseek', modelId, tokenRatio: ratio, messages: forStorage(apiMessages.slice(turnStart)) };
    // Punto de control: el historial anterior ya reducido.
    const checkpoint = compacted && throughId && apiMessages[turnStart - 1]?.role === 'user' ? { provider: 'deepseek', throughId, messages: forStorage(apiMessages.slice(1, turnStart - 1)) } : undefined;
    try {
      onTranscript(entry, checkpoint);
    } catch (err) {
      console.error('[deepseek] transcripción:', err);
    }
  };
  const autosave = throttleSave(saveTranscript);

  const emitUsage = () =>
    onEvent({
      type: 'usage',
      inputTokens: totals.input,
      outputTokens: totals.output,
      cacheRead: totals.cacheRead,
      reasoningTokens: totals.reasoning,
      contextTokens: lastContext,
      contextWindow: CONTEXT_WINDOW,
      costUsd: totals.priced ? totals.costIn + totals.costOut + totals.toolCost : undefined,
      costInputUsd: totals.priced ? totals.costIn : undefined,
      costOutputUsd: totals.priced ? totals.costOut : undefined,
      toolCostUsd: totals.toolCost || undefined,
      rounds: totals.rounds,
      costEstimated: false,
      usagePartial: totals.partial || undefined,
      modelId,
    });

  try {
    for (;;) {
      if (signal?.aborted) throw abortError();
      if (estimate > COMPACT_AT || forceCompact) {
        const goal = COMPACT_AT * (forceCompact ? 0.45 : 0.6);
        const res = compactMessages(apiMessages, Math.round(goal / ratio), turnStart);
        turnStart = res.turnStart;
        estimate = Math.round(estimateTokens(apiMessages) * ratio);
        if (res.text) {
          compacted = true;
          onEvent({ type: 'notice', level: 'info', kind: 'compaction', text: `Contexto liberado en este punto (${res.text}). El trabajo continúa.` });
        }
      }
      const body = {
        model: modelId,
        messages: apiMessages,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: Math.max(4096, Math.min(MAX_OUTPUT_TOKENS, CONTEXT_WINDOW - Math.round(estimate * 1.05) - 8192)),
      };
      if (thinking === 'off') body.thinking = { type: 'disabled' };
      else body.reasoning_effort = thinking || 'high';
      if (toolList.length) body.tools = toolList;

      // Petición con reintentos ante cortes de red o saturación del servidor.
      let result = null;
      let requestedAt;
      for (let attempt = 0; ; attempt++) {
        requestedAt = new Date();
        try {
          const response = await axios.post(`${BASE_URL}/chat/completions`, body, {
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            responseType: 'stream',
            timeout: 10 * 60 * 1000,
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
            signal,
          });
          result = await consumeStream(response.data, { onEvent, signal });
          break;
        } catch (err) {
          const e = await toAppError(err, signal);
          if (e.code === 'ABORTED' || isAbort(err, signal) || signal?.aborted) throw abortError();
          if (err.streamStarted || e.streamStarted) {
            // Lo recibido a medias se descarta y se vuelve a pedir.
            onEvent({ type: 'round_reset' });
            totals.partial = true;
          }
          if (e.code === 'CONTEXT_FULL' && !forceCompact) {
            forceCompact = true;
            break;
          }
          if (!retryable(e) || attempt >= MAX_RETRIES) throw e;
          const wait = Math.min(30000, 2000 * 2 ** attempt);
          onEvent({
            type: 'notice',
            level: 'info',
            text: `${e.message} Reintentando en ${Math.round(wait / 1000)} s (intento ${attempt + 2} de ${MAX_RETRIES + 1})…`,
          });
          await sleep(wait, signal);
          if (signal?.aborted) throw abortError();
        }
      }

      if (!result) continue; // se repite con menos contexto
      forceCompact = false;

      totals.rounds++;
      if (result.usage) {
        const u = result.usage;
        totals.input += u.prompt_tokens || 0;
        totals.cacheRead += u.prompt_cache_hit_tokens || 0;
        totals.output += u.completion_tokens || 0;
        totals.reasoning += u.completion_tokens_details?.reasoning_tokens || 0;
        const c = roundCostParts(modelId, u, requestedAt);
        if (c) {
          totals.costIn += c.input;
          totals.costOut += c.output;
        }
        const raw = estimateTokens(apiMessages);
        if (raw > 20000 && u.prompt_tokens) ratio = Math.min(1.5, Math.max(0.3, u.prompt_tokens / raw));
        lastContext = (u.prompt_tokens || 0) + (u.completion_tokens || 0);
        estimate = lastContext;
      }
      emitUsage();
      fullText += result.content;

      if (result.toolCalls.length === 0) {
        const final = { role: 'assistant', content: result.content || '' };
        if (result.reasoning) final.reasoning_content = result.reasoning;
        apiMessages.push(final);
        if (result.finishReason === 'length') {
          onEvent({ type: 'notice', level: 'warning', text: 'La respuesta llegó al máximo de longitud del modelo. Escribe "continúa" para que siga.' });
        }
        return { text: fullText, usage: totals };
      }
      if (result.finishReason === 'length') {
        throw new AppError('La respuesta se cortó mientras DeepSeek preparaba una herramienta (llegó al máximo de longitud). Escribe "continúa" para que lo intente en pasos más pequeños.', 'TRUNCATED');
      }

      // Turno del asistente con sus tool_calls y su razonamiento (DeepSeek
      // pide devolverlo en las siguientes peticiones).
      const assistantMsg = { role: 'assistant', content: result.content || '', tool_calls: result.toolCalls.map(({ announced, ...tc }) => tc) };
      if (result.reasoning) assistantMsg.reasoning_content = result.reasoning;
      apiMessages.push(assistantMsg);

      const documents = [];
      for (const call of result.toolCalls) {
        if (!call.announced) onEvent({ type: 'tool_start', toolUseId: call.id, toolName: call.function.name });
        let args;
        try {
          args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          args = null;
        }
        onEvent({ type: 'tool_input', toolUseId: call.id, input: args || { _raw: call.function.arguments } });
        if (signal?.aborted) throw abortError();
        const progress = progressEmitter(onEvent, call.id);
        let res;
        try {
          res = args
            ? await executeTool(call.function.name, args, { ...toolCtx, toolUseId: call.id, onProgress: progress })
            : { isError: true, content: JSON.stringify({ INVALID_JSON: 'Los argumentos no son JSON válido. Vuelve a llamar a la herramienta con JSON correcto.', received: call.function.arguments }) };
        } finally {
          progress.flush();
        }
        if (signal?.aborted) throw abortError();
        if (res.costUsd) totals.toolCost += res.costUsd;
        onEvent({ type: 'tool_result', toolUseId: call.id, content: res.content, isError: res.isError, meta: res.meta });
        const content =
          res.images?.length && vision
            ? [{ type: 'text', text: res.content || '' }, ...res.images.map((im) => ({ type: 'image_url', image_url: { url: `data:${im.mediaType};base64,${im.data}` } }))]
            : res.content || '(sin contenido)';
        const toolMsg = { role: 'tool', tool_call_id: call.id, content };
        apiMessages.push(toolMsg);
        estimate += Math.round(estimateMessage(toolMsg) * Math.max(1, ratio));
        if (res.documents?.length) documents.push(...res.documents);
      }
      // Los documentos solo se aceptan en mensajes del usuario.
      if (documents.length) {
        const docMsg = {
          role: 'user',
          content: [{ type: 'text', text: `[DualMind] Contenido de ${documents.map((d) => d.name).join(', ')} (leído con read_document):` }, ...documents.map((d) => ({ type: 'file', file_id: d.fileId }))],
        };
        apiMessages.push(docMsg);
        estimate += estimateMessage(docMsg);
      }
      if (totals.toolCost) emitUsage();
      autosave();
    }
  } finally {
    saveTranscript();
  }
}

// Comprueba la API key sin gastar tokens (lista de modelos).
async function testDeepSeek(apiKey) {
  if (!apiKey) throw new AppError('No hay API key.', 'NO_API_KEY');
  try {
    const res = await axios.get(`${BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 15000,
    });
    return { ok: true, models: (res.data?.data || []).map((m) => m.id) };
  } catch (err) {
    throw await toAppError(err);
  }
}

module.exports = { sendToDeepSeek, testDeepSeek, hasVision, buildMessages, resumeMessages, compactMessages, forStorage, estimateTokens, roundCost, isPeak };
