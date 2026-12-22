// Puente seguro renderer <-> main. El renderer nunca accede a Node: solo a
// estas funciones concretas.
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const handler = (_event, data) => callback(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,

  // Configuración
  getSettings: () => ipcRenderer.invoke('settings:getAll'),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),

  // Proveedores
  getProviderStatus: () => ipcRenderer.invoke('providers:status'),
  testProvider: (provider, key) => ipcRenderer.invoke('providers:test', provider, key),

  // Carpeta de proyecto
  pickFolder: (current) => ipcRenderer.invoke('folder:pick', current),
  folderExists: (folder) => ipcRenderer.invoke('folder:exists', folder),

  // Chat
  sendMessage: (payload) => ipcRenderer.invoke('chat:send', payload),
  stopMessage: (requestId) => ipcRenderer.invoke('chat:stop', requestId),
  setAllowAll: (conversationId, value) => ipcRenderer.invoke('chat:setAllowAll', conversationId, value),
  summarize: (payload) => ipcRenderer.invoke('chat:summarize', payload),
  onChatEvent: (cb) => subscribe('chat:event', cb),

  // Aprobaciones de acciones (editar/borrar archivos, comandos…)
  onApprovalRequest: (cb) => subscribe('approval:request', cb),
  onApprovalCancel: (cb) => subscribe('approval:cancel', cb),
  resolveApproval: (id, decision) => ipcRenderer.invoke('approval:resolve', id, decision),

  // Shell
  openPath: (filePath) => ipcRenderer.invoke('shell:openPath', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:showInFolder', filePath),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  // Conversaciones
  listConversations: () => ipcRenderer.invoke('conversations:list'),
  getConversation: (id) => ipcRenderer.invoke('conversations:get', id),
  saveConversation: (conv) => ipcRenderer.invoke('conversations:save', conv),
  deleteConversation: (id) => ipcRenderer.invoke('conversations:delete', id),
  exportConversation: (id) => ipcRenderer.invoke('conversations:export', id),

  appInfo: () => ipcRenderer.invoke('app:info'),
});
