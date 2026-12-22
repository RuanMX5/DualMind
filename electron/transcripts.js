// Memoria completa de cada respuesta: los mensajes exactos que se enviaron a
// la API (razonamiento, llamadas a herramientas y sus resultados). Al seguir
// la conversación se reenvían tal cual, así el modelo recuerda lo que leyó e
// hizo (y la caché de DeepSeek/Anthropic aprovecha el prefijo idéntico).
// Se guardan aparte de la conversación: conversations/transcripts/<id>.json
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { app } = require('electron');

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const queues = new Map();
const cache = new Map(); // convId -> { turns }

function dir() {
  const d = path.join(app.getPath('userData'), 'conversations', 'transcripts');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function fileFor(convId) {
  if (!ID_RE.test(String(convId))) throw new Error('ID de conversación inválido');
  return path.join(dir(), `${convId}.json`);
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

async function load(convId) {
  if (!convId || !ID_RE.test(String(convId))) return { turns: {} };
  if (cache.has(convId)) return cache.get(convId);
  let data = { turns: {} };
  try {
    data = JSON.parse(await fsp.readFile(fileFor(convId), 'utf-8'));
    if (!data || typeof data.turns !== 'object') data = { turns: {} };
  } catch {
    data = { turns: {} };
  }
  cache.set(convId, data);
  return data;
}

async function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, text, 'utf-8');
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

// Guarda la transcripción de una respuesta y descarta las de mensajes que ya
// no existen (editados o regenerados).
// checkpoint: historial anterior ya reducido { provider, throughId, messages };
// vale mientras exista el mensaje throughId.
function saveTurn(convId, assistantId, entry, keepIds, checkpoint) {
  if (!convId || !assistantId || !ID_RE.test(String(convId))) return Promise.resolve();
  return enqueue(convId, async () => {
    const data = await load(convId);
    if (Array.isArray(keepIds)) {
      const keep = new Set([...keepIds, assistantId]);
      for (const id of Object.keys(data.turns)) if (!keep.has(id)) delete data.turns[id];
      if (data.checkpoint && !keep.has(data.checkpoint.throughId)) delete data.checkpoint;
    }
    data.turns[assistantId] = { ...entry, savedAt: Date.now() };
    if (checkpoint) data.checkpoint = checkpoint;
    cache.set(convId, data);
    await writeAtomic(fileFor(convId), JSON.stringify(data));
  }).catch((err) => console.error('[transcripts] no se pudo guardar:', err));
}

function remove(convId) {
  if (!convId || !ID_RE.test(String(convId))) return Promise.resolve();
  cache.delete(convId);
  return enqueue(convId, () => fsp.rm(fileFor(convId), { force: true })).catch(() => {});
}

module.exports = { load, saveTurn, remove };
