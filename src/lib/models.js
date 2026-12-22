// Catálogo de modelos y utilidades de formato.

export const PROVIDERS = {
  deepseek: { id: 'deepseek', label: 'DeepSeek', color: '#4D6BFE' },
  claude: { id: 'claude', label: 'Claude', color: '#D97757' },
};

export const DEEPSEEK_MODELS = [
  { id: 'deepseek-flash', label: 'DeepSeek Flash', desc: 'V4.1 Flash · rápido y económico' },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', desc: 'Más capaz para tareas complejas' },
];

export const DEEPSEEK_THINKING = [
  { id: 'off', label: 'Desactivado' },
  { id: 'low', label: 'Bajo' },
  { id: 'high', label: 'Alto' },
  { id: 'max', label: 'Máximo' },
];

export const CLAUDE_API_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', desc: 'Equilibrio ideal para trabajo exigente' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', desc: 'Rápido y capaz para el día a día' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', desc: 'El más rápido y económico' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', desc: 'El más potente (más caro)' },
];

export const CLAUDE_CLI_MODELS = [
  { id: '', label: 'Predeterminado', desc: 'El modelo configurado en Claude Code' },
  { id: 'opus', label: 'Opus', desc: 'Último Opus' },
  { id: 'sonnet', label: 'Sonnet', desc: 'Último Sonnet' },
  { id: 'haiku', label: 'Haiku', desc: 'Último Haiku' },
  { id: 'fable', label: 'Fable', desc: 'El más potente' },
];

export const CLAUDE_EFFORTS = [
  { id: 'low', label: 'Bajo' },
  { id: 'medium', label: 'Medio' },
  { id: 'high', label: 'Alto' },
  { id: 'xhigh', label: 'Muy alto' },
  { id: 'max', label: 'Máximo' },
];

// Modo de aprobación (DeepSeek, Claude API y Claude Code).
export const APPROVAL_MODES = [
  { id: 'ask', label: 'Preguntar antes de actuar', short: 'Preguntar', desc: 'Pide confirmación para cambiar archivos, ejecutar comandos y controlar el PC.' },
  { id: 'acceptEdits', label: 'Aceptar ediciones', short: 'Aceptar ediciones', desc: 'Crea y edita archivos sin preguntar; confirma comandos, borrados y control del PC.' },
  { id: 'auto', label: 'Sin preguntar nada', short: 'Sin preguntar', desc: 'Hace todo sin pedir confirmación. Puedes detenerlo con Esc, el botón de parar o Ctrl+Alt+Q.' },
];

export function claudeRoute(settings) {
  if (settings?.claudeMode === 'api') return 'api';
  if (settings?.claudeMode === 'cli') return 'cli';
  return settings?.anthropicApiKey ? 'api' : 'cli';
}

// "claude-opus-5-5" -> "Opus 5.5", "claude-haiku-4-5-20251001" -> "Haiku 4.5".
export function prettyModel(id) {
  if (!id) return '';
  const known = [...DEEPSEEK_MODELS, ...CLAUDE_API_MODELS].find((m) => m.id === id);
  if (known) return known.label.replace(/^Claude /, '');
  const m = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(id);
  if (m) {
    const fam = m[1].charAt(0).toUpperCase() + m[1].slice(1);
    return `${fam} ${m[2]}${m[3] ? '.' + m[3] : ''}`;
  }
  if (/^deepseek-/.test(id)) {
    return id
      .split('-')
      .map((p) => (p === 'deepseek' ? 'DeepSeek' : /^v\d/.test(p) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1)))
      .join(' ');
  }
  return id;
}

export function formatTokens(n) {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  if (n < 1000) return String(n);
  if (n < 10000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  if (n < 1000000) return Math.round(n / 1000) + 'k';
  return (n / 1000000).toFixed(n < 10000000 ? 1 : 0).replace(/\.0$/, '') + 'M';
}

export function formatCost(n) {
  if (n === undefined || n === null) return null;
  if (n === 0) return '$0';
  if (n < 0.0001) return '<$0.0001';
  return '$' + n.toFixed(n < 1 ? 4 : 2);
}
