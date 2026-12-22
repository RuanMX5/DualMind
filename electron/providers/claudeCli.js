// Claude Code (CLI oficial `claude`) como subproceso. Usa el modo
// stream-json bidireccional: el prompt va por stdin, la respuesta llega por
// stdout como eventos JSON (texto token a token, herramientas, uso) y las
// peticiones de permiso se responden desde DualMind. No se lee ni reutiliza
// el token OAuth de Claude Code: solo se invoca el binario.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
const { toTurns, transcript, parseDataUrl, isSupportedImage, CLI_APPEND_PROMPT } = require('../history');
const { AppError, abortError } = require('./errors');

const IS_WIN = process.platform === 'win32';
const INACTIVITY_MS = 10 * 60 * 1000;

// ===== Localizar el ejecutable =====
function candidateDirs() {
  const home = os.homedir();
  const sep = IS_WIN ? ';' : ':';
  const fromPath = (process.env.PATH || '').split(sep).filter(Boolean);
  const extras = IS_WIN
    ? [
        path.join(home, '.local', 'bin'),
        path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'),
        path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'claude'),
        path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'pnpm'),
        path.join(home, 'AppData', 'Local', 'Yarn', 'bin'),
        path.join(home, '.bun', 'bin'),
        'C:\\Program Files\\nodejs',
      ]
    : [path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', path.join(home, '.bun', 'bin')];
  return [...new Set([...fromPath, ...extras])];
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// Un .cmd de npm es solo un envoltorio: buscamos el ejecutable real para poder
// lanzarlo sin cmd.exe (evita problemas de comillas y límites de longitud).
function resolveWrapper(wrapperPath) {
  const dir = path.dirname(wrapperPath);
  const pkgDir = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
  const nativeExe = path.join(pkgDir, 'bin', IS_WIN ? 'claude.exe' : 'claude');
  if (isFile(nativeExe)) return { command: nativeExe, prefix: [], env: {} };
  try {
    const text = fs.readFileSync(wrapperPath, 'utf-8');
    const match = /"%(?:~)?dp0%?\\?([^"]+?\.(?:exe|js|cjs|mjs))"/i.exec(text);
    if (match) {
      const target = path.join(dir, match[1]);
      if (isFile(target)) {
        if (/\.exe$/i.test(target)) return { command: target, prefix: [], env: {} };
        // Versiones antiguas en JS: usamos el Node embebido en Electron.
        return { command: process.execPath, prefix: [target], env: { ELECTRON_RUN_AS_NODE: '1' } };
      }
    }
  } catch {
    // ignorado: se intenta el siguiente candidato
  }
  for (const js of ['cli.js', 'cli-wrapper.cjs']) {
    const script = path.join(pkgDir, js);
    if (isFile(script)) return { command: process.execPath, prefix: [script], env: { ELECTRON_RUN_AS_NODE: '1' } };
  }
  return null;
}

function resolveCandidate(file) {
  if (!isFile(file)) return null;
  if (IS_WIN && /\.(cmd|bat|ps1)$/i.test(file)) return resolveWrapper(file);
  if (/\.(js|cjs|mjs)$/i.test(file)) return { command: process.execPath, prefix: [file], env: { ELECTRON_RUN_AS_NODE: '1' } };
  return { command: file, prefix: [], env: {} };
}

let cached = null;

function resolveClaude(customPath) {
  if (customPath) {
    const spec = resolveCandidate(customPath);
    if (!spec) throw new AppError(`No se encontró Claude Code en la ruta configurada: ${customPath}`, 'CLAUDE_NOT_FOUND');
    return spec;
  }
  if (cached) return cached;
  const names = IS_WIN ? ['claude.exe', 'claude.cmd', 'claude.bat'] : ['claude'];
  for (const dir of candidateDirs()) {
    for (const name of names) {
      const spec = resolveCandidate(path.join(dir, name));
      if (spec) {
        cached = spec;
        return spec;
      }
    }
  }
  throw new AppError(
    'No se encontró Claude Code. Instálalo con "npm install -g @anthropic-ai/claude-code" (o el instalador oficial), inicia sesión ejecutando "claude" en una terminal y vuelve a intentarlo. También puedes indicar la ruta en Configuración.',
    'CLAUDE_NOT_FOUND'
  );
}

function resetCache() {
  cached = null;
}

function enhancedEnv(extra = {}) {
  const sep = IS_WIN ? ';' : ':';
  return {
    ...process.env,
    PATH: candidateDirs().join(sep),
    ...extra,
  };
}

async function getStatus(customPath) {
  let spec;
  try {
    spec = resolveClaude(customPath);
  } catch (err) {
    return { found: false, error: err.message };
  }
  const location = spec.prefix[0] || spec.command;
  return new Promise((resolve) => {
    execFile(
      spec.command,
      [...spec.prefix, '--version'],
      { env: enhancedEnv(spec.env), timeout: 20000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) resolve({ found: true, ok: false, path: location, error: (stderr || err.message).trim() });
        else resolve({ found: true, ok: true, path: location, version: String(stdout).trim() });
      }
    );
  });
}

// ===== Ejecución =====
function workspaceDir() {
  const dir = path.join(app.getPath('userData'), 'claude-workspace');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (IS_WIN && child.pid) {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    child.kill('SIGTERM');
  }
}

// Modo de aprobación de DualMind -> permisos de Claude Code.
const PERMISSION_ARGS = {
  ask: {
    mode: 'default',
    ask: ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell'],
  },
  acceptEdits: { mode: 'acceptEdits', ask: ['Bash', 'PowerShell'] },
  auto: { mode: 'bypassPermissions', ask: [] },
};

// Tipo de acción para decidir si hay que preguntar (ver ipcHandlers).
function approvalKind(toolName) {
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(toolName)) return 'edit';
  if (['Bash', 'PowerShell', 'BashOutput', 'KillShell', 'KillBash'].includes(toolName)) return 'command';
  return 'other';
}

// Construye el texto del prompt según haya o no una sesión que reanudar.
function buildPrompt(messages, resumeFrom) {
  const turns = toTurns(messages);
  const current = turns[turns.length - 1];
  if (!current || current.role !== 'user') throw new AppError('No hay mensaje del usuario para enviar a Claude.');
  const previous = turns.slice(0, -1);
  const userText = current.text || 'Mira la(s) imagen(es) adjunta(s).';

  if (resumeFrom) {
    // Turnos que ocurrieron después del último turno de esta sesión (p. ej.
    // con DeepSeek): Claude no los vio, así que se los resumimos.
    const missed = toTurns(messages.slice(resumeFrom.afterIndex + 1, -1));
    if (missed.length === 0) return { text: userText, images: current.attachments || [] };
    return {
      text: `[Contexto de DualMind: mientras tanto la conversación continuó con otro asistente. Estos son los turnos que no viste:]\n\n${transcript(missed)}\n\n[Fin del contexto]\n\n${userText}`,
      images: current.attachments || [],
    };
  }
  if (previous.length === 0) return { text: userText, images: current.attachments || [] };
  return {
    text: `[Contexto de DualMind: esta conversación empezó antes de esta sesión. Historial previo:]\n\n${transcript(previous)}\n\n[Fin del historial. Mensaje actual del usuario:]\n\n${userText}`,
    images: current.attachments || [],
  };
}

function toolResultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? '[imagen]' : ''))
      .filter(Boolean)
      .join('\n');
  }
  return content == null ? '' : JSON.stringify(content);
}

function friendlyCliError(text) {
  const msg = String(text || '').trim();
  if (/not logged in|please run \/login|invalid api key|oauth|authentication/i.test(msg)) {
    return new AppError('Claude Code no tiene una sesión iniciada. Abre una terminal, ejecuta "claude" e inicia sesión; después vuelve a intentarlo.', 'CLI_AUTH', msg);
  }
  if (/usage limit|rate limit|limit reached|credit balance/i.test(msg)) {
    return new AppError(`Claude Code alcanzó un límite de uso: ${msg}`, 'RATE_LIMIT');
  }
  if (/No conversation found|session.*not found/i.test(msg)) {
    return new AppError('No se encontró la sesión anterior de Claude Code.', 'SESSION_NOT_FOUND', msg);
  }
  return new AppError(msg || 'Claude Code terminó con un error.', 'CLI_ERROR');
}

// ===== Vista previa de lo que Claude Code pide hacer =====
function applyReplace(text, oldString, newString, replaceAll) {
  if (typeof oldString !== 'string' || !oldString) return null;
  const norm = (s) => s.replace(/\r\n/g, '\n');
  const src = norm(text);
  const from = norm(oldString);
  if (!src.includes(from)) return null;
  return replaceAll ? src.split(from).join(norm(newString || '')) : src.replace(from, () => norm(newString || ''));
}

async function describeCliAction(toolName, input, cwd) {
  const filePath = input.file_path || input.notebook_path;
  const absolute = typeof filePath === 'string' && filePath ? path.resolve(cwd, filePath) : null;
  const rel = absolute ? path.relative(cwd, absolute) : null;
  const inside = rel !== null && !rel.startsWith('..') && !path.isAbsolute(rel);
  const relPath = absolute ? (inside ? rel.replace(/\\/g, '/') : absolute) : null;
  const outside = !!absolute && !inside;
  const { readCurrentForPreview } = require('../fileTools');

  switch (toolName) {
    case 'Write': {
      const before = absolute ? await readCurrentForPreview(absolute) : null;
      return {
        title: before === null ? 'Crear archivo' : 'Sobrescribir archivo',
        path: absolute,
        relPath,
        preview:
          before === null
            ? { type: 'content', text: String(input.content ?? '') }
            : { type: 'diff', before, after: String(input.content ?? '') },
        danger: outside,
      };
    }
    case 'Edit':
    case 'MultiEdit': {
      const before = absolute ? await readCurrentForPreview(absolute) : null;
      const edits = toolName === 'Edit' ? [input] : Array.isArray(input.edits) ? input.edits : [];
      let after = before;
      for (const e of edits) {
        if (after === null) break;
        after = applyReplace(after, e.old_string, e.new_string, e.replace_all);
      }
      const preview =
        before !== null && after !== null
          ? { type: 'diff', before: before.replace(/\r\n/g, '\n'), after }
          : {
              type: 'diff',
              before: edits.map((e) => e.old_string || '').join('\n…\n'),
              after: edits.map((e) => e.new_string || '').join('\n…\n'),
            };
      return { title: 'Editar archivo', path: absolute, relPath, preview, danger: outside };
    }
    case 'NotebookEdit':
      return { title: 'Editar notebook', path: absolute, relPath, preview: { type: 'json', data: input }, danger: outside };
    case 'Bash':
    case 'PowerShell': {
      const command = String(input.command || '');
      return {
        title: toolName === 'Bash' ? 'Ejecutar comando' : 'Ejecutar en PowerShell',
        preview: { type: 'command', command, description: input.description || '', shell: toolName },
        danger: /\b(rm\s+-[a-z]*r|del\s+\/[sq]|Remove-Item|rmdir|rd\s+\/s|format\s+[a-z]:|git\s+push|git\s+reset\s+--hard|git\s+clean|npm\s+publish|shutdown)\b/i.test(command),
      };
    }
    default:
      return { preview: { type: 'json', data: input } };
  }
}

/**
 * Ejecuta un turno con Claude Code.
 * opts: { messages, projectFolder, resume: { sessionId, afterIndex } | null,
 *         model, approvalMode ('ask'|'acceptEdits'|'auto'), customPath, onEvent,
 *         signal, requestApproval, persistSession }
 * resume.sessionCost: coste acumulado de la sesión antes de este turno (el CLI
 * informa el total de la sesión, no el del turno).
 */
function runClaudeCli(opts) {
  const { messages, projectFolder, resume, model, approvalMode = 'ask', customPath, onEvent, signal, requestApproval, persistSession = true } = opts;
  const spec = resolveClaude(customPath);
  const prompt = buildPrompt(messages, resume);
  const cwd = projectFolder || workspaceDir();
  const permKey = PERMISSION_ARGS[approvalMode] ? approvalMode : 'ask';
  const perm = PERMISSION_ARGS[permKey];

  const args = [
    ...spec.prefix,
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Las peticiones de permiso se resuelven desde DualMind (diálogo).
    '--permission-prompt-tool', 'stdio',
    '--permission-mode', perm.mode,
    '--append-system-prompt', CLI_APPEND_PROMPT,
  ];
  if (perm.ask.length) args.push('--settings', JSON.stringify({ permissions: { ask: perm.ask } }));
  if (permKey === 'auto') args.push('--dangerously-skip-permissions');
  if (model) args.push('--model', model);
  if (resume?.sessionId) args.push('--resume', resume.sessionId);
  if (!persistSession) args.push('--no-session-persistence');

  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());

    let child;
    try {
      child = spawn(spec.command, args, { cwd, env: enhancedEnv(spec.env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(new AppError(`No se pudo iniciar Claude Code: ${err.message}`, 'CLAUDE_NOT_FOUND'));
    }

    let stdoutBuf = '';
    let stderr = '';
    let settled = false;
    let gotResult = false;
    let resultError = null;
    let sessionId = resume?.sessionId || null;
    let lastStartUsage = null;
    let modelId = null;
    let billing = null; // 'subscription' | 'api'
    let sawPartial = false;
    let inactivity = null;
    let killTimer = null;
    const openTools = new Map(); // toolUseId -> nombre
    const pendingApprovals = new Set();

    const write = (obj) => {
      if (child.stdin.writable) child.stdin.write(JSON.stringify(obj) + '\n');
    };
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(inactivity);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(value);
    };
    const armInactivity = () => {
      clearTimeout(inactivity);
      inactivity = setTimeout(() => {
        if (pendingApprovals.size > 0) return armInactivity(); // esperando al usuario
        resultError = new AppError('Claude Code dejó de responder (sin actividad durante 10 minutos).', 'TIMEOUT');
        killTree(child);
      }, INACTIVITY_MS);
    };

    function onAbort() {
      // Interrupción ordenada y, si no basta, se mata el árbol de procesos.
      write({ type: 'control_request', request_id: `int_${Date.now()}`, request: { subtype: 'interrupt' } });
      killTimer = setTimeout(() => killTree(child), 2500);
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    async function handlePermission(event) {
      const req = event.request || {};
      pendingApprovals.add(event.request_id);
      let approved = false;
      try {
        const extra = await describeCliAction(req.tool_name, req.input || {}, cwd);
        approved = await requestApproval({
          source: 'claude-cli',
          kind: approvalKind(req.tool_name),
          toolName: req.tool_name,
          title: extra.title || req.display_name || req.tool_name,
          description: req.description,
          input: req.input,
          toolUseId: req.tool_use_id,
          path: extra.path,
          relPath: extra.relPath,
          preview: extra.preview,
          danger: extra.danger,
        });
      } catch {
        approved = false;
      }
      pendingApprovals.delete(event.request_id);
      write({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: event.request_id,
          response: approved
            ? { behavior: 'allow', updatedInput: req.input || {} }
            : { behavior: 'deny', message: 'El usuario rechazó esta acción desde DualMind. No la repitas salvo que te lo pida.' },
        },
      });
    }

    function handleEvent(ev) {
      // Ignoramos lo que generan los subagentes (se ve como una herramienta Task).
      if (ev.parent_tool_use_id) return;
      switch (ev.type) {
        case 'system':
          if (ev.subtype === 'init') {
            if (ev.session_id) {
              sessionId = ev.session_id;
              onEvent({ type: 'session', sessionId, cwd });
            }
            modelId = ev.model || modelId;
            // apiKeySource "none" = sesión iniciada con la suscripción (Pro/Max).
            if (ev.apiKeySource) billing = ev.apiKeySource === 'none' ? 'subscription' : 'api';
            onEvent({ type: 'meta', provider: 'claude', route: 'cli', modelId, billing });
          }
          break;
        case 'stream_event': {
          sawPartial = true;
          const se = ev.event || {};
          if (se.type === 'message_start') {
            lastStartUsage = se.message?.usage || lastStartUsage;
            if (se.message?.model && se.message.model !== modelId) {
              modelId = se.message.model;
              onEvent({ type: 'meta', provider: 'claude', route: 'cli', modelId, billing });
            }
          } else if (se.type === 'content_block_start') {
            const b = se.content_block || {};
            if (b.type === 'text') onEvent({ type: 'block_start', kind: 'text' });
            else if (b.type === 'thinking' || b.type === 'redacted_thinking') onEvent({ type: 'block_start', kind: 'thinking' });
            else if (b.type === 'tool_use') {
              openTools.set(b.id, b.name);
              onEvent({ type: 'tool_start', toolUseId: b.id, toolName: b.name });
            }
          } else if (se.type === 'content_block_delta') {
            const d = se.delta || {};
            if (d.type === 'text_delta') onEvent({ type: 'block_delta', kind: 'text', text: d.text });
            else if (d.type === 'thinking_delta') onEvent({ type: 'block_delta', kind: 'thinking', text: d.thinking });
          }
          break;
        }
        case 'assistant': {
          for (const b of ev.message?.content || []) {
            if (b.type === 'tool_use') {
              if (!openTools.has(b.id)) {
                openTools.set(b.id, b.name);
                onEvent({ type: 'tool_start', toolUseId: b.id, toolName: b.name });
              }
              onEvent({ type: 'tool_input', toolUseId: b.id, input: b.input || {} });
            } else if (!sawPartial && b.type === 'text' && b.text) {
              // CLI sin mensajes parciales: el texto llega completo.
              onEvent({ type: 'block_delta', kind: 'text', text: b.text });
            }
          }
          break;
        }
        case 'user': {
          const content = ev.message?.content;
          if (!Array.isArray(content)) break;
          for (const c of content) {
            if (c.type !== 'tool_result') continue;
            const text = toolResultText(c.content);
            const rejected = /rechazó esta acción desde DualMind|haven't granted|permission.*denied/i.test(text);
            onEvent({
              type: 'tool_result',
              toolUseId: c.tool_use_id,
              content: text,
              isError: !!c.is_error && !rejected,
              meta: rejected ? { rejected: true } : undefined,
            });
          }
          break;
        }
        case 'control_request':
          if (ev.request?.subtype === 'can_use_tool') handlePermission(ev);
          else write({ type: 'control_response', response: { subtype: 'error', request_id: ev.request_id, error: 'No soportado por DualMind' } });
          break;
        case 'result': {
          gotResult = true;
          // ev.usage es el uso de este turno (todas las llamadas al modelo);
          // total_cost_usd es el acumulado de la sesión: el coste del turno es
          // la diferencia con el acumulado anterior.
          const u = ev.usage || {};
          const su = lastStartUsage || {};
          const context = (su.input_tokens || 0) + (su.cache_read_input_tokens || 0) + (su.cache_creation_input_tokens || 0);
          const mu = ev.modelUsage && modelId ? ev.modelUsage[modelId] || Object.values(ev.modelUsage)[0] : null;
          const sessionCost = typeof ev.total_cost_usd === 'number' ? ev.total_cost_usd : undefined;
          let turnCost;
          if (sessionCost !== undefined) {
            if (!resume?.sessionId) turnCost = sessionCost;
            else if (typeof resume.sessionCost === 'number' && sessionCost >= resume.sessionCost) turnCost = sessionCost - resume.sessionCost;
          }
          onEvent({
            type: 'usage',
            inputTokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
            outputTokens: u.output_tokens || 0,
            cacheRead: u.cache_read_input_tokens || 0,
            cacheCreation: u.cache_creation_input_tokens || 0,
            contextTokens: context + (su.output_tokens || 0),
            contextWindow: mu?.contextWindow || 1000000,
            costUsd: turnCost,
            sessionCostUsd: sessionCost,
            rounds: typeof ev.num_turns === 'number' ? ev.num_turns : undefined,
            billing,
            modelId,
          });
          if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) {
            const detail = ev.result || (Array.isArray(ev.errors) ? ev.errors.join('\n') : '') || ev.subtype;
            if (ev.subtype === 'error_max_turns') {
              onEvent({ type: 'notice', level: 'warning', text: 'Claude Code alcanzó el máximo de pasos para esta respuesta.' });
            } else if (!signal?.aborted) {
              resultError = friendlyCliError(detail);
            }
          }
          // Cerramos stdin: el CLI termina tras el resultado.
          child.stdin.end();
          break;
        }
        default:
          break;
      }
    }

    child.stdout.setEncoding('utf8'); // no parte los acentos entre paquetes
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      armInactivity();
      stdoutBuf += chunk.toString('utf-8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop();
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let ev;
        try {
          ev = JSON.parse(trimmed);
        } catch {
          continue;
        }
        try {
          handleEvent(ev);
        } catch (err) {
          console.error('[claude-cli] error procesando evento:', err);
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf-8')).slice(-8000);
    });
    child.stdin.on('error', () => {}); // EPIPE si el proceso ya terminó

    child.on('error', (err) => {
      finish(
        err.code === 'ENOENT'
          ? new AppError('No se encontró el ejecutable de Claude Code.', 'CLAUDE_NOT_FOUND')
          : new AppError(`No se pudo ejecutar Claude Code: ${err.message}`, 'CLI_ERROR')
      );
    });

    child.on('close', (code) => {
      if (stdoutBuf.trim()) {
        try {
          handleEvent(JSON.parse(stdoutBuf.trim()));
        } catch {
          // línea incompleta
        }
      }
      if (signal?.aborted) return finish(abortError());
      if (resultError) return finish(resultError);
      if (!gotResult) {
        return finish(friendlyCliError(stderr.trim() || `Claude Code terminó inesperadamente (código ${code}).`));
      }
      finish(null, { sessionId, cwd, modelId });
    });

    armInactivity();
    // Mensaje del usuario (con imágenes como bloques nativos).
    const content = [];
    for (const a of prompt.images) {
      const img = parseDataUrl(a.dataUrl);
      if (img && isSupportedImage(img.mediaType)) {
        content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
      }
    }
    content.push({ type: 'text', text: prompt.text });
    write({ type: 'control_request', request_id: `init_${Date.now()}`, request: { subtype: 'initialize' } });
    write({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content } });
  });
}

module.exports = { runClaudeCli, getStatus, resetCache, workspaceDir };
