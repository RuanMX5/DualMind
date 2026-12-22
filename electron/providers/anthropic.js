// Claude vía API de Anthropic (SDK oficial) con streaming y herramientas.
// Sin límite de rondas. El contexto se gestiona con la compactación del
// servidor (beta compact-2026-01-12) y cada respuesta guarda su transcripción
// para que los siguientes mensajes recuerden lo que se leyó e hizo.
const AnthropicSDK = require('@anthropic-ai/sdk');
const { anthropicTools, executeTool } = require('../tools');
const { toTurns, assistantTextFor, parseDataUrl, isSupportedImage, systemPrompt } = require('../history');
const { workDir } = require('../fileTools');
const shell = require('../shell');
const { AppError, abortError, isAbort } = require('./errors');
const { CONTINUE_NOTE, CANCELLED_PREFIX, sleep, throttleSave } = require('./turns');

const Anthropic = AnthropicSDK.default || AnthropicSDK;
const DEFAULT_MODEL = 'claude-opus-5-5';
const MAX_STREAM_RETRIES = 3;

// Modelos que aceptan el fallback del servidor ante rechazos de seguridad
// (`fallbacks: "default"`): si el modelo declina, la API reintenta con otro.
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);

// USD por millón de tokens: [entrada, salida, lectura de caché]. La escritura
// en caché (5 min) cuesta 1,25× la entrada.
const PRICING = [
  [/claude-(fable|mythos)-5-2/, [8, 40, 0.2]],
  [/claude-(fable|mythos)-5-1/, [10, 50, 1]],
  [/claude-(fable|mythos)-5\b/, [10, 50, 1]],
  [/claude-opus-5-5/, [4, 20, 0.2]],
  [/claude-opus-5\b/, [5, 25, 0.5]],
  [/claude-opus-4-[5678]/, [5, 25, 0.5]],
  [/claude-opus-4/, [15, 75, 1.5]],
  [/claude-sonnet-5-5/, [2, 10, 0.1]],
  [/claude-sonnet-5\b/, [2, 10, 0.2]],
  [/claude-sonnet-4/, [3, 15, 0.3]],
  [/claude-haiku-5-5/, [0.1, 0.5, 0.01]],
  [/claude-haiku-4-5/, [1, 5, 0.1]],
  [/claude-3-5-haiku|claude-3-haiku/, [0.8, 4, 0.08]],
];

function priceFor(model, promptTokens) {
  const hit = PRICING.find(([re]) => re.test(model));
  if (!hit) return null;
  // Haiku 5.5: tarifa superior para peticiones de más de 100K tokens.
  if (/claude-haiku-5-5/.test(model) && promptTokens > 100000) return [0.5, 2.5, 0.05];
  return hit[1];
}

// Modelos anteriores a 4.6 (IDs personalizados): sin razonamiento adaptativo.
function isLegacyModel(model) {
  return /claude-3|claude-(opus|sonnet|haiku)-4-[0-5](\b|-)|claude-(opus|sonnet)-4-\d{8}/.test(model);
}

function supportsCompaction(model) {
  return /claude-(fable|mythos)-5|claude-opus-5|claude-opus-4-[678]|claude-sonnet-5|claude-sonnet-4-6|claude-haiku-5|claude-haiku-4-5/.test(model);
}

function contextWindowFor(model) {
  return /haiku-4-5|claude-3|claude-(opus|sonnet)-4-[0-5]\b/.test(model) ? 200000 : 1000000;
}

function maxOutputFor(model) {
  if (/claude-3/.test(model)) return 8192;
  if (/claude-(fable|mythos)-5|claude-opus-5|claude-opus-4-[678]|claude-sonnet-5/.test(model)) return 128000;
  return 64000;
}

function requestParamsFor(model, effort) {
  const params = {};
  const betas = [];
  if (!isLegacyModel(model)) {
    if (/(opus|sonnet)-4-6/.test(model)) {
      params.thinking = { type: 'adaptive' };
      params.output_config = { effort: effort === 'xhigh' ? 'high' : effort };
    } else {
      // display "summarized": muestra un resumen del razonamiento en la UI.
      params.thinking = { type: 'adaptive', display: 'summarized' };
      params.output_config = { effort };
    }
  }
  if (FALLBACK_MODELS.has(model)) {
    betas.push('server-side-fallback-2026-07-01');
    params.fallbacks = 'default';
  }
  if (supportsCompaction(model)) {
    betas.push('compact-2026-01-12');
    const window = contextWindowFor(model);
    params.context_management = { edits: [{ type: 'compact_20260112', trigger: { type: 'input_tokens', value: Math.round(window * 0.8) } }] };
  }
  if (betas.length) params.betas = betas;
  return params;
}

// Suma el uso de todas las iteraciones (incluida la de compactación, que la
// API no cuenta en los campos principales) y calcula el coste.
function usageOf(model, usage) {
  const parts = Array.isArray(usage?.iterations) && usage.iterations.length ? usage.iterations : [usage || {}];
  const sum = { input: 0, cacheRead: 0, cacheCreation: 0, output: 0, cost: 0, costIn: 0, costOut: 0, priced: true, compacted: false };
  for (const it of parts) {
    const input = it.input_tokens || 0;
    const read = it.cache_read_input_tokens || 0;
    const write = it.cache_creation_input_tokens || 0;
    const out = it.output_tokens || 0;
    if (it.type === 'compaction') sum.compacted = true;
    sum.input += input + read + write;
    sum.cacheRead += read;
    sum.cacheCreation += write;
    sum.output += out;
    const price = priceFor(model, input + read + write);
    if (!price) sum.priced = false;
    else {
      sum.costIn += (input * price[0] + write * price[0] * 1.25 + read * price[2]) / 1e6;
      sum.costOut += (out * price[1]) / 1e6;
    }
  }
  sum.cost = sum.costIn + sum.costOut;
  const last = parts[parts.length - 1];
  sum.context = (last.input_tokens || 0) + (last.cache_read_input_tokens || 0) + (last.cache_creation_input_tokens || 0) + (last.output_tokens || 0);
  return sum;
}

function imageBlock(im) {
  return { type: 'image', source: { type: 'base64', media_type: im.mediaType, data: im.data } };
}

function userContent(t) {
  const content = [];
  for (const a of t.attachments || []) {
    const img = parseDataUrl(a.dataUrl);
    if (img && isSupportedImage(img.mediaType)) content.push(imageBlock({ mediaType: img.mediaType, data: img.data }));
  }
  content.push({ type: 'text', text: t.text || 'Mira la(s) imagen(es) adjunta(s).' });
  return content;
}

// Historial para la API: los turnos de Claude (API) con transcripción se
// reenvían completos (herramientas incluidas); el resto, como texto.
function buildMessages(messages, transcript) {
  const out = [];
  const turns = transcript?.turns || {};
  const push = (role, content) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = [...last.content, ...content];
    else out.push({ role, content });
  };
  for (const m of messages || []) {
    if (!m) continue;
    if (m.role === 'assistant') {
      const t = m.id ? turns[m.id] : null;
      if (t && t.provider === 'claude' && Array.isArray(t.messages) && t.messages.length && out.length) {
        for (const x of t.messages) push(x.role, x.content.map((b) => ({ ...b })));
        continue;
      }
    }
    const flat = toTurns([m])[0];
    if (!flat) continue;
    if (flat.role === 'user') push('user', userContent(flat));
    else push('assistant', [{ type: 'text', text: assistantTextFor(flat, 'claude') }]);
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

// Contenido del asistente para reenviarlo en el siguiente paso del bucle.
// Tras un fallback a mitad de respuesta, los bloques de razonamiento y de
// herramientas anteriores al bloque `fallback` no se reenvían.
function echoContent(content) {
  const types = content.map((b) => b.type);
  const lastFallback = types.lastIndexOf('fallback');
  return content
    .filter((b, i) => lastFallback === -1 || i >= lastFallback || !['thinking', 'redacted_thinking', 'tool_use', 'server_tool_use'].includes(b.type))
    .map((b) => {
      if (b.type === 'text') return { type: 'text', text: b.text };
      if (b.type === 'tool_use') return { type: 'tool_use', id: b.id, name: b.name, input: b.input };
      return b;
    })
    .filter((b) => b.type !== 'text' || b.text);
}

// Copia apta para guardar: sin razonamiento (solo es válido dentro de la misma
// respuesta), sin imágenes ni PDF, y con resultado para cada herramienta.
function forStorage(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    let content = m.content
      .filter((b) => !['thinking', 'redacted_thinking', 'fallback'].includes(b.type))
      .map((b) => {
        if (b.type !== 'tool_result' || !Array.isArray(b.content)) return b;
        const text = b.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
        const media = b.content.length - b.content.filter((c) => c.type === 'text').length;
        return { ...b, content: `${text}${media ? `\n[${media} imagen(es) o documento(s) de un turno anterior: ya no están disponibles]` : ''}` || '(sin contenido)' };
      })
      .map((b) => (b.type === 'image' || b.type === 'document' ? { type: 'text', text: '[imagen o documento de un turno anterior]' } : b));
    if (content.length === 0) continue;
    out.push({ role: m.role, content });
    if (m.role === 'assistant') {
      const uses = content.filter((b) => b.type === 'tool_use').map((b) => b.id);
      if (!uses.length) continue;
      const next = list[i + 1];
      const answered = new Set(next?.role === 'user' ? next.content.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id) : []);
      const missing = uses.filter((id) => !answered.has(id));
      if (missing.length) {
        const cancelled = missing.map((id) => ({ type: 'tool_result', tool_use_id: id, content: `${CANCELLED_PREFIX} la respuesta se interrumpió antes de completar esta acción.` }));
        if (next?.role === 'user') {
          list[i + 1] = { ...next, content: [...next.content.filter((b) => b.type === 'tool_result'), ...cancelled, ...next.content.filter((b) => b.type !== 'tool_result')] };
        } else {
          out.push({ role: 'user', content: cancelled });
        }
      }
    }
  }
  return out;
}

function mapError(err, signal, model) {
  if (isAbort(err, signal) || err instanceof Anthropic.APIUserAbortError) return abortError();
  if (err instanceof AppError) return err;
  const apiMessage = err?.error?.error?.message || err?.message || String(err);
  if (err instanceof Anthropic.AuthenticationError) return new AppError('La API key de Anthropic no es válida.', 'UNAUTHORIZED');
  if (err instanceof Anthropic.PermissionDeniedError) return new AppError(`Tu API key no tiene acceso a este recurso: ${apiMessage}`, 'FORBIDDEN');
  if (err instanceof Anthropic.NotFoundError) return new AppError(`El modelo "${model}" no existe o no está disponible para tu cuenta.`, 'MODEL_NOT_FOUND');
  if (err instanceof Anthropic.RateLimitError) return new AppError('Anthropic está limitando las peticiones. Espera un momento y reintenta.', 'RATE_LIMIT');
  if (err instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(apiMessage)) return new AppError('Tu cuenta de Anthropic no tiene créditos suficientes.', 'NO_BALANCE');
    if (/prompt is too long|context/i.test(apiMessage)) return new AppError(`La conversación supera el contexto máximo del modelo. Usa "Compactar en un chat nuevo". (${apiMessage})`, 'CONTEXT_FULL');
    return new AppError(`Anthropic rechazó la petición: ${apiMessage}`, 'API');
  }
  if (err instanceof Anthropic.InternalServerError) return new AppError(`Anthropic no está disponible ahora mismo (${err.status}). Reintenta en un momento.`, 'SERVER');
  if (err instanceof Anthropic.APIConnectionError) return new AppError('No se pudo conectar con Anthropic. Revisa tu conexión a internet.', 'NETWORK');
  if (err instanceof Anthropic.APIError) return new AppError(`Error de Anthropic (${err.status}): ${apiMessage}`, 'API');
  return new AppError(apiMessage);
}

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

async function sendToClaudeAPI(opts) {
  const { apiKey, model, effort, messages, projectFolder, onEvent, signal, requestApproval, tools = true, settings = {}, deepseekKey, transcript, onTranscript, requestId, window, abortRequest, continueTurn } = opts;
  if (!apiKey) throw new AppError('Falta la API key de Anthropic. Añádela en Configuración o usa Claude Code.', 'NO_API_KEY');
  const modelId = (model || DEFAULT_MODEL).trim();
  const client = new Anthropic({ apiKey, maxRetries: 4, timeout: 30 * 60 * 1000 });
  // Al continuar una respuesta interrumpida, el último mensaje es esa respuesta.
  const partial = continueTurn && messages[messages.length - 1]?.role === 'assistant' ? messages[messages.length - 1] : null;
  const conversation = buildMessages(partial ? messages.slice(0, -1) : messages, transcript);
  if (conversation.length === 0) throw new AppError('No hay mensaje que enviar.');
  const turnStart = conversation.length;
  let resumedExact = false;
  if (partial) {
    const t = partial.id ? transcript?.turns?.[partial.id] : null;
    if (t && t.provider === 'claude' && t.messages?.length) {
      conversation.push(...t.messages.map((x) => ({ role: x.role, content: x.content.map((b) => ({ ...b })) })));
      resumedExact = true;
    } else {
      const flat = toTurns([partial])[0];
      if (flat) conversation.push({ role: 'assistant', content: [{ type: 'text', text: assistantTextFor(flat, 'claude') }] });
    }
    if (conversation.length > turnStart) {
      const last = conversation[conversation.length - 1];
      const note = { type: 'text', text: CONTINUE_NOTE };
      if (last.role === 'assistant') conversation.push({ role: 'user', content: [note] });
      else if (last.content.some((b) => b.type === 'tool_result' && typeof b.content === 'string' && b.content.startsWith(CANCELLED_PREFIX))) last.content.push(note);
    }
  }

  const cwd = workDir(projectFolder);
  const vision = !/claude-3-5-haiku|claude-3-haiku/.test(modelId);
  const toolCtx = { provider: 'claude', projectFolder, cwd, vision, settings, deepseekKey, signal, requestApproval, requestId, window, abortRequest };
  const toolList = tools ? anthropicTools(toolCtx) : [];

  const base = {
    model: modelId,
    max_tokens: maxOutputFor(modelId),
    system: systemPrompt({ provider: 'claude', projectFolder, cwd, tools: toolList.map((t) => t.name), vision, shellLabel: shell.shellInfo().label }),
    // Caché automática del prefijo (system + tools + historial).
    cache_control: { type: 'ephemeral' },
    ...requestParamsFor(modelId, effort || 'high'),
  };
  if (toolList.length) base.tools = toolList;

  onEvent({ type: 'meta', provider: 'claude', route: 'api', modelId });
  if (resumedExact) onEvent({ type: 'round_reset' });

  const totals = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, costIn: 0, costOut: 0, toolCost: 0, priced: true, rounds: 0 };
  let lastContext = 0;
  let fullText = '';
  let retries = 0;
  let servedModel = modelId;
  const saveTranscript = () => {
    try {
      onTranscript?.({ provider: 'claude', modelId, messages: forStorage(conversation.slice(turnStart)) });
    } catch (err) {
      console.error('[claude] transcripción:', err);
    }
  };
  const autosave = throttleSave(saveTranscript);

  try {
    for (;;) {
      if (signal?.aborted) throw abortError();
      let message;
      try {
        const stream = client.beta.messages.stream({ ...base, messages: conversation }, { signal });
        for await (const ev of stream) {
          if (ev.type === 'message_start') {
            if (ev.message?.model && ev.message.model !== servedModel) {
              servedModel = ev.message.model;
              onEvent({ type: 'meta', provider: 'claude', route: 'api', modelId: servedModel });
            }
          } else if (ev.type === 'content_block_start') {
            const b = ev.content_block;
            if (b.type === 'text') onEvent({ type: 'block_start', kind: 'text' });
            else if (b.type === 'thinking' || b.type === 'redacted_thinking') onEvent({ type: 'block_start', kind: 'thinking' });
            else if (b.type === 'tool_use') onEvent({ type: 'tool_start', toolUseId: b.id, toolName: b.name });
            else if (b.type === 'compaction') onEvent({ type: 'notice', level: 'info', kind: 'compaction', text: 'Contexto casi lleno: Claude está resumiendo la parte antigua de la conversación para seguir trabajando…' });
            else if (b.type === 'fallback') {
              onEvent({ type: 'notice', level: 'info', text: `${b.from?.model || 'El modelo'} declinó la petición; continuó ${b.to?.model || 'otro modelo'}.` });
            }
          } else if (ev.type === 'content_block_delta') {
            if (ev.delta.type === 'text_delta') {
              fullText += ev.delta.text;
              onEvent({ type: 'block_delta', kind: 'text', text: ev.delta.text });
            } else if (ev.delta.type === 'thinking_delta') {
              onEvent({ type: 'block_delta', kind: 'thinking', text: ev.delta.thinking });
            }
          }
        }
        message = await stream.finalMessage();
        retries = 0;
      } catch (err) {
        // Conexión caída a mitad de la respuesta o JSON de herramienta
        // ilegible: se repite la petición. Los errores de la API se propagan
        // (el SDK ya reintenta los 429/5xx).
        if (!isAbort(err, signal) && !(err instanceof Anthropic.APIError) && retries < MAX_STREAM_RETRIES) {
          retries++;
          totals.partial = true;
          onEvent({ type: 'round_reset' });
          onEvent({ type: 'notice', level: 'info', text: `Se interrumpió la respuesta (${err.message}); reintentando…` });
          await sleep(1500 * retries, signal);
          continue;
        }
        throw mapError(err, signal, modelId);
      }

      totals.rounds++;
      const u = usageOf(message.model || modelId, message.usage);
      totals.input += u.input;
      totals.output += u.output;
      totals.cacheRead += u.cacheRead;
      totals.cacheCreation += u.cacheCreation;
      totals.costIn += u.costIn;
      totals.costOut += u.costOut;
      if (!u.priced) totals.priced = false;
      lastContext = u.context;
      const emitUsage = () =>
        onEvent({
          type: 'usage',
          inputTokens: totals.input,
          outputTokens: totals.output,
          cacheRead: totals.cacheRead,
          cacheCreation: totals.cacheCreation,
          contextTokens: lastContext,
          contextWindow: contextWindowFor(modelId),
          costUsd: totals.priced ? totals.costIn + totals.costOut + totals.toolCost : undefined,
          costInputUsd: totals.priced ? totals.costIn : undefined,
          costOutputUsd: totals.priced ? totals.costOut : undefined,
          toolCostUsd: totals.toolCost || undefined,
          rounds: totals.rounds,
          costEstimated: true,
          usagePartial: totals.partial || undefined,
          modelId: message.model || modelId,
        });
      emitUsage();

      const content = message.content || [];
      if (message.stop_reason === 'refusal') {
        onEvent({ type: 'notice', level: 'warning', text: 'Claude declinó responder a esta petición.' });
        return { text: fullText };
      }
      if (message.stop_reason === 'pause_turn' || message.stop_reason === 'compaction') {
        conversation.push({ role: 'assistant', content: echoContent(content) });
        continue;
      }

      const lastFallback = content.map((b) => b.type).lastIndexOf('fallback');
      const toolUses = content.filter((b, i) => b.type === 'tool_use' && i > lastFallback);
      if (toolUses.length === 0) {
        conversation.push({ role: 'assistant', content: echoContent(content) });
        if (message.stop_reason === 'max_tokens') {
          onEvent({ type: 'notice', level: 'warning', text: 'La respuesta llegó al máximo de longitud. Escribe "continúa" para que siga.' });
        }
        return { text: fullText };
      }
      if (message.stop_reason === 'max_tokens') {
        throw new AppError('La respuesta se cortó mientras Claude preparaba una herramienta (máximo de longitud). Escribe "continúa" para que lo haga en pasos más pequeños.', 'TRUNCATED');
      }

      conversation.push({ role: 'assistant', content: echoContent(content) });
      const results = [];
      try {
        for (const tu of toolUses) {
          onEvent({ type: 'tool_input', toolUseId: tu.id, input: tu.input });
          if (signal?.aborted) throw abortError();
          const progress = progressEmitter(onEvent, tu.id);
          let res;
          try {
            res = await executeTool(tu.name, tu.input, { ...toolCtx, toolUseId: tu.id, onProgress: progress });
          } finally {
            progress.flush();
          }
          if (signal?.aborted) throw abortError();
          if (res.costUsd) totals.toolCost += res.costUsd;
          onEvent({ type: 'tool_result', toolUseId: tu.id, content: res.content, isError: res.isError, meta: res.meta });
          const blocks = [];
          if (res.images?.length && vision) blocks.push(...res.images.map(imageBlock));
          for (const d of res.documents || []) {
            if (d.pdfBase64) blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: d.pdfBase64 }, title: d.name });
          }
          results.push({
            type: 'tool_result',
            tool_use_id: tu.id,
            content: blocks.length ? [{ type: 'text', text: res.content || '(sin contenido)' }, ...blocks] : res.content || '(sin contenido)',
            ...(res.isError ? { is_error: true } : {}),
          });
        }
      } finally {
        // Todos los resultados en un único mensaje de usuario (también si se cancela).
        if (results.length) conversation.push({ role: 'user', content: results });
      }
      if (totals.toolCost) emitUsage();
      autosave();
    }
  } finally {
    saveTranscript();
  }
}

async function testAnthropic(apiKey) {
  if (!apiKey) throw new AppError('No hay API key.', 'NO_API_KEY');
  try {
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 15000 });
    const page = await client.models.list({ limit: 20 });
    return { ok: true, models: (page.data || []).map((m) => m.id) };
  } catch (err) {
    throw mapError(err);
  }
}

module.exports = { sendToClaudeAPI, testAnthropic, DEFAULT_MODEL, requestParamsFor, usageOf, priceFor, buildMessages, forStorage };
