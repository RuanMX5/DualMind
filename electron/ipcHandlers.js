// Handlers IPC: la única puerta entre la UI (renderer) y el sistema.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { ipcMain, dialog, shell, BrowserWindow, app } = require('electron');
const store = require('./store');
const conversations = require('./conversations');
const { sendToDeepSeek, testDeepSeek } = require('./providers/deepseek');
const { sendToClaudeAPI, testAnthropic } = require('./providers/anthropic');
const claudeCli = require('./providers/claudeCli');
const { AppError, isAbort } = require('./providers/errors');
const { CONTINUE_NOTE } = require('./providers/turns');
const transcripts = require('./transcripts');
const computer = require('./computer');
const shellRunner = require('./shell');

// requestId -> { controller, provider, conversationId, allowAll, window }
const activeRequests = new Map();
// approvalId -> { resolve, requestId, webContents, kind }
const pendingApprovals = new Map();

const EXEC_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.com', '.ps1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.msi', '.msp', '.scr', '.lnk', '.hta', '.cpl', '.reg', '.jar', '.psm1']);

function resolveClaudeRoute(settings) {
  if (settings.claudeMode === 'api') return 'api';
  if (settings.claudeMode === 'cli') return 'cli';
  return settings.anthropicApiKey ? 'api' : 'cli';
}

function validFolder(folder) {
  if (!folder || typeof folder !== 'string') return null;
  try {
    return fs.statSync(folder).isDirectory() ? folder : null;
  } catch {
    return null;
  }
}

// ¿Hay que preguntar al usuario? Modos:
// - ask: se pregunta antes de cualquier cambio (archivos, comandos, PC).
// - acceptEdits: crear/editar/mover/copiar archivos sin preguntar; el resto se pregunta.
// - auto: nunca se pregunta.
// "Permitir siempre en este chat" (allowAll) equivale a auto en esa conversación.
function needsApproval(kind, mode, allowAll) {
  if (allowAll || mode === 'auto') return false;
  if (mode === 'acceptEdits') return kind !== 'edit';
  return true;
}

function makeApprover(webContents, requestId) {
  return (details) =>
    new Promise((resolve) => {
      const entry = activeRequests.get(requestId);
      if (!entry || entry.controller.signal.aborted || webContents.isDestroyed()) return resolve(false);
      const kind = details.kind || 'other';
      if (!needsApproval(kind, store.get('approvalMode'), entry.allowAll)) return resolve(true);
      const id = `ap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      pendingApprovals.set(id, { resolve, requestId, webContents, kind });
      // Si DualMind estaba minimizado (control del PC) se muestra para preguntar.
      computer.revealForApproval(requestId);
      const win = BrowserWindow.fromWebContents(webContents);
      if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
      webContents.send('approval:request', { id, requestId, provider: entry.provider, conversationId: entry.conversationId, ...details, kind });
    });
}

// Resuelve como aprobadas las peticiones pendientes que ya no necesitan
// confirmación (cambio de modo o "permitir siempre en este chat").
function releaseApprovals() {
  const mode = store.get('approvalMode');
  for (const [id, pending] of pendingApprovals) {
    const req = activeRequests.get(pending.requestId);
    if (!req || needsApproval(pending.kind, mode, req.allowAll)) continue;
    pendingApprovals.delete(id);
    pending.resolve(true);
    if (!pending.webContents.isDestroyed()) pending.webContents.send('approval:cancel', { id });
  }
}

function setAllowAll(conversationId, value) {
  if (!conversationId) return;
  for (const req of activeRequests.values()) {
    if (req.conversationId === conversationId) req.allowAll = !!value;
  }
  if (value) releaseApprovals();
}

function cancelApprovals(requestId) {
  for (const [id, entry] of pendingApprovals) {
    if (entry.requestId !== requestId) continue;
    pendingApprovals.delete(id);
    entry.resolve(false);
    if (!entry.webContents.isDestroyed()) entry.webContents.send('approval:cancel', { id });
  }
}

// Ejecuta un turno con el proveedor elegido. Emite eventos vía onEvent.
// extra: { transcript, onTranscript, requestId, window, abortRequest, allowAll }
async function runTurn({ provider, messages, projectFolder, resume, onEvent, signal, requestApproval, tools = true, persistSession = true, ...extra }) {
  const settings = store.getAll();
  if (provider === 'deepseek') {
    return sendToDeepSeek({
      apiKey: settings.deepseekApiKey,
      model: settings.deepseekModel,
      thinking: settings.deepseekThinking,
      messages,
      projectFolder,
      onEvent,
      signal,
      requestApproval,
      tools,
      settings,
      ...extra,
    });
  }
  if (provider !== 'claude') throw new AppError(`Proveedor desconocido: ${provider}`);

  if (resolveClaudeRoute(settings) === 'api') {
    return sendToClaudeAPI({
      apiKey: settings.anthropicApiKey,
      model: settings.claudeApiModel,
      effort: settings.claudeEffort,
      messages,
      projectFolder,
      onEvent,
      signal,
      requestApproval,
      tools,
      settings,
      deepseekKey: settings.deepseekApiKey,
      ...extra,
    });
  }

  const cliOpts = {
    // Continuar: la sesión de Claude Code ya tiene lo hecho; solo se le pide seguir.
    messages: extra.continueTurn ? [...messages, { role: 'user', content: CONTINUE_NOTE }] : messages,
    projectFolder,
    resume,
    model: settings.claudeCliModel,
    // "Permitir siempre en este chat" se traduce en no preguntar.
    approvalMode: extra.allowAll ? 'auto' : settings.approvalMode,
    customPath: settings.claudeCliPath,
    onEvent,
    signal,
    requestApproval,
    persistSession,
  };
  try {
    return await claudeCli.runClaudeCli(cliOpts);
  } catch (err) {
    // La sesión a reanudar ya no existe: se repite con el historial completo.
    if (err.code === 'SESSION_NOT_FOUND' && resume) {
      onEvent({ type: 'notice', level: 'info', text: 'La sesión anterior de Claude Code no estaba disponible; se envió el historial completo.' });
      return claudeCli.runClaudeCli({ ...cliOpts, resume: null });
    }
    throw err;
  }
}

function toMarkdown(conv) {
  const label = { deepseek: 'DeepSeek', claude: 'Claude' };
  const lines = [`# ${conv.title || 'Conversación'}`, ''];
  if (conv.projectFolder) lines.push(`> Carpeta: \`${conv.projectFolder}\``, '');
  for (const m of conv.messages || []) {
    if (m.role === 'user') {
      lines.push('## Usuario', '', m.content || '', '');
      if (m.attachments?.length) lines.push(`_(${m.attachments.length} imagen(es) adjunta(s))_`, '');
    } else {
      lines.push(`## ${label[m.model] || 'Asistente'}${m.modelId ? ` · ${m.modelId}` : ''}`, '');
      for (const b of m.blocks || []) {
        if (b.type === 'text' && b.text) lines.push(b.text, '');
        else if (b.type === 'tool_use') {
          const target = b.input?.path || b.input?.file_path || b.input?.source || b.input?.command || b.input?.pattern || b.input?.query || b.input?.url || b.input?.action || '';
          lines.push(`> 🔧 \`${b.toolName}\` ${target ? `\`${target}\`` : ''}`, '');
        }
      }
      if (!m.blocks?.length && m.content) lines.push(m.content, '');
    }
  }
  return lines.join('\n');
}

function registerIpcHandlers() {
  // ===== Configuración =====
  ipcMain.handle('settings:getAll', () => store.getAll());
  ipcMain.handle('settings:set', (_e, key, value) => {
    const all = store.setSetting(key, value);
    if (key === 'claudeCliPath') claudeCli.resetCache();
    return all;
  });
  // Al cambiar el modo de aprobación se liberan las peticiones que ya no lo necesitan.
  store.onChange((key) => {
    if (key === 'approvalMode') releaseApprovals();
  });

  // ===== Estado de proveedores =====
  ipcMain.handle('providers:status', async () => {
    const s = store.getAll();
    const cli = await claudeCli.getStatus(s.claudeCliPath);
    return {
      deepseek: { configured: !!s.deepseekApiKey, model: s.deepseekModel },
      claude: {
        route: resolveClaudeRoute(s),
        apiConfigured: !!s.anthropicApiKey,
        cli,
      },
    };
  });
  ipcMain.handle('providers:test', async (_e, provider, key) => {
    try {
      if (provider === 'deepseek') return await testDeepSeek(key ?? store.get('deepseekApiKey'));
      if (provider === 'anthropic') return await testAnthropic(key ?? store.get('anthropicApiKey'));
      if (provider === 'cli') {
        claudeCli.resetCache();
        const status = await claudeCli.getStatus(key ?? store.get('claudeCliPath'));
        if (!status.ok) return { ok: false, error: status.error || 'No se pudo ejecutar Claude Code.' };
        return { ok: true, ...status };
      }
      return { ok: false, error: 'Proveedor desconocido' };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  // ===== Carpeta de proyecto =====
  ipcMain.handle('folder:pick', async (event, current) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Selecciona la carpeta del proyecto',
      defaultPath: validFolder(current) || validFolder(store.get('lastProjectFolder')) || app.getPath('documents'),
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const folder = result.filePaths[0];
    store.setSetting('lastProjectFolder', folder);
    return folder;
  });
  ipcMain.handle('folder:exists', (_e, folder) => !!validFolder(folder));

  // ===== Chat =====
  // payload: { requestId, provider, messages, projectFolder, resume,
  //            conversationId, assistantId, allowAll, continueTurn }
  ipcMain.handle('chat:send', async (event, payload) => {
    const webContents = event.sender;
    const { requestId, provider, messages } = payload || {};
    if (!requestId || !Array.isArray(messages)) throw new Error('Petición inválida');
    const conversationId = typeof payload.conversationId === 'string' ? payload.conversationId : null;
    const assistantId = typeof payload.assistantId === 'string' ? payload.assistantId : null;
    const win = BrowserWindow.fromWebContents(webContents);

    const controller = new AbortController();
    activeRequests.set(requestId, { controller, provider, conversationId, allowAll: !!payload.allowAll, window: win });
    const abortRequest = () => {
      cancelApprovals(requestId);
      controller.abort();
    };
    const onEvent = (data) => {
      if (!webContents.isDestroyed()) webContents.send('chat:event', { requestId, ...data });
    };
    const projectFolder = validFolder(payload.projectFolder);
    if (payload.projectFolder && !projectFolder) {
      onEvent({ type: 'notice', level: 'warning', text: `La carpeta del proyecto ya no existe: ${payload.projectFolder}` });
    }

    // Las sesiones de Claude Code se guardan por carpeta: solo se reanuda si
    // la carpeta de trabajo es la misma en la que se creó la sesión.
    let resume = payload.resume && payload.resume.sessionId ? payload.resume : null;
    if (resume) {
      const cwd = path.resolve(projectFolder || claudeCli.workspaceDir()).toLowerCase();
      if (!resume.cwd || path.resolve(resume.cwd).toLowerCase() !== cwd) resume = null;
    }

    // Transcripción exacta de los turnos anteriores (memoria de herramientas).
    let transcript = null;
    if (conversationId) {
      try {
        transcript = await transcripts.load(conversationId);
      } catch (err) {
        console.error('[transcripts] load:', err);
      }
    }
    const keepIds = messages.filter((m) => m && m.role === 'assistant' && m.id).map((m) => m.id);
    const onTranscript = conversationId && assistantId ? (entry, checkpoint) => transcripts.saveTurn(conversationId, assistantId, entry, keepIds, checkpoint) : null;

    runTurn({
      provider,
      messages,
      projectFolder,
      resume,
      onEvent,
      signal: controller.signal,
      requestApproval: makeApprover(webContents, requestId),
      transcript,
      onTranscript,
      requestId,
      window: win,
      abortRequest,
      allowAll: !!payload.allowAll,
      continueTurn: !!payload.continueTurn,
    })
      .catch((err) => {
        if (isAbort(err, controller.signal)) onEvent({ type: 'stopped' });
        else {
          console.error('[chat] error:', err);
          onEvent({ type: 'error', message: err.message || String(err), code: err.code || 'ERROR' });
        }
      })
      .finally(() => {
        cancelApprovals(requestId);
        computer.end(requestId);
        activeRequests.delete(requestId);
        onEvent({ type: 'done' });
      });

    return { ok: true };
  });

  ipcMain.handle('chat:setAllowAll', (_e, conversationId, value) => {
    setAllowAll(conversationId, value);
    return true;
  });

  ipcMain.handle('chat:stop', (_e, requestId) => {
    const entry = activeRequests.get(requestId);
    if (entry) {
      cancelApprovals(requestId);
      entry.controller.abort();
    }
    return true;
  });

  // Resumen de la conversación (para "Compactar"): sin herramientas ni UI.
  ipcMain.handle('chat:summarize', async (_e, payload) => {
    let text = '';
    const controller = new AbortController();
    try {
      await runTurn({
        provider: payload.provider,
        messages: payload.messages,
        projectFolder: null,
        resume: null,
        tools: false,
        persistSession: false,
        signal: controller.signal,
        requestApproval: async () => false,
        onEvent: (ev) => {
          if (ev.type === 'block_delta' && ev.kind === 'text') text += ev.text;
        },
      });
      return { text: text.trim() };
    } catch (err) {
      return { error: err.message || String(err), text: text.trim() };
    }
  });

  // ===== Aprobaciones =====
  ipcMain.handle('approval:resolve', (_e, id, decision) => {
    const entry = pendingApprovals.get(id);
    if (!entry) return false;
    pendingApprovals.delete(id);
    const approved = !!decision?.approved;
    entry.resolve(approved);
    // "Permitir siempre en este chat": el resto de acciones de esta
    // conversación (también las que ya esperaban) se aprueban solas.
    if (approved && decision?.always) {
      const req = activeRequests.get(entry.requestId);
      if (req?.conversationId) setAllowAll(req.conversationId, true);
      else if (req) {
        req.allowAll = true;
        releaseApprovals();
      }
    }
    return true;
  });

  // ===== Archivos =====
  ipcMain.handle('shell:openPath', async (_e, filePath) => {
    if (!filePath || typeof filePath !== 'string' || !fs.existsSync(filePath)) return 'El archivo no existe.';
    // Nunca ejecutamos archivos ejecutables/scripts: se muestran en el Explorador.
    if (EXEC_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
      shell.showItemInFolder(filePath);
      return '';
    }
    return shell.openPath(filePath);
  });
  ipcMain.handle('shell:showInFolder', (_e, filePath) => {
    if (!filePath || typeof filePath !== 'string') return false;
    if (fs.existsSync(filePath)) shell.showItemInFolder(filePath);
    else if (fs.existsSync(path.dirname(filePath))) shell.openPath(path.dirname(filePath));
    return true;
  });
  ipcMain.handle('shell:openExternal', (_e, url) => {
    if (typeof url === 'string' && /^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
    return true;
  });

  // ===== Conversaciones =====
  ipcMain.handle('conversations:list', () => conversations.list());
  ipcMain.handle('conversations:get', (_e, id) => conversations.get(id));
  ipcMain.handle('conversations:save', (_e, conv) => conversations.save(conv));
  ipcMain.handle('conversations:delete', async (_e, id) => {
    const res = await conversations.remove(id);
    try {
      await transcripts.remove(id);
    } catch (err) {
      console.error('[transcripts] remove:', err);
    }
    return res;
  });
  ipcMain.handle('conversations:export', async (event, id) => {
    const conv = await conversations.get(id);
    if (!conv) return { ok: false, error: 'No existe la conversación.' };
    const safeName = (conv.title || 'conversacion').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').slice(0, 80).trim() || 'conversacion';
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showSaveDialog(win, {
      title: 'Exportar conversación',
      defaultPath: path.join(app.getPath('documents'), `${safeName}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    await fsp.writeFile(result.filePath, toMarkdown(conv), 'utf-8');
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    userData: app.getPath('userData'),
  }));
}

// Al cerrar la ventana se cancelan las peticiones en curso (y sus procesos).
function abortAll() {
  for (const [requestId, entry] of activeRequests) {
    cancelApprovals(requestId);
    entry.controller.abort();
    computer.end(requestId);
  }
}

// Al salir: además se detienen los procesos en segundo plano y el control del PC.
function shutdownAll() {
  abortAll();
  try {
    shellRunner.killAll();
  } catch (err) {
    console.error('[shell] killAll:', err);
  }
  try {
    computer.shutdown();
  } catch (err) {
    console.error('[computer] shutdown:', err);
  }
}

module.exports = { registerIpcHandlers, abortAll, shutdownAll };
