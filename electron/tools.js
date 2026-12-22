// Herramientas que DualMind ofrece a DeepSeek y a Claude (modo API): archivos
// en todo el equipo, búsqueda, comandos, procesos en segundo plano, web,
// documentos y control del PC. Claude Code (modo CLI) usa las suyas propias.
const path = require('path');
const fileTools = require('./fileTools');
const shell = require('./shell');
const web = require('./web');
const computer = require('./computer');

const P = {
  str: (description) => ({ type: 'string', description }),
  int: (description) => ({ type: 'integer', description }),
  bool: (description) => ({ type: 'boolean', description }),
  enum: (values, description) => ({ type: 'string', enum: values, description }),
};

const TOOL_DEFS = [
  {
    name: 'list_directory',
    group: 'files',
    description:
      'Lista el contenido de una carpeta (cualquier carpeta del equipo). depth>1 recorre subcarpetas (node_modules, .git y similares se listan pero no se recorren). Si hay muchas entradas, devuelve una página: sigue con offset.',
    schema: {
      type: 'object',
      properties: {
        path: P.str('Carpeta (absoluta o relativa a la carpeta de trabajo). Por defecto, la carpeta de trabajo.'),
        depth: P.int('Niveles a recorrer. 1 = solo el contenido directo (por defecto).'),
        offset: P.int('Entradas a saltar (paginación).'),
        limit: P.int('Máximo de entradas a devolver (por defecto 500).'),
      },
      required: [],
    },
  },
  {
    name: 'read_file',
    group: 'files',
    description:
      'Lee un archivo de texto. Los archivos grandes se leen por partes: la respuesta indica el rango de líneas y el offset para continuar. También abre imágenes (png, jpg, gif, webp, bmp) para que las veas, si tu modelo tiene visión. Para PDF, Word, Excel o PowerPoint usa read_document.',
    schema: {
      type: 'object',
      properties: {
        path: P.str('Ruta del archivo (absoluta o relativa a la carpeta de trabajo).'),
        offset: P.int('Primera línea a leer (empieza en 1).'),
        limit: P.int('Número de líneas a leer (por defecto 2000).'),
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    group: 'files',
    description:
      'Crea un archivo o lo sobrescribe por completo con el contenido dado (crea las carpetas intermedias y conserva la codificación del archivo existente). Para cambios puntuales en archivos existentes usa edit_file.',
    schema: {
      type: 'object',
      properties: {
        path: P.str('Ruta del archivo.'),
        content: P.str('Contenido completo del archivo.'),
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    group: 'files',
    description:
      'Reemplaza un fragmento exacto de un archivo (old_string -> new_string). Es la forma preferida de modificar archivos. old_string debe copiarse exactamente (con su indentación) y ser único en el archivo, salvo que uses replace_all. Lee el archivo antes de editarlo.',
    schema: {
      type: 'object',
      properties: {
        path: P.str('Ruta del archivo.'),
        old_string: P.str('Texto exacto a reemplazar.'),
        new_string: P.str('Texto nuevo.'),
        replace_all: P.bool('Reemplazar todas las apariciones.'),
      },
      required: ['path', 'old_string', 'new_string'],
    },
  },
  {
    name: 'delete_path',
    group: 'files',
    description:
      'Elimina un archivo o una carpeta enviándolo a la Papelera de reciclaje (se puede recuperar). Para carpetas con contenido usa recursive=true. permanent=true borra sin pasar por la Papelera.',
    schema: {
      type: 'object',
      properties: {
        path: P.str('Archivo o carpeta a eliminar.'),
        recursive: P.bool('Necesario para carpetas que no están vacías.'),
        permanent: P.bool('Borrar definitivamente (sin Papelera).'),
      },
      required: ['path'],
    },
  },
  {
    name: 'move_path',
    group: 'files',
    description: 'Mueve o renombra un archivo o carpeta. destination es la ruta final completa (no la carpeta contenedora).',
    schema: {
      type: 'object',
      properties: {
        source: P.str('Ruta de origen.'),
        destination: P.str('Ruta final.'),
        overwrite: P.bool('Reemplazar el destino si ya existe.'),
      },
      required: ['source', 'destination'],
    },
  },
  {
    name: 'copy_path',
    group: 'files',
    description: 'Copia un archivo o una carpeta completa. destination es la ruta final completa.',
    schema: {
      type: 'object',
      properties: {
        source: P.str('Ruta de origen.'),
        destination: P.str('Ruta final de la copia.'),
        overwrite: P.bool('Reemplazar el destino si ya existe.'),
      },
      required: ['source', 'destination'],
    },
  },
  {
    name: 'make_directory',
    group: 'files',
    description: 'Crea una carpeta (y las intermedias que falten).',
    schema: { type: 'object', properties: { path: P.str('Carpeta a crear.') }, required: ['path'] },
  },
  {
    name: 'glob',
    group: 'files',
    description:
      'Busca archivos por patrón de nombre, p. ej. "**/*.py", "src/**/*.{js,jsx}" o "*.json" (sin "/" busca en todas las subcarpetas). Devuelve rutas ordenadas por fecha de modificación (más recientes primero).',
    schema: {
      type: 'object',
      properties: {
        pattern: P.str('Patrón glob.'),
        path: P.str('Carpeta donde buscar (por defecto, la carpeta de trabajo).'),
        offset: P.int('Resultados a saltar (paginación).'),
        limit: P.int('Máximo de resultados (por defecto 250).'),
        include_ignored: P.bool('Incluir node_modules, .git y carpetas similares.'),
      },
      required: ['pattern'],
    },
  },
  {
    name: 'grep',
    group: 'files',
    description:
      'Busca texto con una expresión regular (sintaxis de JavaScript) dentro de los archivos de una carpeta o de un archivo. Ideal para encontrar definiciones, usos o rutas en proyectos grandes.',
    schema: {
      type: 'object',
      properties: {
        pattern: P.str('Expresión regular a buscar.'),
        path: P.str('Carpeta o archivo donde buscar (por defecto, la carpeta de trabajo).'),
        glob: P.str('Filtrar archivos por patrón, p. ej. "*.py" o "**/*.{ts,tsx}".'),
        ignore_case: P.bool('Ignorar mayúsculas/minúsculas.'),
        output_mode: P.enum(['content', 'files', 'count'], 'content = líneas coincidentes (por defecto), files = solo rutas, count = recuento por archivo.'),
        context: P.int('Líneas de contexto antes y después de cada coincidencia (modo content).'),
        offset: P.int('Resultados a saltar (paginación).'),
        limit: P.int('Máximo de resultados (por defecto 250).'),
        include_ignored: P.bool('Incluir node_modules, .git y carpetas similares.'),
      },
      required: ['pattern'],
    },
  },
  {
    name: 'run_command',
    group: 'commands',
    description:
      'Ejecuta un comando o script en el shell del equipo (PowerShell en Windows): Python, npm, git, compiladores, tests, instaladores, lanzar programas, etc. Devuelve la salida y el código de salida. Por defecto espera hasta 10 minutos (timeout_seconds; 0 = sin límite). Para servidores, juegos o procesos largos usa background=true y luego la herramienta process. El comando no puede pedir datos por teclado (stdin cerrado): usa opciones no interactivas.',
    schema: {
      type: 'object',
      properties: {
        command: P.str('Comando o script completo (puede tener varias líneas).'),
        cwd: P.str('Carpeta donde ejecutarlo (por defecto, la carpeta de trabajo).'),
        timeout_seconds: P.int('Tiempo máximo de espera en segundos (por defecto 600; 0 = sin límite).'),
        background: P.bool('Dejarlo corriendo en segundo plano y devolver su id.'),
        wait_seconds: P.int('Con background: segundos a esperar para capturar la salida inicial (por defecto 5).'),
        description: P.str('Qué hace el comando, en pocas palabras (se muestra al usuario).'),
      },
      required: ['command'],
    },
  },
  {
    name: 'process',
    group: 'commands',
    description:
      'Gestiona los procesos lanzados con run_command en segundo plano: list (ver todos), output (salida nueva desde la última lectura; con seconds espera a que llegue), wait (espera a que termine o produzca salida, seconds), stop (detenerlo) e input (enviarle texto por su entrada estándar).',
    schema: {
      type: 'object',
      properties: {
        action: P.enum(['list', 'output', 'wait', 'stop', 'input'], 'Qué hacer.'),
        id: P.str('Id del proceso (p. ej. "p1").'),
        seconds: P.int('Para output/wait: segundos máximos de espera.'),
        text: P.str('Para input: texto a enviar (incluye \\n para Enter).'),
        all: P.bool('Para output: devolver toda la salida guardada, no solo la nueva.'),
      },
      required: ['action'],
    },
  },
  {
    name: 'web_search',
    group: 'web',
    description:
      'Busca en internet (motor de DeepSeek) y devuelve títulos, enlaces y resúmenes. Admite operadores como site:, -site:, lang:, after: y before:. Úsalo para documentación, errores, versiones o información reciente.',
    schema: {
      type: 'object',
      properties: {
        query: P.str('Consulta de búsqueda.'),
        count: P.int('Número de resultados (1-50, por defecto 8).'),
      },
      required: ['query'],
    },
  },
  {
    name: 'web_fetch',
    group: 'web',
    description: 'Lee una página web y devuelve su contenido en Markdown. Para páginas largas sigue con offset.',
    schema: {
      type: 'object',
      properties: {
        url: P.str('URL completa (http o https).'),
        offset: P.int('Carácter desde el que continuar (páginas largas).'),
      },
      required: ['url'],
    },
  },
  {
    name: 'read_document',
    group: 'documents',
    description: 'Lee documentos (PDF; con DeepSeek también Word, Excel, PowerPoint, EPUB u OpenDocument): el documento se procesa y te llega su contenido.',
    schema: { type: 'object', properties: { path: P.str('Ruta del documento.') }, required: ['path'] },
  },
  {
    name: 'computer',
    group: 'computer',
    description:
      'Ve la pantalla y controla el ratón y el teclado del PC del usuario. Empieza con action="screenshot". Las coordenadas x,y son píxeles de la ÚLTIMA captura. Tras cada acción recibes una captura nueva. Acciones: screenshot, zoom (ampliar una zona x,y,width,height de la captura para leer detalles), click, double_click, triple_click, right_click, middle_click, mouse_move, mouse_down, mouse_up, drag (x,y -> end_x,end_y), scroll (direction up/down/left/right, amount), type (text), key (keys: "enter", "ctrl+s", "alt+tab", "win+r"…; repeat), wait (seconds), cursor_position, list_windows, focus_window (window: parte del título, nombre del proceso o #handle).',
    schema: {
      type: 'object',
      properties: {
        action: P.enum(
          ['screenshot', 'zoom', 'click', 'double_click', 'triple_click', 'right_click', 'middle_click', 'mouse_move', 'mouse_down', 'mouse_up', 'drag', 'scroll', 'type', 'key', 'wait', 'cursor_position', 'list_windows', 'focus_window'],
          'Acción a realizar.'
        ),
        x: P.int('Coordenada X en la última captura.'),
        y: P.int('Coordenada Y en la última captura.'),
        end_x: P.int('Para drag: X final.'),
        end_y: P.int('Para drag: Y final.'),
        width: P.int('Para zoom: ancho de la zona.'),
        height: P.int('Para zoom: alto de la zona.'),
        text: P.str('Para type: texto a escribir (\\n = Enter).'),
        keys: P.str('Para key: tecla o combinación, p. ej. "ctrl+shift+t".'),
        repeat: P.int('Para key: veces que se pulsa.'),
        direction: P.enum(['up', 'down', 'left', 'right'], 'Para scroll.'),
        amount: P.int('Para scroll: pasos de rueda (por defecto 3).'),
        seconds: P.int('Para wait: segundos a esperar.'),
        window: P.str('Para focus_window.'),
        button: P.enum(['left', 'right', 'middle'], 'Para mouse_down/mouse_up.'),
        display: P.int('Pantalla a usar (0 = principal).'),
      },
      required: ['action'],
    },
  },
];

const DEF_BY_NAME = new Map(TOOL_DEFS.map((t) => [t.name, t]));

// ctx: { provider, vision, settings, deepseekKey }
function availableTools(ctx) {
  const s = ctx.settings || {};
  return TOOL_DEFS.filter((t) => {
    if (t.group === 'commands') return s.toolCommands !== false;
    if (t.group === 'web') return s.toolWeb !== false && !!ctx.deepseekKey;
    // DeepSeek Flash lee documentos con la API de archivos; Claude, PDF de forma nativa.
    if (t.group === 'documents') return ctx.provider === 'claude' ? true : ctx.vision && !!ctx.deepseekKey;
    if (t.group === 'computer') return s.toolComputer !== false && ctx.vision && process.platform === 'win32';
    return true;
  });
}

function openAITools(ctx) {
  return availableTools(ctx).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
}

function anthropicTools(ctx) {
  // eager_input_streaming: el contenido de archivos grandes llega en streaming;
  // por eso cada input se valida antes de ejecutarlo.
  return availableTools(ctx).map((t) => ({ name: t.name, description: t.description, input_schema: t.schema, eager_input_streaming: true }));
}

// Valida y normaliza los argumentos (acepta números y booleanos como texto).
function normalizeArgs(name, args, allowed) {
  const def = DEF_BY_NAME.get(name);
  if (!def || !allowed.has(name)) return { error: `Herramienta no disponible: ${name}` };
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { error: 'Los argumentos deben ser un objeto JSON.' };
  const out = {};
  for (const [key, spec] of Object.entries(def.schema.properties)) {
    let v = args[key];
    if (v === undefined || v === null) continue;
    if (spec.type === 'integer') {
      if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) v = Number(v);
      if (typeof v !== 'number' || !Number.isFinite(v)) return { error: `"${key}" debe ser un número.` };
      v = Math.trunc(v);
    } else if (spec.type === 'boolean') {
      if (v === 'true') v = true;
      if (v === 'false') v = false;
      if (typeof v !== 'boolean') return { error: `"${key}" debe ser true o false.` };
    } else if (spec.type === 'string') {
      if (typeof v === 'number' || typeof v === 'boolean') v = String(v);
      if (typeof v !== 'string') return { error: `"${key}" debe ser texto.` };
      if (spec.enum && !spec.enum.includes(v)) return { error: `"${key}" debe ser uno de: ${spec.enum.join(', ')}.` };
    }
    out[key] = v;
  }
  for (const key of def.schema.required) {
    if (out[key] === undefined) return { error: `Falta el argumento obligatorio "${key}".` };
  }
  return { args: out };
}

const REJECTED = 'El usuario rechazó esta acción. No la repitas salvo que te lo pida; pregúntale cómo quiere continuar.';
const DANGER_RE = /\b(rm\s+-[a-z]*[rf]|del\s+\/[sqf]|Remove-Item|rmdir|rd\s+\/s|format(-volume)?\s|diskpart|git\s+push|git\s+reset\s+--hard|git\s+clean|git\s+checkout\s+--|npm\s+publish|shutdown|Restart-Computer|Stop-Computer|reg\s+delete|Set-ExecutionPolicy|bcdedit|cipher\s+\/w|takeown|icacls)\b/i;

function rel(ctx, absolute) {
  return fileTools.displayPath(ctx.cwd, absolute);
}

async function imageForModel(absolute, mediaType, size) {
  const { nativeImage } = require('electron');
  const fs = require('fs/promises');
  if (mediaType === 'image/png' || mediaType === 'image/jpeg' || mediaType === 'image/bmp') {
    let img = nativeImage.createFromPath(absolute);
    if (!img.isEmpty()) {
      const s = img.getSize();
      const r = Math.min(1, 1568 / Math.max(s.width, s.height));
      if (r < 1) img = img.resize({ width: Math.round(s.width * r), quality: 'best' });
      const thumbImg = img.getSize().width > 440 ? img.resize({ width: 440, quality: 'good' }) : img;
      const usePng = mediaType === 'image/png' && size < 1.5 * 1024 * 1024 && r === 1;
      return {
        image: usePng ? { mediaType: 'image/png', data: img.toPNG().toString('base64') } : { mediaType: 'image/jpeg', data: img.toJPEG(85).toString('base64') },
        thumb: 'data:image/jpeg;base64,' + thumbImg.toJPEG(62).toString('base64'),
        dims: `${s.width}x${s.height}`,
      };
    }
  }
  if (mediaType !== 'image/gif' && mediaType !== 'image/webp') throw new Error('No se pudo decodificar la imagen (formato no compatible con el modelo).');
  if (size > 5 * 1024 * 1024) throw new Error('La imagen es demasiado grande para enviarla al modelo (más de 5 MB). Redúcela o conviértela a JPG con run_command.');
  const data = await fs.readFile(absolute);
  return { image: { mediaType, data: data.toString('base64') }, thumb: null, dims: null };
}

// ===== Ejecución =====
// ctx: { provider, projectFolder, cwd, vision, settings, deepseekKey, signal,
//        requestApproval(details) -> Promise<boolean>, requestId, window,
//        abortRequest(), toolUseId, onProgress(text) }
// Devuelve { content, images?, documents?, isError, meta, costUsd }
async function executeTool(name, rawArgs, ctx) {
  const allowed = new Set(availableTools(ctx).map((t) => t.name));
  const norm = normalizeArgs(name, rawArgs, allowed);
  if (norm.error) return { isError: true, content: JSON.stringify({ INVALID_ARGUMENTS: norm.error, received: rawArgs }) };
  const args = norm.args;
  const cwd = ctx.cwd;
  const resolve = (p) => fileTools.resolvePath(cwd, p);
  const approve = (details) => ctx.requestApproval({ toolName: name, ...details });

  try {
    switch (name) {
      case 'list_directory': {
        const absolute = resolve(args.path);
        return { isError: false, content: await fileTools.listDirectory(absolute, { cwd, depth: args.depth, offset: args.offset, limit: args.limit, signal: ctx.signal }), meta: { path: absolute, action: 'list' } };
      }

      case 'read_file': {
        const absolute = resolve(args.path);
        const r = await fileTools.readFile(absolute, { offset: args.offset, limit: args.limit, signal: ctx.signal });
        if (r.image) {
          if (!ctx.vision) {
            return { isError: false, content: `(Imagen ${path.basename(absolute)} de ${fileTools.formatSize(r.image.size)}. Este modelo no puede ver imágenes: cambia a DeepSeek Flash o Claude para analizarla.)`, meta: { path: absolute, action: 'read' } };
          }
          const img = await imageForModel(absolute, r.image.mediaType, r.image.size);
          return {
            isError: false,
            content: `Imagen ${rel(ctx, absolute)}${img.dims ? ` (${img.dims} px)` : ''}:`,
            images: [img.image],
            meta: { path: absolute, action: 'read', image: img.thumb },
          };
        }
        if (r.document) {
          const hint = allowed.has('read_document') ? 'Usa read_document para leerlo.' : 'Con este modelo no se puede leer directamente; prueba a convertirlo a texto con run_command (por ejemplo con Python) o cambia a DeepSeek Flash.';
          return { isError: false, content: `(${path.basename(absolute)} es un documento de ${fileTools.formatSize(r.size)}. ${hint})`, meta: { path: absolute, action: 'read' } };
        }
        return { isError: false, content: r.text, meta: { path: absolute, action: 'read' } };
      }

      case 'write_file': {
        const absolute = resolve(args.path);
        const before = await fileTools.readCurrentForPreview(absolute);
        const exists = before !== null || require('fs').existsSync(absolute);
        const ok = await approve({
          kind: 'edit',
          title: exists ? 'Sobrescribir archivo' : 'Crear archivo',
          path: absolute,
          relPath: rel(ctx, absolute),
          preview: before !== null ? { type: 'diff', before, after: args.content } : { type: 'content', text: args.content },
        });
        if (!ok) return { isError: false, content: REJECTED, meta: { rejected: true } };
        const res = await fileTools.writeFile(absolute, args.content);
        const lines = args.content ? args.content.replace(/\r?\n$/, '').split('\n').length : 0;
        return { isError: false, content: `${res.created ? 'Archivo creado' : 'Archivo sobrescrito'}: ${absolute} (${lines} líneas).`, meta: { path: absolute, action: res.created ? 'create' : 'edit' } };
      }

      case 'edit_file': {
        const absolute = resolve(args.path);
        const plan = await fileTools.planEdit(absolute, args.old_string, args.new_string, !!args.replace_all);
        const small = plan.size <= fileTools.PREVIEW_MAX_BYTES;
        const ok = await approve({
          kind: 'edit',
          title: 'Editar archivo',
          path: absolute,
          relPath: rel(ctx, absolute),
          preview: small ? { type: 'diff', before: plan.current, after: plan.updated } : { type: 'diff', before: args.old_string, after: args.new_string },
        });
        if (!ok) return { isError: false, content: REJECTED, meta: { rejected: true } };
        await fileTools.applyEdit(plan);
        return { isError: false, content: `Archivo editado: ${absolute}${plan.count > 1 ? ` (${plan.count} reemplazos)` : ''}.`, meta: { path: absolute, action: 'edit' } };
      }

      case 'delete_path': {
        const plan = await fileTools.planDelete(resolve(args.path), !!args.recursive);
        const ok = await approve({
          kind: 'delete',
          title: plan.isDirectory ? 'Eliminar carpeta' : 'Eliminar archivo',
          path: plan.absolute,
          relPath: rel(ctx, plan.absolute),
          preview: { type: 'delete', size: plan.isDirectory ? null : fileTools.formatSize(plan.size), isDirectory: plan.isDirectory, entries: plan.entries, permanent: !!args.permanent },
          danger: !!args.permanent || plan.entries > 0,
        });
        if (!ok) return { isError: false, content: REJECTED, meta: { rejected: true } };
        const res = await fileTools.deletePath(plan, { permanent: !!args.permanent });
        return { isError: false, content: `${res.trashed ? 'Enviado a la Papelera' : 'Eliminado definitivamente'}: ${plan.absolute}`, meta: { path: plan.absolute, action: 'delete' } };
      }

      case 'move_path':
      case 'copy_path': {
        const source = resolve(args.source);
        const destination = resolve(args.destination);
        const plan = await fileTools.planTransfer(source, destination, !!args.overwrite);
        const isMove = name === 'move_path';
        const ok = await approve({
          kind: 'edit',
          title: `${isMove ? 'Mover' : 'Copiar'} ${plan.isDirectory ? 'carpeta' : 'archivo'}`,
          path: source,
          relPath: rel(ctx, source),
          preview: { type: 'transfer', op: isMove ? 'move' : 'copy', from: source, to: destination, overwrite: plan.destinationExists },
          danger: plan.destinationExists,
        });
        if (!ok) return { isError: false, content: REJECTED, meta: { rejected: true } };
        if (isMove) await fileTools.movePath(source, destination, !!args.overwrite);
        else await fileTools.copyPath(source, destination, !!args.overwrite);
        return { isError: false, content: `${isMove ? 'Movido' : 'Copiado'}: ${source} -> ${destination}`, meta: { path: destination, action: isMove ? 'move' : 'copy' } };
      }

      case 'make_directory': {
        const absolute = resolve(args.path);
        const res = await fileTools.makeDirectory(absolute);
        return { isError: false, content: res.existed ? `La carpeta ya existía: ${absolute}` : `Carpeta creada: ${absolute}`, meta: { path: absolute, action: 'mkdir' } };
      }

      case 'glob': {
        const root = resolve(args.path);
        return { isError: false, content: await fileTools.globFiles(root, args.pattern, { offset: args.offset, limit: args.limit, includeIgnored: !!args.include_ignored, signal: ctx.signal }) };
      }

      case 'grep': {
        const root = resolve(args.path);
        const content = await fileTools.grepFiles(root, args.pattern, {
          glob: args.glob,
          ignoreCase: !!args.ignore_case,
          mode: args.output_mode || 'content',
          context: args.context,
          offset: args.offset,
          limit: args.limit,
          includeIgnored: !!args.include_ignored,
          signal: ctx.signal,
        });
        return { isError: false, content };
      }

      case 'run_command': {
        const runCwd = args.cwd ? resolve(args.cwd) : cwd;
        if (!require('fs').existsSync(runCwd)) return { isError: true, content: `La carpeta de ejecución no existe: ${runCwd}` };
        const ok = await approve({
          kind: 'command',
          title: args.background ? 'Ejecutar en segundo plano' : 'Ejecutar comando',
          path: runCwd,
          relPath: runCwd,
          preview: { type: 'command', command: args.command, description: args.description || '', shell: shell.shellInfo().label, cwd: runCwd, background: !!args.background },
          danger: DANGER_RE.test(args.command),
        });
        if (!ok) return { isError: false, content: REJECTED, meta: { rejected: true } };

        if (args.background) {
          const proc = await shell.startBackground({ command: args.command, cwd: runCwd, waitSeconds: args.wait_seconds ?? 5 });
          const initial = shell.forModel(shell.readNew(proc), `bg-${proc.id}`).text;
          return {
            isError: false,
            content: `${shell.statusLine(proc)}\nId: ${proc.id} · log completo: ${proc.logFile}\nSalida inicial:\n${initial || '(sin salida todavía)'}\n\nUsa process con action="output" o "wait" para ver cómo sigue, y action="stop" para detenerlo.`,
            meta: { background: true, processId: proc.id, pid: proc.pid, exitCode: proc.exitCode, cwd: runCwd, logFile: proc.logFile },
          };
        }

        const r = await shell.runCommand({ command: args.command, cwd: runCwd, timeoutSeconds: args.timeout_seconds, signal: ctx.signal, onOutput: ctx.onProgress });
        const out = shell.forModel(r.output);
        const secs = (r.durationMs / 1000).toFixed(1);
        const status = r.timedOut
          ? `[Detenido: superó el tiempo límite de ${Math.round(r.timeoutMs / 1000)} s. Si necesita más tiempo usa timeout_seconds mayor (0 = sin límite) o background=true.]`
          : `[Código de salida ${r.exitCode} · ${secs} s]`;
        // Un código distinto de 0 no es un fallo de la herramienta: el modelo lo ve y decide.
        return {
          isError: false,
          content: `${status}\n${out.text.trim() ? out.text : '(sin salida)'}`,
          meta: { exitCode: r.exitCode, durationMs: r.durationMs, timedOut: r.timedOut, cwd: runCwd, logFile: out.logFile },
        };
      }

      case 'process': {
        if (args.action === 'list') return { isError: false, content: shell.listProcesses() };
        if (!args.id) return { isError: true, content: 'Falta "id" (usa action="list" para ver los procesos).' };
        const proc = shell.getProcess(args.id);
        if (args.action === 'stop') {
          shell.stopProcess(proc);
          await shell.waitForExit(proc, 5, ctx.signal);
          return { isError: false, content: `${shell.statusLine(proc)}\n${shell.forModel(shell.readNew(proc), `bg-${proc.id}`).text}`.trim() };
        }
        if (args.action === 'input') {
          if (typeof args.text !== 'string') return { isError: true, content: 'Falta "text".' };
          shell.sendInput(proc, args.text);
          await shell.waitForOutput(proc, 2, ctx.signal);
          return { isError: false, content: `Texto enviado.\n${shell.statusLine(proc)}\n${shell.forModel(shell.readNew(proc), `bg-${proc.id}`).text}`.trim() };
        }
        const wait = args.seconds ?? (args.action === 'wait' ? 30 : 0);
        await shell.waitForOutput(proc, wait, ctx.signal);
        const text = shell.readNew(proc, !!args.all);
        return { isError: false, content: `${shell.statusLine(proc)}\n${text ? shell.forModel(text, `bg-${proc.id}`).text : '(sin salida nueva)'}` };
      }

      case 'web_search': {
        const r = await web.search(ctx.deepseekKey, args, ctx.signal);
        return { isError: false, content: r.text, meta: { results: r.results.slice(0, 12).map((x) => ({ title: x.title, url: x.url })) }, costUsd: r.costUsd };
      }

      case 'web_fetch': {
        const r = await web.fetchPage(ctx.deepseekKey, args, ctx.signal);
        return { isError: false, content: r.text, meta: { title: r.title, url: args.url }, costUsd: r.costUsd };
      }

      case 'read_document': {
        const absolute = resolve(args.path);
        const stat = await require('fs/promises').stat(absolute).catch(() => null);
        if (!stat?.isFile()) return { isError: true, content: `El documento no existe: ${absolute}` };
        if (ctx.provider === 'claude') {
          if (path.extname(absolute).toLowerCase() !== '.pdf') {
            return { isError: true, content: `Claude solo puede leer PDF de forma nativa. Para ${path.extname(absolute) || 'este formato'} conviértelo a texto con run_command (por ejemplo con Python: python-docx, openpyxl, python-pptx) y lee el resultado.` };
          }
          if (stat.size > 32 * 1024 * 1024) return { isError: true, content: 'El PDF supera 32 MB, el máximo que admite Claude. Divide el documento o extrae su texto con run_command.' };
          const data = await require('fs/promises').readFile(absolute);
          return {
            isError: false,
            content: `PDF ${path.basename(absolute)} (${fileTools.formatSize(stat.size)}):`,
            documents: [{ pdfBase64: data.toString('base64'), name: path.basename(absolute) }],
            meta: { path: absolute, action: 'read' },
          };
        }
        const up = await web.uploadDocument(ctx.deepseekKey, absolute, ctx.signal);
        return {
          isError: false,
          content: `Documento ${path.basename(absolute)} (${fileTools.formatSize(stat.size)}) procesado; su contenido llega en el siguiente mensaje.`,
          documents: [{ fileId: up.fileId, name: path.basename(absolute) }],
          meta: { path: absolute, action: 'read' },
        };
      }

      case 'computer': {
        if (!computer.isActive(ctx.requestId)) computer.begin(ctx.requestId, ctx.window, ctx.abortRequest);
        if (!computer.READ_ONLY.has(args.action)) {
          const ok = await approve({ kind: 'computer', title: 'Controlar el PC', preview: computer.approvalPreview(args), danger: args.action === 'type' || args.action === 'key' });
          if (!ok) return { isError: false, content: REJECTED, meta: { rejected: true } };
        }
        const r = await computer.perform(args, { requestId: ctx.requestId, signal: ctx.signal });
        return {
          isError: false,
          content: r.text,
          images: r.image ? [r.image] : undefined,
          meta: { action: args.action, image: r.thumb || undefined, marker: r.marker || undefined, description: computer.describeAction(args) },
        };
      }

      default:
        return { isError: true, content: `Herramienta desconocida: ${name}` };
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return { isError: true, content: `Error en ${name}: ${err.message}` };
  }
}

// Herramientas que solo leen (sin efectos): se muestran sin pedir permiso.
const READ_ONLY_TOOLS = new Set(['list_directory', 'read_file', 'glob', 'grep', 'web_search', 'web_fetch', 'read_document', 'make_directory', 'process']);

module.exports = { TOOL_DEFS, availableTools, openAITools, anthropicTools, executeTool, READ_ONLY_TOOLS };
