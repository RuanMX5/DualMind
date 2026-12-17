// DeepSeek (API compatible con OpenAI) con streaming SSE y tool calling.
const axios = require('axios');
const { openAITools, executeTool } = require('../tools');
const { toTurns, assistantTextFor, systemPrompt } = require('../history');
const { AppError, abortError, isAbort } = require('./errors');

const BASE_URL = 'https://api.deepseek.com';
const MAX_TOOL_ROUNDS = 25;
const INACTIVITY_MS = 120000;

async function readBody(stream) {
  if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return String(stream || '');
  let text = '';
  for await (const chunk of stream) text += chunk.toString('utf-8');
  return text;
}

async function toAppError(err, signal) {
  if (isAbort(err, signal)) return abortError();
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
    return new AppError(`DeepSeek respondió ${status}: ${detail || err.message}`, 'API');
  }
  if (['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'].includes(err.code)) {
    return new AppError('No se pudo conectar con DeepSeek. Revisa tu conexión a internet.', 'NETWORK');
  }
  if (err.code === 'ECONNABORTED') return new AppError('DeepSeek tardó demasiado en responder.', 'TIMEOUT');
  return err instanceof AppError ? err : new AppError(err.message || String(err));
}

// Lee el stream SSE y emite eventos a la UI a medida que llegan.
async function consumeStream(stream, { onEvent, signal }) {
  let buffer = '';
  let content = '';
  let reasoning = '';
  let usage = null;
  let finishReason = null;
  const toolCalls = [];
  let timer = null;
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
      reasoning += delta.reasoning_content;
      onEvent({ type: 'block_delta', kind: 'thinking', text: delta.reasoning_content });
    }
    if (delta.content) {
      content += delta.content;
      onEvent({ type: 'block_delta', kind: 'text', text: delta.content });
    }
    for (const tc of delta.tool_calls || []) {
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
      buffer += chunk.toString('utf-8');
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
    throw err instanceof AppError ? err : new AppError(`Se cortó la conexión con DeepSeek: ${err.message}`, 'NETWORK');
  } finally {
    clearTimeout(timer);
  }
  return { content, reasoning, usage, finishReason, toolCalls: toolCalls.filter(Boolean) };
}

function buildMessages(messages, projectFolder) {
  const turns = toTurns(messages);
  const result = [{ role: 'system', content: systemPrompt({ provider: 'deepseek', projectFolder }) }];
  for (const t of turns) {
    if (t.role === 'user') {
      let text = t.text;
      if (t.attachments?.length) {
        const names = t.attachments.map((a) => a.name || 'imagen').join(', ');
        text += `\n\n[Nota de DualMind: el usuario adjuntó ${t.attachments.length} imagen(es) (${names}), pero este modelo de DeepSeek no puede ver imágenes. Explícaselo y pídele que describa el contenido o que cambie a Claude.]`;
      }
      result.push({ role: 'user', content: text.trim() || '(mensaje vacío)' });
    } else {
      result.push({ role: 'assistant', content: assistantTextFor(t, 'deepseek') });
    }
  }
  return result;
}

async function sendToDeepSeek({ apiKey, model, thinking, messages, projectFolder, onEvent, signal, requestApproval, tools = true }) {
  if (!apiKey) throw new AppError('Falta la API key de DeepSeek. Añádela en Configuración.', 'NO_API_KEY');
  const modelId = model || 'deepseek-flash';
  const useTools = tools && !!projectFolder;
  const apiMessages = buildMessages(messages, projectFolder);
  onEvent({ type: 'meta', provider: 'deepseek', route: 'api', modelId });

  let outputTokens = 0;
  let lastUsage = null;
  let fullText = '';

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const body = {
      model: modelId,
      messages: apiMessages,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (thinking === 'off') body.thinking = { type: 'disabled' };
    else body.reasoning_effort = thinking || 'high';
    if (useTools) body.tools = openAITools();

    let response;
    try {
      response = await axios.post(`${BASE_URL}/chat/completions`, body, {
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        responseType: 'stream',
        timeout: 60000,
        signal,
      });
    } catch (err) {
      throw await toAppError(err, signal);
    }

    const result = await consumeStream(response.data, { onEvent, signal });
    fullText += result.content;
    if (result.usage) {
      lastUsage = result.usage;
      outputTokens += result.usage.completion_tokens || 0;
      onEvent({
        type: 'usage',
        inputTokens: result.usage.prompt_tokens || 0,
        outputTokens,
        cacheRead: result.usage.prompt_cache_hit_tokens || 0,
        contextTokens: (result.usage.prompt_tokens || 0) + (result.usage.completion_tokens || 0),
        contextWindow: 1000000,
        modelId,
      });
    }

    if (result.toolCalls.length === 0) {
      if (result.finishReason === 'length') {
        onEvent({ type: 'notice', level: 'warning', text: 'La respuesta se cortó por el límite de longitud del modelo.' });
      }
      return { text: fullText, usage: lastUsage };
    }
    if (result.finishReason === 'length') {
      throw new AppError('La respuesta de DeepSeek se cortó mientras preparaba una herramienta. Pídele que lo haga en pasos más pequeños.', 'TRUNCATED');
    }

    // Turno del asistente con sus tool_calls (y su razonamiento, que DeepSeek
    // recomienda devolver dentro del mismo turno).
    const assistantMsg = {
      role: 'assistant',
      content: result.content || '',
      tool_calls: result.toolCalls.map(({ announced, ...tc }) => tc),
    };
    if (result.reasoning) assistantMsg.reasoning_content = result.reasoning;
    apiMessages.push(assistantMsg);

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
      const res = args
        ? await executeTool(call.function.name, args, { projectFolder, requestApproval })
        : { isError: true, content: JSON.stringify({ INVALID_JSON: call.function.arguments }) };
      if (signal?.aborted) throw abortError();
      onEvent({ type: 'tool_result', toolUseId: call.id, content: res.content, isError: res.isError, meta: res.meta });
      apiMessages.push({ role: 'tool', tool_call_id: call.id, content: res.content || '(sin contenido)' });
    }
  }
  onEvent({ type: 'notice', level: 'warning', text: `Se alcanzó el máximo de ${MAX_TOOL_ROUNDS} rondas de herramientas en esta respuesta.` });
  return { text: fullText, usage: lastUsage };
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

module.exports = { sendToDeepSeek, testDeepSeek };
