// Wrapper sobre electron-store. Centraliza el esquema de configuración
// para no repetir nombres de claves por toda la app.
const Store = require('electron-store');

const store = new Store({
  defaults: {
    deepseekApiKey: '',
    // Modelo concreto a usar contra DeepSeek. Vacío = default ('deepseek-chat').
    deepseekModel: '',
    // ----- Claude -----
    // API key de Anthropic (opcional, solo si vas a usar el modo API).
    anthropicApiKey: '',
    // 'auto' = API si hay key, CLI si no. 'cli' = forzar CLI. 'api' = forzar API.
    claudeMode: 'auto',
    // Modelo concreto a usar en modo API. Si está vacío, usa un default razonable.
    claudeApiModel: '',
    // ----- App -----
    lastProjectFolder: '',
    defaultModel: 'deepseek',
    // Lista de conversaciones guardadas. Cada elemento:
    //   { id, title, createdAt, updatedAt, messages: [{role, content, model?}, ...] }
    conversations: [],
    // ID de la conversación que se muestra al abrir la app.
    currentConversationId: null,
  },
});

// ===== Sanitizer de mensajes =====
// Limpia mensajes corruptos al cargar una conversación para que la UI nunca
// se rompa por datos inválidos. Devuelve { messages, stats } donde stats
// detalla qué se reparó — útil para debugging y telemetría.
const CURRENT_SCHEMA_VERSION = 1;

function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return { messages: [], stats: { removedEmpty: 0, mergedConsecutive: 0, removedInvalidRole: 0, removedPlaceholder: 0 } };

  const stats = { removedEmpty: 0, mergedConsecutive: 0, removedInvalidRole: 0, removedPlaceholder: 0 };
  const cleaned = [];

  for (const msg of messages) {
    const contentStr = typeof msg.content === 'string' ? msg.content : '';
    const hasAttachments = Array.isArray(msg.attachments) && msg.attachments.length > 0;
    const hasBlocks = Array.isArray(msg.blocks) && msg.blocks.some((b) => (b.text || '').trim().length > 0);

    // Descartar mensajes sin role válido
    if (!msg.role) {
      stats.removedInvalidRole++;
      continue;
    }

    // Descartar user vacíos (sin texto, sin attachments)
    if (msg.role === 'user' && contentStr.trim().length === 0 && !hasAttachments) {
      stats.removedEmpty++;
      continue;
    }

    // Descartar assistant placeholder vacíos (streaming que nunca completó)
    if (msg.role === 'assistant' && contentStr.trim().length === 0 && !hasBlocks) {
      stats.removedPlaceholder++;
      continue;
    }

    // Fusionar user consecutivos (pueden quedar por bugs de reenvío)
    const last = cleaned[cleaned.length - 1];
    if (last && last.role === 'user' && msg.role === 'user') {
      const lastContent = typeof last.content === 'string' ? last.content : '';
      last.content = (lastContent + '\n\n' + contentStr).trim();
      if (hasAttachments) {
        last.attachments = [...(last.attachments || []), ...msg.attachments];
      }
      stats.mergedConsecutive++;
      continue;
    }

    cleaned.push({ ...msg });
  }

  return { messages: cleaned, stats };
}

function totalRepairs(stats) {
  return stats.removedEmpty + stats.mergedConsecutive + stats.removedInvalidRole + stats.removedPlaceholder;
}

// ===== Conversaciones =====
function listConversations() {
  return store.get('conversations') || [];
}

function getConversation(id) {
  const conv = listConversations().find((c) => c.id === id) || null;
  if (!conv) return null;

  // Versionado de schema: si la conversación no tiene versión, le asignamos la
  // actual. En el futuro se añadirán migraciones (if conv.schemaVersion < 2 → ...)
  if (!conv.schemaVersion) {
    conv.schemaVersion = CURRENT_SCHEMA_VERSION;
  }

  const original = conv.messages || [];
  const { messages: sanitized, stats } = sanitizeMessages(original);

  // Si el sanitizer reparó algo, loguear y persistir la versión limpia.
  if (totalRepairs(stats) > 0) {
    console.warn(
      `[sanitizer] conversation "${id}": ${original.length} → ${sanitized.length} msgs | ` +
      `empty=${stats.removedEmpty} placeholder=${stats.removedPlaceholder} ` +
      `merged=${stats.mergedConsecutive} invalidRole=${stats.removedInvalidRole}`
    );
    conv.messages = sanitized;
    saveConversation(conv);
  }

  return conv;
}

// Upsert con MERGE: si existe, hace shallow merge (no pisa campos no enviados).
// Esto permite que useChat actualice {messages, title} mientras useConversations
// actualiza {projectFolder} sin que se pisen mutuamente.
function saveConversation(conv) {
  const all = listConversations();
  const idx = all.findIndex((c) => c.id === conv.id);
  const existing = idx >= 0 ? all[idx] : { id: conv.id, createdAt: Date.now() };
  const updated = { ...existing, ...conv, updatedAt: Date.now() };
  if (idx >= 0) {
    all[idx] = updated;
  } else {
    all.unshift(updated);
  }
  all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  store.set('conversations', all);
  return updated;
}

function deleteConversation(id) {
  const all = listConversations().filter((c) => c.id !== id);
  store.set('conversations', all);
  // Si la borrada era la actual, limpiamos el cursor.
  if (store.get('currentConversationId') === id) {
    store.set('currentConversationId', all[0]?.id || null);
  }
  return store.get('currentConversationId');
}

module.exports = {
  get: (key) => store.get(key),
  set: (key, value) => store.set(key, value),
  getAll: () => ({
    deepseekApiKey: store.get('deepseekApiKey'),
    deepseekModel: store.get('deepseekModel'),
    anthropicApiKey: store.get('anthropicApiKey'),
    claudeMode: store.get('claudeMode'),
    claudeApiModel: store.get('claudeApiModel'),
    lastProjectFolder: store.get('lastProjectFolder'),
    defaultModel: store.get('defaultModel'),
    currentConversationId: store.get('currentConversationId'),
  }),
  listConversations,
  getConversation,
  saveConversation,
  deleteConversation,
};
