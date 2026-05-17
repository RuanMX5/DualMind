const axios = require('axios');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const { app } = require('electron');
const fileTools = require('./fileTools');

const DEEPSEEK_URL = 'https://api.deepseek.com/v1/chat/completions';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_CLAUDE_API_MODEL = 'claude-sonnet-4-5';
const CLAUDE_API_VERSION = '2023-06-01';

const CLAUDE_CANDIDATES = [
  'claude.cmd',
  'claude.exe',
  'claude'
];

function getExtraSearchPaths () {
  const home = os.homedir();
  return [
    path.join(home, 'AppData', 'Roaming', 'npm'),
    path.join(home, 'AppData', 'Roaming', 'npm', 'node_modules', '.bin'),
    path.join(home, 'AppData', 'Local', 'npm', 'node_modules', '.bin'),
    path.join(home, 'AppData', 'Local', 'Yarn', 'bin'),
    path.join(home, 'AppData', 'Local', 'pnpm'),
    path.join('C:', 'Program Files', 'nodejs'),
    path.join('C:', 'Program Files (x86)', 'nodejs')
  ];
}

function fileExists (target) {
  try {
    return fs.existsSync(target) && fs.statSync(target).isFile();
  } catch (_error) {
    return false;
  }
}

function resolveClaudeBinary () {
  const tried = [];
  const pathEnv = process.env.PATH || '';
  const sep = process.platform === 'win32' ? ';' : ':';
  const pathDirs = pathEnv.split(sep).filter(Boolean);
  const extraDirs = getExtraSearchPaths();
  const allDirs = [...pathDirs, ...extraDirs];

  for (const dir of allDirs) {
    for (const candidate of CLAUDE_CANDIDATES) {
      const full = path.join(dir, candidate);
      tried.push(full);
      if (fileExists(full)) {
        return { path: full, tried };
      }
    }
  }
  return { path: null, tried };
}

function buildEnhancedPath () {
  const current = process.env.PATH || '';
  const sep = process.platform === 'win32' ? ';' : ':';
  const extras = getExtraSearchPaths().filter(dir => {
    try {
      return fs.existsSync(dir);
    } catch (_error) {
      return false;
    }
  });
  return [...new Set([...current.split(sep).filter(Boolean), ...extras])].join(sep);
}

function getDeepSeekTools () {
  return [
    {
      type: 'function',
      function: {
        name: 'list_files',
        description: 'Lista archivos y carpetas dentro de la carpeta de proyecto. Path relativo, "" o "." para la raíz.',
        parameters: {
          type: 'object',
          properties: {
            relative_path: { type: 'string' }
          },
          required: ['relative_path']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Lee el contenido completo de un archivo de texto. Path relativo a la carpeta de proyecto.',
        parameters: {
          type: 'object',
          properties: {
            relative_path: { type: 'string' }
          },
          required: ['relative_path']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_file',
        description: 'Crea un archivo nuevo con el contenido dado. Falla si ya existe.',
        parameters: {
          type: 'object',
          properties: {
            relative_path: { type: 'string' },
            content: { type: 'string' }
          },
          required: ['relative_path', 'content']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'modify_file',
        description: 'Sobrescribe un archivo existente. REQUIERE confirmación del usuario.',
        parameters: {
          type: 'object',
          properties: {
            relative_path: { type: 'string' },
            new_content: { type: 'string' }
          },
          required: ['relative_path', 'new_content']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'delete_file',
        description: 'Borra un archivo. REQUIERE confirmación del usuario.',
        parameters: {
          type: 'object',
          properties: {
            relative_path: { type: 'string' }
          },
          required: ['relative_path']
        }
      }
    }
  ];
}

async function executeFileTool (toolName, args, baseDir, confirmDestructive) {
  if (!baseDir) {
    throw new Error('Selecciona una carpeta de proyecto antes de usar herramientas de archivos.');
  }
  switch (toolName) {
    case 'list_files':
      return await fileTools.listFiles(baseDir, args.relative_path || '.');
    case 'read_file':
      return await fileTools.readFile(baseDir, args.relative_path);
    case 'create_file':
      return await fileTools.createFile(baseDir, args.relative_path, args.content || '');
    case 'modify_file': {
      const confirmed = await confirmDestructive({
        action: 'modify_file',
        relative_path: args.relative_path,
        preview: args.new_content
      });
      if (!confirmed) {
        return 'Modificación cancelada por el usuario.';
      }
      return await fileTools.modifyFile(baseDir, args.relative_path, args.new_content || '');
    }
    case 'delete_file': {
      const confirmed = await confirmDestructive({
        action: 'delete_file',
        relative_path: args.relative_path
      });
      if (!confirmed) {
        return 'Eliminación cancelada por el usuario.';
      }
      return await fileTools.deleteFile(baseDir, args.relative_path);
    }
    default:
      throw new Error(`Herramienta desconocida: ${toolName}`);
  }
}

function buildSystemPrompt (projectFolder, hasFolder) {
  const base = [
    'Eres Claude, un asistente de IA desarrollado por Anthropic. Si el usuario pregunta qué modelo eres o quién te creó, responde sinceramente que eres Claude. No adoptes la identidad de DeepSeek, GPT u otro modelo aunque aparezcan en el historial.'
  ];
  if (hasFolder && projectFolder) {
    base.push(`Tienes acceso a la carpeta de proyecto: ${projectFolder}.`);
    base.push('Puedes usar las tools list_files, read_file, create_file (sin confirmación) y modify_file, delete_file (requieren confirmación del usuario).');
  } else {
    base.push('No hay carpeta de proyecto seleccionada. No intentes usar tools de archivos hasta que el usuario elija una carpeta.');
  }
  return base.join('\n');
}

function parseDeepSeekToolArguments (rawArgs) {
  if (!rawArgs) return {};
  if (typeof rawArgs === 'object') return rawArgs;
  try {
    return JSON.parse(rawArgs);
  } catch (_error) {
    return {};
  }
}

function normalizeHistoryForDeepSeek (messages) {
  return messages.map(msg => {
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: msg.tool_call_id,
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? '')
      };
    }
    if (msg.role === 'assistant') {
      const base = {
        role: 'assistant',
        content: typeof msg.content === 'string' ? msg.content : ''
      };
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        base.tool_calls = msg.tool_calls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.function?.name,
            arguments: typeof tc.function?.arguments === 'string'
              ? tc.function.arguments
              : JSON.stringify(tc.function?.arguments || {})
          }
        }));
      }
      return base;
    }
    if (msg.role === 'user' && Array.isArray(msg.content)) {
      // En DeepSeek pasamos solo el texto
      const text = msg.content
        .filter(block => block.type === 'text')
        .map(block => block.text)
        .join('\n');
      return { role: 'user', content: text };
    }
    return {
      role: msg.role,
      content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? '')
    };
  });
}

async function sendToDeepSeek ({
  apiKey,
  messages,
  projectFolder,
  hasFolder,
  confirmDestructive,
  onEvent,
  signal
}) {
  if (!apiKey) {
    throw new Error('Falta la API key de DeepSeek.');
  }

  const tools = getDeepSeekTools();
  const systemPrompt = buildSystemPrompt(projectFolder, hasFolder);
  const internalMessages = [
    { role: 'system', content: systemPrompt },
    ...normalizeHistoryForDeepSeek(messages)
  ];

  let safety = 0;
  while (safety < 10) {
    safety += 1;

    const response = await axios.post(
      DEEPSEEK_URL,
      {
        model: 'deepseek-chat',
        messages: internalMessages,
        tools,
        tool_choice: 'auto',
        stream: true
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        responseType: 'stream',
        signal
      }
    );

    let buffer = '';
    let assistantContent = '';
    let toolCalls = [];
    let usage = null;

    await new Promise((resolve, reject) => {
      response.data.on('data', chunk => {
        buffer += chunk.toString('utf-8');
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            const delta = parsed.choices?.[0]?.delta;
            if (delta?.content) {
              assistantContent += delta.content;
              onEvent({ type: 'delta', text: delta.content });
            }
            if (delta?.tool_calls) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                if (!toolCalls[idx]) {
                  toolCalls[idx] = {
                    id: tc.id || '',
                    type: 'function',
                    function: { name: '', arguments: '' }
                  };
                }
                if (tc.id) toolCalls[idx].id = tc.id;
                if (tc.function?.name) toolCalls[idx].function.name += tc.function.name;
                if (tc.function?.arguments) toolCalls[idx].function.arguments += tc.function.arguments;
              }
            }
            if (parsed.usage) {
              usage = parsed.usage;
            }
          } catch (_error) {
            // ignorar líneas mal formadas
          }
        }
      });
      response.data.on('end', resolve);
      response.data.on('error', reject);
    });

    const cleanedToolCalls = toolCalls.filter(Boolean);

    if (cleanedToolCalls.length === 0) {
      if (usage) {
        onEvent({
          type: 'usage',
          provider: 'deepseek',
          inputTokens: usage.prompt_tokens,
          outputTokens: usage.completion_tokens
        });
      }
      onEvent({ type: 'final', text: assistantContent });
      return;
    }

    internalMessages.push({
      role: 'assistant',
      content: assistantContent,
      tool_calls: cleanedToolCalls
    });
    onEvent({
      type: 'assistant_partial',
      text: assistantContent,
      tool_calls: cleanedToolCalls
    });

    for (const toolCall of cleanedToolCalls) {
      const name = toolCall.function?.name;
      const args = parseDeepSeekToolArguments(toolCall.function?.arguments);
      onEvent({ type: 'tool_call', name, args, tool_call_id: toolCall.id });
      let toolResult;
      try {
        toolResult = await executeFileTool(name, args, projectFolder, confirmDestructive);
      } catch (error) {
        toolResult = `Error ejecutando ${name}: ${error.message}`;
      }
      internalMessages.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        content: typeof toolResult === 'string' ? toolResult : JSON.stringify(toolResult)
      });
      onEvent({ type: 'tool_result', tool_call_id: toolCall.id, name, result: toolResult });
    }
  }

  throw new Error('Se excedió el número máximo de iteraciones de tool-calling.');
}

async function detectClaudeSession (projectFolder) {
  if (!projectFolder) return null;
  try {
    const home = os.homedir();
    const slug = projectFolder.replace(/[\\/:]/g, '-');
    const sessionDir = path.join(home, '.claude', 'projects', slug);
    const entries = await fsp.readdir(sessionDir).catch(() => []);
    if (entries.length === 0) return null;
    const sessions = entries
      .filter(name => name.endsWith('.jsonl'))
      .map(name => ({
        id: name.replace('.jsonl', ''),
        path: path.join(sessionDir, name)
      }));
    if (sessions.length === 0) return null;
    let latest = null;
    for (const session of sessions) {
      const stat = await fsp.stat(session.path).catch(() => null);
      if (!stat) continue;
      if (!latest || stat.mtimeMs > latest.mtimeMs) {
        latest = { ...session, mtimeMs: stat.mtimeMs };
      }
    }
    return latest;
  } catch (_error) {
    return null;
  }
}

async function sendToClaude ({
  messages,
  projectFolder,
  onEvent,
  signal,
  binaryPath: explicitBinary,
  resumeSessionId: explicitResume
}) {
  const lastUser = [...messages].reverse().find(msg => msg.role === 'user');
  if (!lastUser) {
    throw new Error('No hay mensaje del usuario para enviar a Claude.');
  }
  const userText = typeof lastUser.content === 'string'
    ? lastUser.content
    : Array.isArray(lastUser.content)
      ? lastUser.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
      : '';

  const resolved = explicitBinary && fileExists(explicitBinary)
    ? { path: explicitBinary, tried: [explicitBinary] }
    : resolveClaudeBinary();

  if (!resolved.path) {
    const triedList = resolved.tried.slice(0, 10).join('\n');
    const error = new Error('CLAUDE_NOT_FOUND');
    error.details = `No se encontró el binario claude. Rutas probadas (primeras 10):\n${triedList}`;
    throw error;
  }

  const cwd = projectFolder && fs.existsSync(projectFolder) ? projectFolder : process.cwd();

  let resumeId = explicitResume || null;
  if (!resumeId) {
    const latest = await detectClaudeSession(projectFolder);
    if (latest) resumeId = latest.id;
  }

  const args = ['-p', userText, '--output-format', 'stream-json', '--verbose'];
  if (resumeId) {
    args.push('--resume', resumeId);
  }

  onEvent({ type: 'cli_meta', binary: resolved.path, resumeSessionId: resumeId });

  return await new Promise((resolve, reject) => {
    const child = spawn(resolved.path, args, {
      cwd,
      env: { ...process.env, PATH: buildEnhancedPath() },
      shell: false,
      windowsHide: true
    });

    let stderr = '';
    let buffer = '';
    let finalText = '';
    let totalUsage = { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 };
    let sessionId = resumeId;
    let cancelled = false;

    if (signal) {
      const onAbort = () => {
        cancelled = true;
        child.kill('SIGTERM');
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }

    function processLine (line) {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const event = JSON.parse(trimmed);
        if (event.type === 'system' && event.subtype === 'init') {
          if (event.session_id) {
            sessionId = event.session_id;
            onEvent({ type: 'cli_session', sessionId });
          }
          return;
        }
        if (event.type === 'assistant' && event.message) {
          const blocks = event.message.content || [];
          for (const block of blocks) {
            if (block.type === 'text' && block.text) {
              finalText += block.text;
              onEvent({ type: 'delta', text: block.text });
            }
          }
          if (event.message.usage) {
            const u = event.message.usage;
            totalUsage.input += u.input_tokens || 0;
            totalUsage.output += u.output_tokens || 0;
            totalUsage.cacheCreation += u.cache_creation_input_tokens || 0;
            totalUsage.cacheRead += u.cache_read_input_tokens || 0;
          }
          return;
        }
        if (event.type === 'result') {
          if (event.usage) {
            const u = event.usage;
            totalUsage.input += u.input_tokens || 0;
            totalUsage.output += u.output_tokens || 0;
            totalUsage.cacheCreation += u.cache_creation_input_tokens || 0;
            totalUsage.cacheRead += u.cache_read_input_tokens || 0;
          }
          if (event.result && !finalText) {
            finalText = event.result;
            onEvent({ type: 'delta', text: event.result });
          }
        }
      } catch (_error) {
        // ignorar líneas no JSON
      }
    }

    child.stdout.on('data', chunk => {
      buffer += chunk.toString('utf-8');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        processLine(line);
      }
    });

    child.stderr.on('data', chunk => {
      stderr += chunk.toString('utf-8');
    });

    child.on('error', err => {
      reject(new Error(`No se pudo lanzar claude: ${err.message}`));
    });

    child.on('close', code => {
      if (buffer) {
        processLine(buffer);
        buffer = '';
      }
      if (cancelled) {
        onEvent({ type: 'cancelled' });
        resolve();
        return;
      }
      if (code !== 0) {
        const msg = stderr.trim() || `claude terminó con código ${code}`;
        reject(new Error(msg));
        return;
      }
      onEvent({
        type: 'usage',
        provider: 'claude_cli',
        inputTokens: totalUsage.input,
        outputTokens: totalUsage.output,
        cacheCreationTokens: totalUsage.cacheCreation,
        cacheReadTokens: totalUsage.cacheRead,
        sessionId
      });
      onEvent({ type: 'final', text: finalText });
      resolve();
    });
  });
}

function buildAnthropicTools () {
  const tools = [
    {
      name: 'list_files',
      description: 'Lista archivos y carpetas dentro de la carpeta de proyecto. Path relativo, "" o "." para la raíz.',
      input_schema: {
        type: 'object',
        properties: {
          relative_path: { type: 'string' }
        },
        required: ['relative_path']
      }
    },
    {
      name: 'read_file',
      description: 'Lee el contenido completo de un archivo de texto. Path relativo a la carpeta de proyecto.',
      input_schema: {
        type: 'object',
        properties: {
          relative_path: { type: 'string' }
        },
        required: ['relative_path']
      }
    },
    {
      name: 'create_file',
      description: 'Crea un archivo nuevo con el contenido dado. Falla si ya existe.',
      input_schema: {
        type: 'object',
        properties: {
          relative_path: { type: 'string' },
          content: { type: 'string' }
        },
        required: ['relative_path', 'content']
      }
    },
    {
      name: 'modify_file',
      description: 'Sobrescribe un archivo existente. REQUIERE confirmación del usuario.',
      input_schema: {
        type: 'object',
        properties: {
          relative_path: { type: 'string' },
          new_content: { type: 'string' }
        },
        required: ['relative_path', 'new_content']
      }
    },
    {
      name: 'delete_file',
      description: 'Borra un archivo. REQUIERE confirmación del usuario.',
      input_schema: {
        type: 'object',
        properties: {
          relative_path: { type: 'string' }
        },
        required: ['relative_path']
      }
    }
  ];

  // Prompt caching: marcar la última tool con cache_control para que Anthropic
  // cachee todo el bloque de definiciones (son estáticas entre turnos).
  if (tools.length > 0) {
    tools[tools.length - 1].cache_control = { type: 'ephemeral' };
  }

  return tools;
}

function buildAnthropicMessages (messages) {
  const result = [];
  for (const msg of messages) {
    if (msg.role === 'system') continue;
    if (msg.role === 'tool') {
      // Se transforma a user con tool_result en el bucle de assistant
      continue;
    }
    if (msg.role === 'assistant') {
      const contentBlocks = [];
      const textContent = typeof msg.content === 'string' ? msg.content : '';
      if (textContent) {
        contentBlocks.push({ type: 'text', text: textContent });
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          const args = typeof tc.function?.arguments === 'string'
            ? (() => { try { return JSON.parse(tc.function.arguments); } catch { return {}; } })()
            : (tc.function?.arguments || {});
          contentBlocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.function?.name,
            input: args
          });
        }
      } else if (Array.isArray(msg.content)) {
        // Ya viene en bloques nativos
        contentBlocks.length = 0;
        for (const block of msg.content) {
          if (block.type === 'text' && block.text) {
            contentBlocks.push({ type: 'text', text: block.text });
          } else if (block.type === 'tool_use') {
            contentBlocks.push({
              type: 'tool_use',
              id: block.id,
              name: block.name,
              input: block.input || {}
            });
          }
        }
      }
      // FIX D: si tras procesar no hay bloques, saltar el mensaje
      // (un assistant vacío también puede romper la API en algunos casos).
      if (contentBlocks.length === 0) continue;
      result.push({ role: 'assistant', content: contentBlocks });
      continue;
    }
    if (msg.role === 'user') {
      if (Array.isArray(msg.content)) {
        const contentBlocks = [];
        for (const item of msg.content) {
          if (item.type === 'text' && item.text) {
            contentBlocks.push({ type: 'text', text: item.text });
          } else if (item.type === 'image' && item.source) {
            contentBlocks.push({
              type: 'image',
              source: item.source
            });
          } else if (item?.type === 'tool_result') {
            // FIX B: blindar tool_result con contenido vacío.
            // Anthropic rechaza el request entero si el content está vacío
            // ("user messages must have non-empty content").
            const rawContent = typeof item.content === 'string'
              ? item.content
              : JSON.stringify(item.content ?? '');
            const safeContent = (rawContent && rawContent.length > 0)
              ? rawContent
              : '(sin contenido)';
            contentBlocks.push({
              type: 'tool_result',
              tool_use_id: item.tool_use_id,
              content: safeContent,
              ...(item.is_error ? { is_error: true } : {})
            });
          }
        }
        // FIX D: si el array quedó vacío tras filtrar, saltar el mensaje.
        if (contentBlocks.length === 0) continue;
        result.push({ role: 'user', content: contentBlocks });
      } else {
        // FIX C: sanitizer de mensajes de usuario con string vacío.
        const text = (msg.content ?? '').toString();
        if (text.trim().length === 0) continue;
        result.push({ role: 'user', content: text });
      }
    }
  }
  return result;
}

// Prompt caching: marca el último bloque de contenido del penúltimo turno del
// usuario con cache_control. Esto permite que Anthropic cachee todo el prefijo
// de la conversación, ahorrando ~85% en input tokens en turnos posteriores.
function applyCacheBreakpoints (apiMessages) {
  // Encontrar los índices de todos los turnos de usuario
  const userIndices = [];
  for (let i = 0; i < apiMessages.length; i++) {
    if (apiMessages[i].role === 'user') userIndices.push(i);
  }

  // Marcar el penúltimo turno de usuario (el último es el mensaje nuevo,
  // el penúltimo es el "techo" estable que ya fue procesado).
  if (userIndices.length >= 2) {
    const targetIdx = userIndices[userIndices.length - 2];
    const target = apiMessages[targetIdx];
    if (Array.isArray(target.content) && target.content.length > 0) {
      const lastBlock = target.content[target.content.length - 1];
      lastBlock.cache_control = { type: 'ephemeral' };
    } else if (typeof target.content === 'string') {
      // Convertir a bloque para poder añadir cache_control
      apiMessages[targetIdx] = {
        role: 'user',
        content: [{ type: 'text', text: target.content, cache_control: { type: 'ephemeral' } }]
      };
    }
  }

  return apiMessages;
}

async function sendToClaudeAPI ({
  apiKey,
  model,
  messages,
  projectFolder,
  hasFolder,
  confirmDestructive,
  onEvent,
  signal
}) {
  if (!apiKey) {
    throw new Error('Falta la API key de Anthropic.');
  }

  const tools = buildAnthropicTools();
  const systemPrompt = buildSystemPrompt(projectFolder, hasFolder);
  const modelToUse = model || DEFAULT_CLAUDE_API_MODEL;

  // Historial interno para iterar tool-calls. Empieza con el historial entrante
  // y vamos añadiendo respuestas del assistant y resultados de tools.
  const working = [...messages];

  let safety = 0;
  while (safety < 10) {
    safety += 1;

    const apiMessages = applyCacheBreakpoints(buildAnthropicMessages(working));

    // System prompt como bloque con cache_control para que se cachee el prefijo
    // estático (instrucciones + descripción de carpeta). El header anthropic-beta
    // habilita prompt caching en la API.
    const systemBlocks = [
      { type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }
    ];

    const body = {
      model: modelToUse,
      max_tokens: 16384,
      system: systemBlocks,
      messages: apiMessages,
      ...(tools ? { tools } : {})
    };

    let response;
    try {
      response = await axios.post(ANTHROPIC_URL, body, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': CLAUDE_API_VERSION,
          'anthropic-beta': 'prompt-caching-2024-07-31',
          'content-type': 'application/json'
        },
        signal,
        timeout: 120000
      });
    } catch (error) {
      if (error.response) {
        const detail = typeof error.response.data === 'object'
          ? JSON.stringify(error.response.data)
          : String(error.response.data);
        throw new Error(`Anthropic: ${error.message}. ${detail}`);
      }
      throw error;
    }

    const data = response.data;
    const contentBlocks = data.content || [];

    let assistantText = '';
    const toolUses = [];
    for (const block of contentBlocks) {
      if (block.type === 'text' && block.text) {
        assistantText += block.text;
        onEvent({ type: 'delta', text: block.text });
      } else if (block.type === 'tool_use') {
        toolUses.push(block);
      }
    }

    if (data.usage) {
      onEvent({
        type: 'usage',
        provider: 'claude_api',
        inputTokens: data.usage.input_tokens,
        outputTokens: data.usage.output_tokens,
        cacheCreationTokens: data.usage.cache_creation_input_tokens || 0,
        cacheReadTokens: data.usage.cache_read_input_tokens || 0,
        model: data.model || modelToUse
      });
    }

    if (toolUses.length === 0) {
      onEvent({ type: 'final', text: assistantText });
      return;
    }

    // Añadir el turno del assistant con sus tool_use al historial
    working.push({
      role: 'assistant',
      content: contentBlocks.map(block => {
        if (block.type === 'text') return { type: 'text', text: block.text };
        if (block.type === 'tool_use') {
          return { type: 'tool_use', id: block.id, name: block.name, input: block.input || {} };
        }
        return block;
      })
    });

    onEvent({
      type: 'assistant_partial',
      text: assistantText,
      tool_calls: toolUses.map(t => ({
        id: t.id,
        type: 'function',
        function: { name: t.name, arguments: JSON.stringify(t.input || {}) }
      }))
    });

    // Ejecutar cada tool y construir un único mensaje user con todos los tool_result
    const toolResults = [];
    for (const tu of toolUses) {
      const name = tu.name;
      const args = tu.input || {};
      onEvent({ type: 'tool_call', name, args, tool_call_id: tu.id });
      let toolResult;
      let isError = false;
      try {
        toolResult = await executeFileTool(name, args, projectFolder, confirmDestructive);
      } catch (error) {
        toolResult = `Error ejecutando ${name}: ${error.message}`;
        isError = true;
      }
      // FIX B (también aquí, defensa en profundidad): blindar resultado vacío
      // antes de meterlo en el historial. Así, aunque una tool nueva olvide
      // devolver texto, no rompemos la siguiente llamada a la API.
      const rawResult = typeof toolResult === 'string' ? toolResult : JSON.stringify(toolResult);
      const safeResult = (rawResult && rawResult.length > 0) ? rawResult : '(sin contenido)';
      toolResults.push({
        type: 'tool_result',
        tool_use_id: tu.id,
        content: safeResult,
        ...(isError ? { is_error: true } : {})
      });
      onEvent({ type: 'tool_result', tool_call_id: tu.id, name, result: toolResult });
    }

    working.push({ role: 'user', content: toolResults });
  }

  throw new Error('Se excedió el número máximo de iteraciones de tool-calling (Claude API).');
}

module.exports = {
  sendToDeepSeek,
  sendToClaude,
  sendToClaudeAPI,
  resolveClaudeBinary,
  detectClaudeSession
};
