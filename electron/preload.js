// Preload script: expone APIs específicas y mínimas al renderer.
// El renderer NUNCA accede a Node directamente — todo pasa por estos canales IPC.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // ----- Configuración -----
  getSettings: () => ipcRenderer.invoke('settings:getAll'),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),

  // ----- Carpeta de proyecto -----
  pickFolder: () => ipcRenderer.invoke('folder:pick'),

  // ----- Chat -----
  // Inicia un envío al modelo elegido. Devuelve un requestId que se usa
  // para escuchar los eventos de stream y para cancelación futura.
  sendMessage: (payload) => ipcRenderer.invoke('chat:send', payload),

  // Cancela un streaming en curso dado su requestId.
  stopMessage: (requestId) => ipcRenderer.invoke('chat:stop', requestId),

  // Pide al modelo un resumen del chat (sin streaming a la UI). Devuelve
  // { text } o { error, text } con lo que se haya alcanzado a juntar.
  summarize: (payload) => ipcRenderer.invoke('chat:summarize', payload),

  // Suscripción a eventos de streaming. La función devuelve un cleanup.
  onChatEvent: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('chat:event', handler);
    return () => ipcRenderer.removeListener('chat:event', handler);
  },

  // ----- Confirmaciones de tools destructivas -----
  // El main process pregunta al renderer si aprueba modify_file/delete_file.
  onConfirmRequest: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('confirm:request', handler);
    return () => ipcRenderer.removeListener('confirm:request', handler);
  },
  // Respuesta del usuario al modal de confirmación.
  resolveConfirm: (id, approved) => ipcRenderer.invoke('confirm:resolve', id, approved),

  // ----- Archivos generados/modificados por las tools -----
  // Abre el archivo con la app por defecto (Word, VSCode, visor de imágenes…).
  openPath: (filePath) => ipcRenderer.invoke('shell:openPath', filePath),
  // Abre el Explorador de Windows con el archivo seleccionado.
  showInFolder: (filePath) => ipcRenderer.invoke('shell:showInFolder', filePath),

  // ----- Conversaciones (historial) -----
  listConversations: () => ipcRenderer.invoke('conversations:list'),
  getConversation: (id) => ipcRenderer.invoke('conversations:get', id),
  saveConversation: (conv) => ipcRenderer.invoke('conversations:save', conv),
  deleteConversation: (id) => ipcRenderer.invoke('conversations:delete', id),
});
