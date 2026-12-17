// Claude vía API de Anthropic (SDK oficial) con streaming y herramientas.
const AnthropicSDK = require('@anthropic-ai/sdk');
const { anthropicTools, executeTool } = require('../tools');
const { toTurns, assistantTextFor, parseDataUrl, isSupportedImage, systemPrompt } = require('../history');
const { AppError, abortError, isAbort } = require('./errors');

const Anthropic = AnthropicSDK.default || AnthropicSDK;
const DEFAULT_MODEL = 'claude-opus-5-5';
const MAX_TOOL_ROUNDS = 25;

// Modelos que aceptan el fallback del servidor ante rechazos de seguridad
// (`fallbacks: "default"`): si el modelo declina, la API reintenta con otro.
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);

// USD por millón de tokens: [entrada, salida, lectura de caché]. Solo para
// mostrar un coste estimado.
const PRICING = {
  'claude-fable-5-2': [8, 40, 0.2],
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
};

// Modelos anteriores a 4.6 (IDs personalizados): sin razonamiento adaptativo.
function isLegacyModel(model) {
  return /claude-3|claude-(opus|sonnet|haiku)-4-[0-5](\b|-)|claude-(opus|sonnet)-4-\d{8}/.test(model);
}

function requestParamsFor(model, effort) {
  const params = {};
  if (isLegacyModel(model)) return params;
  if (/(opus|sonnet)-4-6/.test(model)) {
    params.thinking = { type: 'adaptive' };
    params.output_config = { effort: effort === 'xhigh' ? 'high' : effort };
  } else {
    // display "summarized": muestra un resumen del razonamiento en la UI.
    params.thinking = { type: 'adaptive', display: 'summarized' };
    params.output_config = { effort };
  }
  if (FALLBACK_MODELS.has(model)) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  return params;
}

function estimateCost(model, usage) {
  const price = PRICING[model];
  if (!price || !usage) return null;
  const [inP, outP, readP] = price;
  return (
    ((usage.input_tokens || 0) * inP +
      (usage.cache_creation_input_tokens || 0) * inP * 1.25 +
      (usage.cache_read_input_tokens || 0) * readP +
      (usage.output_tokens || 0) * outP) /
    1e6
  );
}

function buildMessages(messages) {
  const out = [];
  for (const t of toTurns(messages)) {
    if (t.role === 'user') {
      const content = [];
      for (const a of t.attachments || []) {
        const img = parseDataUrl(a.dataUrl);
        if (img && isSupportedImage(img.mediaType)) {
          content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
        }
      }
      content.push({ type: 'text', text: t.text || 'Mira la(s) imagen(es) adjunta(s).' });
      out.push({ role: 'user', content });
    } else {
      out.push({ role: 'assistant', content: [{ type: 'text', text: assistantTextFor(t, 'claude') }] });
    }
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
    return new AppError(`Anthropic rechazó la petición: ${apiMessage}`, 'API');
  }
  if (err instanceof Anthropic.InternalServerError) return new AppError(`Anthropic no está disponible ahora mismo (${err.status}). Reintenta en un momento.`, 'SERVER');
  if (err instanceof Anthropic.APIConnectionError) return new AppError('No se pudo conectar con Anthropic. Revisa tu conexión a internet.', 'NETWORK');
  if (err instanceof Anthropic.APIError) return new AppError(`Error de Anthropic (${err.status}): ${apiMessage}`, 'API');
  return new AppError(apiMessage);
}

async function sendToClaudeAPI({ apiKey, model, effort, messages, projectFolder, onEvent, signal, requestApproval, tools = true }) {
  if (!apiKey) throw new AppError('Falta la API key de Anthropic. Añádela en Configuración o usa Claude Code.', 'NO_API_KEY');
  const modelId = (model || DEFAULT_MODEL).trim();
  const client = new Anthropic({ apiKey, maxRetries: 2 });
  const conversation = buildMessages(messages);
  if (conversation.length === 0) throw new AppError('No hay mensaje que enviar.');

  const base = {
    model: modelId,
    max_tokens: /claude-3/.test(modelId) ? 8192 : 64000,
    system: systemPrompt({ provider: 'claude', projectFolder }),
    // Caché automática del prefijo (system + tools + historial).
    cache_control: { type: 'ephemeral' },
    ...requestParamsFor(modelId, effort || 'high'),
  };
  if (tools && projectFolder) base.tools = anthropicTools();

  onEvent({ type: 'meta', provider: 'claude', route: 'api', modelId });

  const totals = { output: 0, cost: 0 };
  let fullText = '';
  let parseRetries = 0;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let message;
    try {
      const stream = client.beta.messages.stream({ ...base, messages: conversation }, { signal });
      for await (const ev of stream) {
        if (ev.type === 'message_start') {
          if (ev.message?.model && ev.message.model !== modelId) {
            onEvent({ type: 'meta', provider: 'claude', route: 'api', modelId: ev.message.model });
          }
        } else if (ev.type === 'content_block_start') {
          const b = ev.content_block;
          if (b.type === 'text') onEvent({ type: 'block_start', kind: 'text' });
          else if (b.type === 'thinking' || b.type === 'redacted_thinking') onEvent({ type: 'block_start', kind: 'thinking' });
          else if (b.type === 'tool_use') onEvent({ type: 'tool_start', toolUseId: b.id, toolName: b.name });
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
      parseRetries = 0;
    } catch (err) {
      // JSON de herramienta imposible de parsear o conexión caída a mitad:
      // se reintenta el turno (máx. 2). Errores de la API se propagan.
      if (!isAbort(err, signal) && !(err instanceof Anthropic.APIError) && parseRetries < 2) {
        parseRetries++;
        onEvent({ type: 'notice', level: 'info', text: 'Se interrumpió la respuesta; reintentando…' });
        continue;
      }
      throw mapError(err, signal, modelId);
    }

    const usage = message.usage || {};
    totals.output += usage.output_tokens || 0;
    const cost = estimateCost(message.model || modelId, usage);
    if (cost !== null) totals.cost += cost;
    const context = (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
    onEvent({
      type: 'usage',
      inputTokens: context,
      outputTokens: totals.output,
      cacheRead: usage.cache_read_input_tokens || 0,
      cacheCreation: usage.cache_creation_input_tokens || 0,
      contextTokens: context + (usage.output_tokens || 0),
      contextWindow: /haiku-4-5/.test(modelId) ? 200000 : 1000000,
      costUsd: cost !== null ? totals.cost : undefined,
      costEstimated: true,
      modelId: message.model || modelId,
    });

    if (message.stop_reason === 'refusal') {
      onEvent({ type: 'notice', level: 'warning', text: 'Claude declinó responder a esta petición.' });
      return { text: fullText };
    }
    if (message.stop_reason === 'pause_turn') {
      conversation.push({ role: 'assistant', content: echoContent(message.content) });
      continue;
    }

    const content = message.content || [];
    const lastFallback = content.map((b) => b.type).lastIndexOf('fallback');
    const toolUses = content.filter((b, i) => b.type === 'tool_use' && i > lastFallback);
    if (toolUses.length === 0) {
      if (message.stop_reason === 'max_tokens') {
        onEvent({ type: 'notice', level: 'warning', text: 'La respuesta se cortó por el límite de tokens.' });
      }
      return { text: fullText };
    }
    if (message.stop_reason === 'max_tokens') {
      throw new AppError('La respuesta se cortó mientras Claude preparaba una herramienta. Pídele que lo haga en pasos más pequeños.', 'TRUNCATED');
    }

    conversation.push({ role: 'assistant', content: echoContent(content) });
    const results = [];
    for (const tu of toolUses) {
      onEvent({ type: 'tool_input', toolUseId: tu.id, input: tu.input });
      if (signal?.aborted) throw abortError();
      const res = await executeTool(tu.name, tu.input, { projectFolder, requestApproval });
      if (signal?.aborted) throw abortError();
      onEvent({ type: 'tool_result', toolUseId: tu.id, content: res.content, isError: res.isError, meta: res.meta });
      results.push({
        type: 'tool_result',
        tool_use_id: tu.id,
        content: res.content || '(sin contenido)',
        ...(res.isError ? { is_error: true } : {}),
      });
    }
    // Todos los resultados en un único mensaje de usuario.
    conversation.push({ role: 'user', content: results });
  }
  onEvent({ type: 'notice', level: 'warning', text: `Se alcanzó el máximo de ${MAX_TOOL_ROUNDS} rondas de herramientas en esta respuesta.` });
  return { text: fullText };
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

module.exports = { sendToClaudeAPI, testAnthropic, DEFAULT_MODEL, requestParamsFor };
