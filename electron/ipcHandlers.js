// Registro centralizado de handlers IPC.
const { ipcMain, dialog, shell } = require('electron');
const store = require('./store');
const chatService = require('./chatService');
const fileTools = require('./fileTools');

// Mapa de promesas de confirmación pendientes: id -> resolve(approved:boolean)
const pendingConfirmations = new Map();
// Mapa de AbortControllers activos: requestId -> AbortController
const activeRequests = new Map();

function registerIpcHandlers(getWindow) {
  // ===== Configuración =====
  ipcMain.handle('settings:getAll', () => store.getAll());
  ipcMain.handle('settings:set', (_e, key, value) => {
    store.set(key, value);
    return true;
  });

  // ===== Carpeta de proyecto =====
  ipcMain.handle('folder:pick', async () => {
    const win = getWindow();
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: 'Selecciona la carpeta del proyecto',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const folder = result.filePaths[0];
    store.set('lastProjectFolder', folder);
    return folder;
  });

  // ===== Chat =====
  // payload: { model: 'deepseek'|'claude', messages, projectFolder }
  ipcMain.handle('chat:send', async (_e, payload) => {
    const win = getWindow();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const abortController = new AbortController();
    activeRequests.set(requestId, abortController);

    // Emite eventos de streaming al renderer.
    const onEvent = (data) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('chat:event', { requestId, ...data });
      }
    };

    // Pide confirmación al usuario antes de modify/delete. Devuelve booleano.
    const confirmDestructive = (toolName, args) => {
      return new Promise((resolve) => {
        const id = `cf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        pendingConfirmations.set(id, resolve);
        if (win && !win.isDestroyed()) {
          win.webContents.send('confirm:request', { id, toolName, args });
        } else {
          resolve(false);
        }
      });
    };

    // Lanzamos la llamada en background y devolvemos requestId inmediatamente.
    (async () => {
      try {
        if (payload.model === 'deepseek') {
          await chatService.sendToDeepSeek({
            messages: payload.messages,
            projectFolder: payload.projectFolder,
            apiKey: store.get('deepseekApiKey'),
            hasFolder: !!payload.projectFolder,
            confirmDestructive,
            onEvent,
            signal: abortController.signal,
          });
        } else if (payload.model === 'claude') {
          // Decidimos qué motor usar según la configuración:
          //   'cli'  → siempre Claude Code (Max)
          //   'api'  → siempre Anthropic API (key)
          //   'auto' (default) → API si hay key, CLI si no
          const claudeMode = store.get('claudeMode') || 'auto';
          const anthropicApiKey = store.get('anthropicApiKey') || '';
          let route = 'cli';
          if (claudeMode === 'api') route = 'api';
          else if (claudeMode === 'cli') route = 'cli';
          else route = anthropicApiKey ? 'api' : 'cli';

          if (route === 'api') {
            await chatService.sendToClaudeAPI({
              messages: payload.messages,
              projectFolder: payload.projectFolder,
              apiKey: anthropicApiKey,
              model: store.get('claudeApiModel') || '',
              hasFolder: !!payload.projectFolder,
              confirmDestructive,
              onEvent,
              signal: abortController.signal,
            });
          } else {
            await chatService.sendToClaude({
              messages: payload.messages,
              projectFolder: payload.projectFolder,
              resumeSessionId: payload.claudeSessionId || null,
              onEvent,
              signal: abortController.signal,
            });
          }
        } else {
          onEvent({ type: 'error', message: `Modelo desconocido: ${payload.model}` });
        }
      } catch (err) {
        if (err.name !== 'AbortError' && err.name !== 'CanceledError') {
          onEvent({ type: 'error', message: err.message || String(err) });
        }
      } finally {
        activeRequests.delete(requestId);
        onEvent({ type: 'done' });
      }
    })();

    return { requestId };
  });

  // ===== Parar streaming =====
  ipcMain.handle('chat:stop', (_e, requestId) => {
    const controller = activeRequests.get(requestId);
    if (controller) {
      controller.abort();
      activeRequests.delete(requestId);
    }
    return true;
  });

  // ===== Compactación de conversación =====
  // Pide al modelo elegido un resumen del chat actual y devuelve el texto
  // completo (no streaming a la UI). Reusa el mismo enrutamiento que chat:send
  // pero captura los tokens en un buffer en lugar de propagarlos al renderer.
  ipcMain.handle('chat:summarize', async (_e, payload) => {
    let collected = '';
    const onEvent = (data) => {
      if (data.type === 'delta') collected += data.text;
      else if (data.type === 'final') collected += data.text || '';
    };
    // No se piden confirmaciones durante una compactación: si el modelo
    // intentara usar tools destructivas, las rechazamos automáticamente.
    const confirmDestructive = () => Promise.resolve(false);

    try {
      if (payload.model === 'deepseek') {
        await chatService.sendToDeepSeek({
          messages: payload.messages,
          projectFolder: null, // sin tools durante el resumen
          apiKey: store.get('deepseekApiKey'),
          hasFolder: false,
          confirmDestructive,
          onEvent,
        });
      } else if (payload.model === 'claude') {
        const claudeMode = store.get('claudeMode') || 'auto';
        const anthropicApiKey = store.get('anthropicApiKey') || '';
        const route =
          claudeMode === 'api'
            ? 'api'
            : claudeMode === 'cli'
            ? 'cli'
            : anthropicApiKey
            ? 'api'
            : 'cli';
        if (route === 'api') {
          await chatService.sendToClaudeAPI({
            messages: payload.messages,
            projectFolder: null,
            apiKey: anthropicApiKey,
            model: store.get('claudeApiModel') || '',
            hasFolder: false,
            confirmDestructive,
            onEvent,
          });
        } else {
          await chatService.sendToClaude({
            messages: payload.messages,
            projectFolder: null,
            resumeSessionId: null, // arrancamos fresco para resumir
            onEvent,
          });
        }
      }
    } catch (err) {
      return { error: err.message || String(err), text: collected };
    }
    return { text: collected };
  });

  // ===== Confirmaciones =====
  ipcMain.handle('confirm:resolve', (_e, id, approved) => {
    const resolver = pendingConfirmations.get(id);
    if (resolver) {
      pendingConfirmations.delete(id);
      resolver(Boolean(approved));
    }
    return true;
  });

  // ===== Archivos generados / modificados =====
  // Abre el archivo con la app por defecto del SO (Word para .docx, etc.).
  // Devuelve string vacío en éxito o el mensaje de error de Electron.
  ipcMain.handle('shell:openPath', async (_e, filePath) => {
    if (!filePath || typeof filePath !== 'string') return 'ruta inválida';
    return shell.openPath(filePath);
  });
  // Abre el Explorador con el archivo resaltado (no abre el archivo en sí).
  ipcMain.handle('shell:showInFolder', (_e, filePath) => {
    if (!filePath || typeof filePath !== 'string') return false;
    shell.showItemInFolder(filePath);
    return true;
  });

  // ===== Conversaciones (historial tipo ChatGPT) =====
  ipcMain.handle('conversations:list', () => store.listConversations());
  ipcMain.handle('conversations:get', (_e, id) => store.getConversation(id));
  ipcMain.handle('conversations:save', (_e, conv) => store.saveConversation(conv));
  ipcMain.handle('conversations:delete', (_e, id) => store.deleteConversation(id));
}

module.exports = { registerIpcHandlers };
