// Entry point de Electron. Crea la ventana principal y registra los handlers IPC.
const { app, BrowserWindow } = require('electron');
const path = require('path');
const { registerIpcHandlers } = require('./ipcHandlers');

// En dev cargamos desde el dev server de Vite (puerto 5173); en prod desde dist/.
const isDev = !app.isPackaged;

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#18181b',
    webPreferences: {
      // Seguridad: aislamos contextos y deshabilitamos Node en el renderer.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // requerido para que el preload pueda usar 'electron-store'
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // Registramos los handlers pasándoles una referencia al webContents para
  // poder emitir eventos al renderer (streams de chat, requests de confirmación).
  registerIpcHandlers(() => mainWindow);
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
