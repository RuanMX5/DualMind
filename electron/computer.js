// Computer Use: el modelo ve la pantalla (capturas) y controla ratón y
// teclado. DualMind hace las capturas con Electron y ejecuta las acciones con
// un proceso auxiliar de PowerShell (APIs nativas de Windows: SendInput).
//
// Seguridad mientras está activo:
// - Aviso flotante "DualMind está controlando el PC" (no sale en las capturas
//   y deja pasar los clics).
// - Atajo global Ctrl+Alt+Q para detenerlo desde cualquier ventana.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BrowserWindow, desktopCapturer, globalShortcut, screen } = require('electron');
const store = require('./store');

const IS_WIN = process.platform === 'win32';
const MAX_SHOT_W = 1280;
const MAX_SHOT_H = 800;
const STOP_SHORTCUT = 'Control+Alt+Q';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function abortError() {
  const err = new Error('Cancelado por el usuario');
  err.name = 'AbortError';
  return err;
}

// ===== Proceso auxiliar =====
let helper = null; // { child, ready, pending: Map, nextId, buffer }

function helperScriptPath() {
  // El .ps1 puede estar dentro de app.asar (app empaquetada): se copia a temp.
  const src = path.join(__dirname, 'computerHelper.ps1');
  const dest = path.join(os.tmpdir(), 'dualmind-computer-helper.ps1');
  const content = fs.readFileSync(src, 'utf-8');
  const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(content, 'utf-8')]);
  let same = false;
  try {
    same = fs.readFileSync(dest).equals(withBom);
  } catch {
    same = false;
  }
  if (!same) fs.writeFileSync(dest, withBom);
  return dest;
}

function startHelper() {
  if (!IS_WIN) throw new Error('El control del PC solo está disponible en Windows.');
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(fs.existsSync(ps) ? ps : 'powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helperScriptPath()], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const h = { child, pending: new Map(), nextId: 1, buffer: '', stderr: '' };
  h.ready = new Promise((resolve, reject) => {
    h.resolveReady = resolve;
    h.rejectReady = reject;
  });
  const failAll = (msg) => {
    h.rejectReady?.(new Error(msg));
    for (const p of h.pending.values()) p.reject(new Error(msg));
    h.pending.clear();
    if (helper === h) helper = null;
  };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    h.buffer += d.toString('utf-8');
    const lines = h.buffer.split(/\r?\n/);
    h.buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.ready) {
        h.resolveReady();
        h.resolveReady = null;
        h.rejectReady = null;
        continue;
      }
      const p = h.pending.get(msg.id);
      if (!p) continue;
      h.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(String(msg.error || 'Error del control del PC').replace(/^Excepci[oó]n al llamar a "\w+" con los argumentos "\d+": /, '')));
    }
  });
  child.stderr.on('data', (d) => {
    h.stderr = (h.stderr + d.toString('utf-8')).slice(-4000);
  });
  child.on('error', (err) => failAll(`No se pudo iniciar el control del PC: ${err.message}`));
  child.on('close', () => failAll(`El proceso de control del PC se cerró.${h.stderr ? ` ${h.stderr.trim().slice(0, 500)}` : ''}`));
  helper = h;
  return h;
}

async function call(op, params = {}, timeoutMs = 20000) {
  const h = helper || startHelper();
  await Promise.race([h.ready, sleep(30000).then(() => Promise.reject(new Error('El control del PC tardó demasiado en iniciarse.')))]);
  return new Promise((resolve, reject) => {
    const id = h.nextId++;
    const timer = setTimeout(() => {
      h.pending.delete(id);
      reject(new Error('El control del PC no respondió a tiempo.'));
    }, timeoutMs);
    h.pending.set(id, { resolve, reject, timer });
    h.child.stdin.write(JSON.stringify({ id, op, ...params }) + '\n');
  });
}

const b64 = (s) => Buffer.from(String(s ?? ''), 'utf-8').toString('base64');

// ===== Pantallas y capturas =====
function displays() {
  const primary = screen.getPrimaryDisplay();
  return screen
    .getAllDisplays()
    .sort((a, b) => (a.id === primary.id ? -1 : b.id === primary.id ? 1 : a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y));
}

function describeDisplays() {
  return displays()
    .map((d, i) => `${i}${i === 0 ? ' (principal)' : ''}: ${Math.round(d.size.width * d.scaleFactor)}x${Math.round(d.size.height * d.scaleFactor)} px, escala ${Math.round(d.scaleFactor * 100)}%`)
    .join('; ');
}

let lastShot = null; // geometría de la última captura (para traducir coordenadas)

async function captureRaw(index = 0) {
  const list = displays();
  const d = list[index] || list[0];
  const physW = Math.round(d.size.width * d.scaleFactor);
  const physH = Math.round(d.size.height * d.scaleFactor);
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: physW, height: physH } });
  const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[list.indexOf(d)] || sources[0];
  if (!src || src.thumbnail.isEmpty()) throw new Error('No se pudo capturar la pantalla (¿está bloqueada?).');
  const full = src.thumbnail;
  const fsz = full.getSize();
  const ratio = Math.min(1, MAX_SHOT_W / fsz.width, MAX_SHOT_H / fsz.height);
  const shot = ratio < 1 ? full.resize({ width: Math.round(fsz.width * ratio), height: Math.round(fsz.height * ratio), quality: 'best' }) : full;
  const ssz = shot.getSize();
  lastShot = { index: list.indexOf(d), displayId: d.id, bounds: d.bounds, shotW: ssz.width, shotH: ssz.height, full, fullW: fsz.width, fullH: fsz.height };
  return { shot, geometry: lastShot };
}

function thumbnail(img, width = 440) {
  const size = img.getSize();
  const t = size.width > width ? img.resize({ width, quality: 'good' }) : img;
  return 'data:image/jpeg;base64,' + t.toJPEG(62).toString('base64');
}

function cursorInShot() {
  if (!lastShot) return null;
  const p = screen.getCursorScreenPoint();
  const b = lastShot.bounds;
  if (p.x < b.x || p.y < b.y || p.x >= b.x + b.width || p.y >= b.y + b.height) return null;
  return { x: Math.round(((p.x - b.x) / b.width) * lastShot.shotW), y: Math.round(((p.y - b.y) / b.height) * lastShot.shotH) };
}

// Coordenadas de la captura -> píxeles físicos de pantalla.
function toScreen(x, y) {
  const s = lastShot;
  const cx = Math.max(0, Math.min(s.shotW - 1, Number(x)));
  const cy = Math.max(0, Math.min(s.shotH - 1, Number(y)));
  const dip = { x: s.bounds.x + (cx / s.shotW) * s.bounds.width, y: s.bounds.y + (cy / s.shotH) * s.bounds.height };
  const p = typeof screen.dipToScreenPoint === 'function' ? screen.dipToScreenPoint(dip) : dip;
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

// ===== Sesión (aviso flotante, atajo de parada, minimizar DualMind) =====
const sessions = new Map(); // requestId -> { win, onStop, minimized }
let overlay = null;
let shortcutOn = false;

const OVERLAY_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden;font-family:"Segoe UI Variable","Segoe UI",sans-serif;user-select:none}
.pill{display:flex;align-items:center;gap:9px;margin:4px auto;width:max-content;padding:7px 15px;border-radius:999px;
background:rgba(20,20,24,.86);border:1px solid rgba(255,255,255,.14);color:#f3f3f5;font-size:13px;box-shadow:0 6px 24px rgba(0,0,0,.35)}
.dot{width:9px;height:9px;border-radius:50%;background:#ef4444;box-shadow:0 0 0 0 rgba(239,68,68,.7);animation:p 1.6s infinite}
@keyframes p{0%{box-shadow:0 0 0 0 rgba(239,68,68,.6)}70%{box-shadow:0 0 0 8px rgba(239,68,68,0)}100%{box-shadow:0 0 0 0 rgba(239,68,68,0)}}
kbd{font-family:inherit;font-size:11.5px;padding:1px 6px;border-radius:5px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.16)}
.muted{color:#a1a1aa}</style></head><body><div class="pill"><span class="dot"></span><b>DualMind está controlando el PC</b>
<span class="muted">·</span><span class="muted">Detener:</span><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>Q</kbd></div></body></html>`;

function showOverlay() {
  if (overlay && !overlay.isDestroyed()) {
    if (!overlay.isVisible()) overlay.showInactive();
    return;
  }
  const area = screen.getPrimaryDisplay().workArea;
  const width = 460;
  const height = 44;
  overlay = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: area.y + 6,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true); // los clics pasan a la ventana de debajo
  overlay.setContentProtection(true); // no aparece en las capturas
  overlay.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(OVERLAY_HTML));
  overlay.once('ready-to-show', () => overlay && !overlay.isDestroyed() && overlay.showInactive());
  overlay.on('closed', () => {
    overlay = null;
  });
}

function hideOverlay() {
  if (overlay && !overlay.isDestroyed()) overlay.destroy();
  overlay = null;
}

function stopAll() {
  for (const s of sessions.values()) {
    try {
      s.onStop?.();
    } catch {
      // ignorado
    }
  }
}

function begin(requestId, win, onStop) {
  if (!sessions.has(requestId)) sessions.set(requestId, { win, onStop, minimized: false });
  showOverlay();
  if (!shortcutOn) {
    try {
      shortcutOn = globalShortcut.register(STOP_SHORTCUT, stopAll);
    } catch {
      shortcutOn = false;
    }
  }
}

function end(requestId) {
  const s = sessions.get(requestId);
  if (!s) return;
  sessions.delete(requestId);
  if (sessions.size === 0) {
    hideOverlay();
    if (shortcutOn) {
      globalShortcut.unregister(STOP_SHORTCUT);
      shortcutOn = false;
    }
  }
  if (s.minimized && s.win && !s.win.isDestroyed()) {
    if (s.win.isMinimized()) s.win.restore();
    s.win.focus();
  }
}

function isActive(requestId) {
  return sessions.has(requestId);
}

// Si DualMind está en la pantalla que se va a usar, se minimiza para no tapar.
async function clearScreen(requestId, index) {
  const s = sessions.get(requestId);
  if (!s?.win || s.win.isDestroyed() || !store.get('computerMinimize') || s.win.isMinimized()) return;
  const list = displays();
  const target = list[index] || list[0];
  if (screen.getDisplayMatching(s.win.getBounds()).id !== target.id) return;
  s.win.minimize();
  s.minimized = true;
  await sleep(450);
}

// Antes de pedir aprobación se vuelve a mostrar DualMind.
function revealForApproval(requestId) {
  const s = sessions.get(requestId);
  if (s?.minimized && s.win && !s.win.isDestroyed() && s.win.isMinimized()) {
    s.win.restore();
    s.win.focus();
  }
}

// ===== Acciones =====
const READ_ONLY = new Set(['screenshot', 'zoom', 'cursor_position', 'list_windows', 'wait']);

function describeAction(a) {
  const at = a.x != null && a.y != null ? ` en (${a.x}, ${a.y})` : '';
  switch (a.action) {
    case 'click':
      return `Clic${at}`;
    case 'double_click':
      return `Doble clic${at}`;
    case 'triple_click':
      return `Triple clic${at}`;
    case 'right_click':
      return `Clic derecho${at}`;
    case 'middle_click':
      return `Clic central${at}`;
    case 'mouse_move':
      return `Mover el ratón${at}`;
    case 'mouse_down':
      return `Mantener pulsado el botón${at}`;
    case 'mouse_up':
      return `Soltar el botón${at}`;
    case 'drag':
      return `Arrastrar de (${a.x}, ${a.y}) a (${a.end_x}, ${a.end_y})`;
    case 'scroll':
      return `Desplazar ${a.direction || 'down'} ${a.amount || 3}${at}`;
    case 'type':
      return `Escribir texto (${String(a.text || '').length} caracteres)`;
    case 'key':
      return `Pulsar ${a.keys}${a.repeat > 1 ? ` ×${a.repeat}` : ''}`;
    case 'focus_window':
      return `Traer al frente la ventana «${a.window}»`;
    default:
      return a.action;
  }
}

// Ejecuta una acción. Devuelve { text, image, thumb, marker }.
async function perform(args, { requestId, signal }) {
  const action = String(args.action || '').trim();
  const index = Math.max(0, Number(args.display) || 0);
  const check = () => {
    if (signal?.aborted) throw abortError();
  };

  if (action === 'list_windows') {
    const list = await call('windows');
    const lines = (Array.isArray(list) ? list : []).map(
      (w) => `#${w.handle} · ${w.title} · ${w.process || '?'}${w.minimized ? ' · minimizada' : ''}${w.focused ? ' · en primer plano' : ''}`
    );
    return { text: lines.length ? `Ventanas abiertas (usa focus_window con parte del título, el nombre del proceso o #handle):\n${lines.join('\n')}` : 'No hay ventanas visibles.' };
  }

  if (action === 'wait') {
    const secs = Math.max(0, Math.min(Number(args.seconds) || 1, 300));
    const until = Date.now() + secs * 1000;
    while (Date.now() < until) {
      check();
      await sleep(Math.min(250, until - Date.now()));
    }
  }

  await clearScreen(requestId, index);
  check();

  if (action === 'zoom') {
    if (!lastShot) await captureRaw(index);
    const s = lastShot;
    const w = Math.max(8, Number(args.width) || 400);
    const h = Math.max(8, Number(args.height) || 300);
    const fx = s.fullW / s.shotW;
    const fy = s.fullH / s.shotH;
    const rect = {
      x: Math.max(0, Math.round(Number(args.x || 0) * fx)),
      y: Math.max(0, Math.round(Number(args.y || 0) * fy)),
      width: Math.round(w * fx),
      height: Math.round(h * fy),
    };
    rect.width = Math.min(rect.width, s.fullW - rect.x);
    rect.height = Math.min(rect.height, s.fullH - rect.y);
    let img = s.full.crop(rect);
    const isz = img.getSize();
    const r = Math.min(1, MAX_SHOT_W / isz.width, MAX_SHOT_H / isz.height);
    if (r < 1) img = img.resize({ width: Math.round(isz.width * r), quality: 'best' });
    return {
      text: `Ampliación de la zona (${args.x}, ${args.y}) de ${w}x${h} de la última captura. Las coordenadas para hacer clic siguen siendo las de la captura completa.`,
      image: { mediaType: 'image/jpeg', data: img.toJPEG(85).toString('base64') },
      thumb: thumbnail(img),
    };
  }

  if (!lastShot || lastShot.index !== index) await captureRaw(index);
  const need = (k) => {
    if (args[k] === undefined || args[k] === null || Number.isNaN(Number(args[k]))) throw new Error(`Falta "${k}" para la acción ${action}.`);
    return Number(args[k]);
  };
  let marker = null;
  const mark = (x, y) => {
    marker = { x: x / lastShot.shotW, y: y / lastShot.shotH };
  };

  switch (action) {
    case 'screenshot':
    case 'cursor_position':
    case 'wait':
      break;
    case 'click':
    case 'double_click':
    case 'triple_click':
    case 'right_click':
    case 'middle_click': {
      const x = need('x');
      const y = need('y');
      const p = toScreen(x, y);
      const button = action === 'right_click' ? 'right' : action === 'middle_click' ? 'middle' : 'left';
      const count = action === 'double_click' ? 2 : action === 'triple_click' ? 3 : 1;
      await call('click', { x: p.x, y: p.y, button, count });
      mark(x, y);
      break;
    }
    case 'mouse_move': {
      const x = need('x');
      const y = need('y');
      const p = toScreen(x, y);
      await call('move', { x: p.x, y: p.y });
      mark(x, y);
      break;
    }
    case 'mouse_down':
    case 'mouse_up': {
      if (args.x != null && args.y != null) {
        const p = toScreen(Number(args.x), Number(args.y));
        await call('move', { x: p.x, y: p.y });
        mark(Number(args.x), Number(args.y));
      }
      await call('button', { button: args.button === 'right' ? 'right' : args.button === 'middle' ? 'middle' : 'left', down: action === 'mouse_down' });
      break;
    }
    case 'drag': {
      const a = toScreen(need('x'), need('y'));
      const b = toScreen(need('end_x'), need('end_y'));
      await call('drag', { x: a.x, y: a.y, x2: b.x, y2: b.y }, 30000);
      mark(Number(args.end_x), Number(args.end_y));
      break;
    }
    case 'scroll': {
      const cur = cursorInShot() || { x: Math.round(lastShot.shotW / 2), y: Math.round(lastShot.shotH / 2) };
      const x = args.x != null ? Number(args.x) : cur.x;
      const y = args.y != null ? Number(args.y) : cur.y;
      const p = toScreen(x, y);
      const n = Math.max(1, Math.min(Number(args.amount) || 3, 50));
      const dir = String(args.direction || 'down').toLowerCase();
      const dy = dir === 'up' ? n : dir === 'down' ? -n : 0;
      const dx = dir === 'right' ? n : dir === 'left' ? -n : 0;
      await call('scroll', { x: p.x, y: p.y, dx, dy });
      mark(x, y);
      break;
    }
    case 'type': {
      const text = String(args.text ?? '');
      if (!text) throw new Error('Falta "text" para escribir.');
      await call('type', { text: b64(text) }, 20000 + text.length * 25);
      break;
    }
    case 'key': {
      const keys = String(args.keys ?? '').trim();
      if (!keys) throw new Error('Falta "keys" (p. ej. "enter", "ctrl+s", "alt+tab").');
      const repeat = Math.max(1, Math.min(Number(args.repeat) || 1, 100));
      await call('key', { keys: b64(keys), repeat }, 20000 + repeat * 200);
      break;
    }
    case 'focus_window': {
      const target = String(args.window ?? '').trim();
      if (!target) throw new Error('Falta "window": parte del título, nombre del proceso o #handle.');
      const title = await call('focus', { match: b64(target) });
      if (title === null) throw new Error(`No se encontró ninguna ventana que coincida con «${target}». Usa list_windows para ver las disponibles.`);
      break;
    }
    default:
      throw new Error(`Acción desconocida: ${action}.`);
  }

  check();
  // Deja que la interfaz reaccione antes de la captura.
  if (!READ_ONLY.has(action)) await sleep(Number(args.settle_ms) > 0 ? Math.min(Number(args.settle_ms), 10000) : 700);
  check();
  const { shot, geometry } = await captureRaw(index);
  const cursor = cursorInShot();
  const done = READ_ONLY.has(action) ? '' : `Hecho: ${describeAction(args)}. `;
  return {
    text:
      `${done}Captura de la pantalla ${geometry.index} (${geometry.shotW}x${geometry.shotH} px; usa coordenadas de esta imagen).` +
      `${cursor ? ` Cursor en (${cursor.x}, ${cursor.y}).` : ''}` +
      (action === 'screenshot' && displays().length > 1 ? ` Pantallas: ${describeDisplays()}.` : ''),
    image: { mediaType: 'image/jpeg', data: shot.toJPEG(80).toString('base64') },
    thumb: thumbnail(shot),
    marker,
  };
}

// Datos para el diálogo de aprobación (miniatura con la posición del clic).
function approvalPreview(args) {
  const preview = { type: 'computer', action: args.action, description: describeAction(args) };
  if (args.action === 'type') preview.text = String(args.text ?? '');
  if (args.action === 'key') preview.keys = String(args.keys ?? '');
  if (lastShot) {
    try {
      const shot = lastShot.full.resize({ width: Math.min(720, lastShot.fullW), quality: 'good' });
      preview.image = 'data:image/jpeg;base64,' + shot.toJPEG(70).toString('base64');
      if (args.x != null && args.y != null) preview.marker = { x: Number(args.x) / lastShot.shotW, y: Number(args.y) / lastShot.shotH };
      if (args.action === 'drag' && args.end_x != null) preview.markerEnd = { x: Number(args.end_x) / lastShot.shotW, y: Number(args.end_y) / lastShot.shotH };
    } catch {
      // sin miniatura
    }
  }
  return preview;
}

function shutdown() {
  hideOverlay();
  if (shortcutOn) {
    globalShortcut.unregister(STOP_SHORTCUT);
    shortcutOn = false;
  }
  if (helper?.child && helper.child.exitCode === null) helper.child.kill();
  helper = null;
}

module.exports = {
  READ_ONLY,
  perform,
  approvalPreview,
  describeAction,
  describeDisplays,
  begin,
  end,
  isActive,
  revealForApproval,
  shutdown,
  STOP_SHORTCUT,
};
