// Punto de entrada de Electron: ventana principal, seguridad y handlers IPC.
const { app, BrowserWindow, shell, Menu, nativeTheme, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');

// Carpeta de datos alternativa (útil para pruebas): DUALMIND_USER_DATA=ruta.
// Debe fijarse antes de cargar el almacén de ajustes.
if (process.env.DUALMIND_USER_DATA) app.setPath('userData', path.resolve(process.env.DUALMIND_USER_DATA));

const store = require('./store');
const conversations = require('./conversations');
const { registerIpcHandlers, abortAll, shutdownAll } = require('./ipcHandlers');

// `electron . --dist` carga el build de producción sin empaquetar la app.
const useDevServer = !app.isPackaged && !process.argv.includes('--dist');
const DEV_URL = 'http://localhost:5173';
const BG_COLOR = '#0c0c0e';

let mainWindow = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 860,
    minHeight: 560,
    show: false,
    title: 'DualMind',
    backgroundColor: BG_COLOR,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    // Barra de título integrada en la UI (botones nativos de Windows a la derecha).
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: BG_COLOR, symbolColor: '#a1a1aa', height: 44 },
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Los enlaces externos se abren en el navegador, nunca dentro de la app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = useDevServer ? url.startsWith(DEV_URL) : url.startsWith('file:');
    if (!allowed) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  // DevTools: F12 o Ctrl+Shift+I (no hay menú de aplicación).
  mainWindow.webContents.on('before-input-event', (event, input) => {
    const devtools = input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'));
    if (devtools) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  if (useDevServer) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    abortAll();
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);
  if (process.platform === 'win32') app.setAppUserModelId('com.dualchat.app');
  conversations.init(store);
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Al salir se cancelan las respuestas, se detienen los procesos lanzados en
// segundo plano y se cierra el control del PC.
app.on('before-quit', shutdownAll);
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
