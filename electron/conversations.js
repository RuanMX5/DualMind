// Almacenamiento de conversaciones: un archivo JSON por conversación en
// %APPDATA%\dual-chat-app\conversations\ más un índice ligero (index.json)
// con los metadatos que necesita la barra lateral. Así guardar un chat no
// reescribe todos los demás (antes vivían todos dentro de config.json).
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { app } = require('electron');

let dir = null;
let indexPath = null;
// id -> resumen { id, title, createdAt, updatedAt, projectFolder, messageCount, pinned, customTitle }
const index = new Map();
// Cola de escrituras por conversación para que no se pisen entre sí.
const queues = new Map();
let indexWrite = Promise.resolve();

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

function fileFor(id) {
  if (!ID_RE.test(String(id))) throw new Error('ID de conversación inválido');
  return path.join(dir, `${id}.json`);
}

function summarize(conv) {
  return {
    id: conv.id,
    title: conv.title || 'Nueva conversación',
    createdAt: conv.createdAt || conv.updatedAt || Date.now(),
    updatedAt: conv.updatedAt || conv.createdAt || Date.now(),
    projectFolder: conv.projectFolder || null,
    messageCount: Array.isArray(conv.messages) ? conv.messages.length : 0,
    pinned: !!conv.pinned,
    customTitle: !!conv.customTitle,
  };
}

// Escritura atómica: archivo temporal + rename (con reintentos por si el
// antivirus de Windows mantiene el archivo bloqueado un instante).
async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, data, 'utf-8');
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (err) {
      if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err;
      }
      await new Promise((r) => setTimeout(r, 60 * (attempt + 1)));
    }
  }
}

function writeAtomicSync(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, 'utf-8');
  fs.renameSync(tmp, file);
}

function persistIndex() {
  const snapshot = JSON.stringify([...index.values()]);
  indexWrite = indexWrite
    .catch(() => {})
    .then(() => writeAtomic(indexPath, snapshot))
    .catch((err) => console.error('[conversations] no se pudo guardar el índice:', err));
  return indexWrite;
}

function enqueue(id, task) {
  const prev = queues.get(id) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  queues.set(id, next);
  next.finally(() => {
    if (queues.get(id) === next) queues.delete(id);
  }).catch(() => {});
  return next;
}

// ===== Saneado de mensajes =====
// Repara datos corruptos al cargar: roles inválidos, placeholders de streaming
// que nunca terminaron, mensajes de usuario vacíos o duplicados consecutivos.
function genMsgId() {
  return 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return { messages: [], repaired: 0 };
  const cleaned = [];
  let repaired = 0;
  for (const raw of messages) {
    if (!raw || (raw.role !== 'user' && raw.role !== 'assistant')) {
      repaired++;
      continue;
    }
    const msg = { ...raw };
    if (!msg.id) {
      msg.id = genMsgId();
      repaired++;
    }
    const text = typeof msg.content === 'string' ? msg.content : '';
    if (typeof msg.content !== 'string') msg.content = text;
    const hasAttachments = Array.isArray(msg.attachments) && msg.attachments.length > 0;
    const hasBlocks = Array.isArray(msg.blocks) && msg.blocks.length > 0;

    if (msg.role === 'user' && !text.trim() && !hasAttachments) {
      repaired++;
      continue;
    }
    if (msg.role === 'assistant') {
      if (msg.pending) {
        delete msg.pending;
        repaired++;
      }
      if (!text.trim() && !hasBlocks && !msg.error) {
        repaired++;
        continue;
      }
      // Bloques de herramientas que se quedaron "pendientes" al cerrar la app.
      if (hasBlocks) {
        msg.blocks = msg.blocks.map((b) =>
          b && b.type === 'tool_use' && b.status === 'pending' ? { ...b, status: 'cancelled' } : b
        );
      }
    }
    const last = cleaned[cleaned.length - 1];
    if (last && last.role === 'user' && msg.role === 'user') {
      last.content = [last.content, text].filter(Boolean).join('\n\n');
      if (hasAttachments) last.attachments = [...(last.attachments || []), ...msg.attachments];
      repaired++;
      continue;
    }
    cleaned.push(msg);
  }
  return { messages: cleaned, repaired };
}

// ===== Migración desde config.json (versiones anteriores) =====
function migrateFromStore(store) {
  const legacy = store.raw.get('conversations');
  if (!Array.isArray(legacy)) return;
  if (legacy.length > 0) {
    // Copia de seguridad del config original antes de tocar nada.
    try {
      const backup = store.raw.path.replace(/\.json$/i, `.backup-${Date.now()}.json`);
      fs.copyFileSync(store.raw.path, backup);
    } catch (err) {
      console.error('[conversations] no se pudo crear la copia de seguridad:', err);
      return; // sin copia, no migramos
    }
    for (const conv of legacy) {
      if (!conv || !conv.id || !ID_RE.test(conv.id)) continue;
      const file = path.join(dir, `${conv.id}.json`);
      if (fs.existsSync(file)) continue;
      const { messages } = sanitizeMessages(conv.messages);
      writeAtomicSync(file, JSON.stringify({ ...conv, messages, schemaVersion: 2 }));
    }
  }
  store.raw.delete('conversations');
  // Fuerza a reconstruir el índice con lo migrado.
  if (fs.existsSync(indexPath)) fs.rmSync(indexPath, { force: true });
}

function rebuildIndex() {
  index.clear();
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json') || name === 'index.json') continue;
    try {
      const conv = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf-8'));
      if (conv && conv.id) index.set(conv.id, summarize(conv));
    } catch (err) {
      console.error(`[conversations] archivo ilegible ${name}:`, err.message);
    }
  }
  writeAtomicSync(indexPath, JSON.stringify([...index.values()]));
}

function init(store) {
  dir = path.join(app.getPath('userData'), 'conversations');
  indexPath = path.join(dir, 'index.json');
  fs.mkdirSync(dir, { recursive: true });
  migrateFromStore(store);
  try {
    const list = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
    if (!Array.isArray(list)) throw new Error('índice inválido');
    for (const item of list) {
      if (item && item.id && fs.existsSync(path.join(dir, `${item.id}.json`))) index.set(item.id, item);
    }
  } catch {
    rebuildIndex();
  }
}

// ===== API pública =====
function list() {
  return [...index.values()].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0)
  );
}

async function readConv(id) {
  try {
    return JSON.parse(await fsp.readFile(fileFor(id), 'utf-8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

async function get(id) {
  const conv = await readConv(id);
  if (!conv) return null;
  const { messages, repaired } = sanitizeMessages(conv.messages);
  conv.messages = messages;
  if (repaired > 0) {
    console.warn(`[conversations] "${id}": ${repaired} reparaciones al cargar`);
    await enqueue(id, () => writeAtomic(fileFor(id), JSON.stringify(conv)));
  }
  return conv;
}

// Upsert con merge superficial: permite actualizar solo algunos campos
// (p. ej. { projectFolder }) sin pisar los mensajes.
function save(patch) {
  if (!patch || !patch.id) return Promise.reject(new Error('Falta el id de la conversación'));
  const id = patch.id;
  return enqueue(id, async () => {
    const existing = (await readConv(id)) || { id, createdAt: Date.now(), messages: [] };
    const updated = { ...existing, ...patch, schemaVersion: 2 };
    if (patch.messages || !existing.updatedAt) updated.updatedAt = Date.now();
    await writeAtomic(fileFor(id), JSON.stringify(updated));
    const summary = summarize(updated);
    index.set(id, summary);
    persistIndex();
    return summary;
  });
}

function remove(id) {
  return enqueue(id, async () => {
    await fsp.rm(fileFor(id), { force: true });
    index.delete(id);
    await persistIndex();
    return true;
  });
}

module.exports = { init, list, get, save, remove, sanitizeMessages };
