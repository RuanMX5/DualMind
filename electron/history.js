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
      const target = input.file_path || input.relative_path || input.path || input.source || input.command || input.pattern || input.query || input.url || input.action || '';
      const status = b.isError ? ' (error)' : b.meta?.rejected ? ' (rechazado por el usuario)' : '';
      return `${b.toolName}${target ? ' ' + String(target).slice(0, 160) : ''}${status}`;
    })
    .slice(-30);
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
// tools: nombres de las herramientas disponibles ([] = sin herramientas).
function systemPrompt({ provider, projectFolder, cwd, tools = [], vision = true, shellLabel = '' }) {
  const has = (n) => tools.includes(n);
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
  if (!vision) lines.push('Este modelo no puede ver imágenes. Si el usuario necesita analizar una imagen o la pantalla, sugiérele cambiar a DeepSeek Flash o a Claude.');
  if (tools.length === 0) return lines.join('\n\n');

  const env = [
    '## Entorno',
    `- Sistema: ${process.platform === 'win32' ? 'Windows' : process.platform} (${process.arch}). Carpeta del usuario: ${require('os').homedir()}`,
    projectFolder
      ? `- Carpeta del proyecto (carpeta de trabajo): ${projectFolder}`
      : `- No hay carpeta de proyecto elegida; la carpeta de trabajo es ${cwd}. Si el usuario habla de "su proyecto", pregúntale la ruta o búscala.`,
    '- Tienes acceso a todo el equipo: las rutas relativas parten de la carpeta de trabajo y puedes usar rutas absolutas de cualquier unidad.',
  ];
  if (has('run_command')) {
    env.push(
      `- run_command usa ${shellLabel || 'PowerShell'}.${/5\.1/.test(shellLabel) ? ' En Windows PowerShell 5.1 no existen && ni ||: encadena con ";" o usa "if ($?) { ... }".' : ''} Python, git, npm y demás se llaman como en una terminal normal.`
    );
  }
  lines.push(env.join('\n'));

  const work = [
    '## Cómo trabajar',
    '- Trabaja de forma autónoma hasta terminar la tarea: no hay límite de pasos. Explora (glob, grep, list_directory), lee lo necesario, haz los cambios y verifica el resultado.',
    '- Lee un archivo antes de editarlo. Usa edit_file para cambios puntuales y write_file para archivos nuevos o reescrituras completas.',
    '- Los resultados grandes llegan por partes: sigue con offset cuando lo necesites.',
  ];
  if (has('run_command')) {
    work.push(
      '- Ejecuta tú mismo lo necesario (instalar dependencias, compilar, ejecutar scripts y tests, lanzar el programa) en lugar de pedírselo al usuario, y revisa la salida.',
      '- Para servidores, juegos o procesos que no terminan solos usa run_command con background=true y después process (output, wait, stop).'
    );
  }
  if (has('web_search')) work.push('- Usa web_search y web_fetch para documentación, errores desconocidos o información reciente.');
  if (has('read_document')) work.push('- Para PDF, Word, Excel o PowerPoint usa read_document.');
  work.push(
    '- Algunas acciones pueden requerir la aprobación del usuario. Si rechaza una, no insistas: pregúntale cómo quiere seguir.',
    '- Al terminar, resume brevemente qué hiciste, cómo lo verificaste y qué queda pendiente.'
  );
  lines.push(work.join('\n'));

  if (has('computer')) {
    lines.push(
      [
        '## Control del PC (herramienta computer)',
        '- Prefiere comandos y archivos cuando basten. Usa computer cuando necesites ver o manejar una interfaz gráfica (probar un juego o una app, usar programas sin línea de comandos).',
        '- Empieza con action="screenshot". Las coordenadas son píxeles de la última captura y tras cada acción recibes una captura nueva: compruébala antes de seguir.',
        '- Para abrir programas puedes usar run_command (Start-Process) o la interfaz; para traer una ventana al frente, focus_window (list_windows muestra las abiertas).',
        '- Usa zoom para leer texto pequeño y wait si algo está cargando.',
        '- DualMind se minimiza mientras controlas el PC: no interactúes con su ventana. El usuario puede detenerte en cualquier momento con Ctrl+Alt+Q.',
      ].join('\n')
    );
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
