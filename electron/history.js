// Conversión del historial de la UI a formatos que entienden los modelos.
// La UI guarda mensajes ricos (bloques de texto, razonamiento, herramientas);
// aquí se aplanan a turnos de texto para poder cambiar de modelo a mitad de
// conversación sin perder contexto.

const PROVIDER_LABEL = { deepseek: 'DeepSeek', claude: 'Claude' };
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

function assistantText(msg) {
  if (Array.isArray(msg.blocks) && msg.blocks.length > 0) {
    return msg.blocks
      .filter((b) => b && b.type === 'text')
      .map((b) => b.text || '')
      .join('\n\n');
  }
  return typeof msg.content === 'string' ? msg.content : '';
}

function toolActions(msg) {
  if (!Array.isArray(msg.blocks)) return [];
  return msg.blocks
    .filter((b) => b && b.type === 'tool_use')
    .map((b) => {
      const input = b.input || {};
      const target = input.file_path || input.relative_path || input.path || input.command || input.pattern || input.url || '';
      const status = b.isError ? ' (error)' : b.meta?.rejected ? ' (rechazado por el usuario)' : '';
      return `${b.toolName}${target ? ' ' + String(target).slice(0, 160) : ''}${status}`;
    })
    .slice(-15);
}

// Mensajes de la UI -> [{ role, text, model?, attachments? }] sin vacíos y sin
// roles consecutivos repetidos.
function toTurns(messages) {
  const turns = [];
  for (const m of messages || []) {
    if (!m) continue;
    if (m.role === 'user') {
      const text = (typeof m.content === 'string' ? m.content : '').trim();
      const attachments = (m.attachments || []).filter(
        (a) => a && typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:')
      );
      if (!text && attachments.length === 0) continue;
      turns.push({ role: 'user', text, attachments });
    } else if (m.role === 'assistant') {
      let text = assistantText(m).trim();
      const actions = toolActions(m);
      if (actions.length) text += `${text ? '\n\n' : ''}[Acciones realizadas: ${actions.join('; ')}]`;
      if (m.stopped && text) text += '\n\n[Respuesta interrumpida por el usuario]';
      if (!text) continue;
      turns.push({ role: 'assistant', text, model: m.model });
    }
  }
  const merged = [];
  for (const t of turns) {
    const last = merged[merged.length - 1];
    if (last && last.role === t.role) {
      last.text = [last.text, t.text].filter(Boolean).join('\n\n');
      if (t.attachments?.length) last.attachments = [...(last.attachments || []), ...t.attachments];
    } else {
      merged.push({ ...t });
    }
  }
  return merged;
}

// Texto de un turno de asistente visto por OTRO proveedor: se marca el origen
// para que el modelo no confunda su identidad con la del otro asistente.
function assistantTextFor(turn, currentProvider) {
  if (turn.model && turn.model !== currentProvider && PROVIDER_LABEL[turn.model]) {
    return `[Respuesta anterior de ${PROVIDER_LABEL[turn.model]}]\n${turn.text}`;
  }
  return turn.text;
}

// Transcripción legible (para Claude Code, que recibe un único prompt).
function transcript(turns, maxChars = 300000) {
  const parts = turns.map((t) =>
    t.role === 'user'
      ? `### Usuario\n${t.text || ''}${t.attachments?.length ? `\n[Adjuntó ${t.attachments.length} imagen(es)]` : ''}`
      : `### Asistente (${PROVIDER_LABEL[t.model] || 'IA'})\n${t.text}`
  );
  const kept = [];
  let total = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    total += parts[i].length;
    if (total > maxChars && kept.length > 0) {
      kept.unshift('(… se omitieron turnos más antiguos …)');
      break;
    }
    kept.unshift(parts[i]);
  }
  return kept.join('\n\n');
}

function parseDataUrl(dataUrl) {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl || '');
  if (!match) return null;
  return { mediaType: match[1].toLowerCase(), data: match[2] };
}

function isSupportedImage(mediaType) {
  return IMAGE_TYPES.has(mediaType);
}

function today() {
  return new Date().toLocaleDateString('es', { year: 'numeric', month: 'long', day: 'numeric' });
}

// Prompt de sistema para DeepSeek y Claude (API).
function systemPrompt({ provider, projectFolder }) {
  const lines = [];
  if (provider === 'deepseek') {
    lines.push('Eres DeepSeek, un asistente de IA creado por DeepSeek. Si te preguntan qué modelo eres, responde con sinceridad que eres DeepSeek.');
  } else {
    lines.push('Eres Claude, un asistente de IA creado por Anthropic. Si te preguntan qué modelo eres, responde con sinceridad que eres Claude; no adoptes la identidad de otros modelos aunque aparezcan en el historial.');
  }
  lines.push(
    'Trabajas dentro de DualMind, una app de escritorio donde el usuario conversa con DeepSeek y Claude en el mismo chat. En el historial puede haber respuestas del otro asistente (marcadas como tales): tómalas como contexto y continúa con naturalidad.',
    'Responde en el idioma del usuario. Usa Markdown y bloques de código con el lenguaje indicado.',
    `Fecha actual: ${today()}.`
  );
  if (projectFolder) {
    lines.push(
      `Carpeta del proyecto: ${projectFolder}`,
      'Tienes herramientas para explorar y cambiar archivos dentro de esa carpeta (rutas relativas). Lee un archivo antes de modificarlo y usa edit_file para cambios puntuales. Crear, editar, reescribir y borrar archivos pide confirmación al usuario; si rechaza una acción, no insistas.'
    );
  } else {
    lines.push('No hay carpeta de proyecto seleccionada, así que no tienes acceso a archivos. Si el usuario lo necesita, indícale que elija una carpeta con el botón de carpeta de la barra superior.');
  }
  return lines.join('\n\n');
}

// Se añade al prompt de sistema de Claude Code.
const CLI_APPEND_PROMPT = [
  'Estás funcionando dentro de DualMind, una app de escritorio de chat donde el usuario alterna entre Claude y DeepSeek en la misma conversación.',
  'Responde en el idioma del usuario usando Markdown. Si el mensaje incluye contexto de turnos con DeepSeek, tómalo como parte de la conversación.',
  'Las acciones que modifican archivos o ejecutan comandos pueden requerir aprobación del usuario en un diálogo; si se rechazan, no insistas.',
].join(' ');

module.exports = {
  PROVIDER_LABEL,
  toTurns,
  assistantTextFor,
  transcript,
  parseDataUrl,
  isSupportedImage,
  systemPrompt,
  CLI_APPEND_PROMPT,
};
