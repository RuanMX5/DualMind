// Configuración persistente (electron-store). Solo guarda ajustes: las
// conversaciones viven en archivos separados (ver conversations.js).
const Store = require('electron-store');

const SCHEMA_VERSION = 2;

const DEFAULTS = {
  // ----- DeepSeek -----
  deepseekApiKey: '',
  deepseekModel: 'deepseek-flash',
  // off | low | high | max
  deepseekThinking: 'high',

  // ----- Claude -----
  // auto = API si hay key de Anthropic, Claude Code (CLI) si no.
  claudeMode: 'auto',
  // Ruta manual al ejecutable de Claude Code (vacío = detección automática).
  claudeCliPath: '',
  // Alias de modelo para el CLI ('' = el configurado en Claude Code).
  claudeCliModel: '',
  // ask = pedir confirmación para editar archivos y ejecutar comandos
  // acceptEdits = aceptar ediciones, preguntar comandos
  // bypass = sin confirmaciones (peligroso)
  claudePermissions: 'ask',
  anthropicApiKey: '',
  claudeApiModel: 'claude-opus-5-5',
  // low | medium | high | xhigh | max
  claudeEffort: 'high',

  // ----- App -----
  defaultModel: 'deepseek',
  lastProjectFolder: '',
  currentConversationId: null,
};

// Validadores por clave: solo estas claves se pueden escribir desde el renderer.
const oneOf = (...values) => (v) => values.includes(v);
const isString = (v) => typeof v === 'string' && v.length < 4096;
const VALIDATORS = {
  deepseekApiKey: isString,
  deepseekModel: (v) => isString(v) && v.trim().length > 0,
  deepseekThinking: oneOf('off', 'low', 'high', 'max'),
  claudeMode: oneOf('auto', 'cli', 'api'),
  claudeCliPath: isString,
  claudeCliModel: isString,
  claudePermissions: oneOf('ask', 'acceptEdits', 'bypass'),
  anthropicApiKey: isString,
  claudeApiModel: (v) => isString(v) && v.trim().length > 0,
  claudeEffort: oneOf('low', 'medium', 'high', 'xhigh', 'max'),
  defaultModel: oneOf('deepseek', 'claude'),
  lastProjectFolder: isString,
  currentConversationId: (v) => v === null || isString(v),
};

const store = new Store({ defaults: DEFAULTS });

// ===== Migraciones de configuración =====
function migrate() {
  const version = store.get('schemaVersion') || 1;
  if (version >= SCHEMA_VERSION) return;

  // DeepSeek retiró deepseek-chat / deepseek-reasoner / deepseek-v4-flash:
  // el modelo vigente de la familia Flash es `deepseek-flash`.
  const dsModel = store.get('deepseekModel');
  if (!dsModel || ['deepseek-chat', 'deepseek-reasoner', 'deepseek-v4-flash'].includes(dsModel)) {
    store.set('deepseekModel', 'deepseek-flash');
  }

  // Los IDs con sufijo [1m] son alias de Claude Code, no IDs válidos de la
  // API (los modelos actuales ya tienen 1M de contexto por defecto).
  const apiModel = String(store.get('claudeApiModel') || '').replace(/\[1m\]$/i, '').trim();
  store.set('claudeApiModel', apiModel || DEFAULTS.claudeApiModel);

  // Clave obsoleta de una versión anterior.
  if (store.has('currentConversation')) store.delete('currentConversation');

  store.set('schemaVersion', SCHEMA_VERSION);
}
migrate();

function getAll() {
  const result = {};
  for (const key of Object.keys(DEFAULTS)) result[key] = store.get(key);
  return result;
}

function setSetting(key, value) {
  const validate = VALIDATORS[key];
  if (!validate) throw new Error(`Ajuste desconocido: ${key}`);
  if (!validate(value)) throw new Error(`Valor inválido para ${key}`);
  store.set(key, typeof value === 'string' ? value.trim() : value);
  return getAll();
}

module.exports = {
  raw: store,
  get: (key) => store.get(key),
  getAll,
  setSetting,
};
