// Herramientas de archivos que DualMind ofrece a DeepSeek y a Claude (modo API).
// Claude Code (modo CLI) usa sus propias herramientas internas.
const fs = require('fs');
const fileTools = require('./fileTools');

const TOOL_DEFS = [
  {
    name: 'list_files',
    description:
      'Lista archivos y carpetas dentro de la carpeta del proyecto. Usa "." para la raíz. Con recursive=true recorre subcarpetas (omite node_modules, .git, dist, etc.).',
    schema: {
      type: 'object',
      properties: {
        relative_path: { type: 'string', description: 'Ruta relativa a la carpeta del proyecto.' },
        recursive: { type: 'boolean', description: 'Recorrer subcarpetas (máx. 4 niveles).' },
      },
      required: ['relative_path'],
    },
  },
  {
    name: 'read_file',
    description: 'Lee el contenido de un archivo de texto del proyecto.',
    schema: {
      type: 'object',
      properties: { relative_path: { type: 'string', description: 'Ruta relativa del archivo.' } },
      required: ['relative_path'],
    },
  },
  {
    name: 'create_file',
    description: 'Crea un archivo NUEVO con el contenido dado (crea las carpetas intermedias). Falla si el archivo ya existe. Requiere confirmación del usuario.',
    schema: {
      type: 'object',
      properties: {
        relative_path: { type: 'string', description: 'Ruta relativa del archivo a crear.' },
        content: { type: 'string', description: 'Contenido completo del archivo.' },
      },
      required: ['relative_path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description:
      'Reemplaza un fragmento exacto de un archivo existente (old_string -> new_string). Es la forma preferida de hacer cambios. old_string debe ser único en el archivo salvo que uses replace_all. Requiere confirmación del usuario.',
    schema: {
      type: 'object',
      properties: {
        relative_path: { type: 'string', description: 'Ruta relativa del archivo.' },
        old_string: { type: 'string', description: 'Texto exacto a reemplazar (con su indentación).' },
        new_string: { type: 'string', description: 'Texto nuevo.' },
        replace_all: { type: 'boolean', description: 'Reemplazar todas las apariciones.' },
      },
      required: ['relative_path', 'old_string', 'new_string'],
    },
  },
  {
    name: 'modify_file',
    description: 'Reescribe por completo un archivo existente. Úsalo solo para reescrituras grandes; para cambios puntuales usa edit_file. Requiere confirmación del usuario.',
    schema: {
      type: 'object',
      properties: {
        relative_path: { type: 'string', description: 'Ruta relativa del archivo.' },
        new_content: { type: 'string', description: 'Contenido completo nuevo.' },
      },
      required: ['relative_path', 'new_content'],
    },
  },
  {
    name: 'delete_file',
    description: 'Borra un archivo (o una carpeta vacía) del proyecto. Requiere confirmación del usuario.',
    schema: {
      type: 'object',
      properties: { relative_path: { type: 'string', description: 'Ruta relativa del archivo.' } },
      required: ['relative_path'],
    },
  },
];

function openAITools() {
  return TOOL_DEFS.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.schema },
  }));
}

function anthropicTools() {
  // eager_input_streaming: el contenido de archivos grandes llega en streaming
  // en vez de en un solo bloque al final; por eso validamos cada input abajo.
  return TOOL_DEFS.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.schema,
    eager_input_streaming: true,
  }));
}

// Valida el input contra el esquema (tipos y campos requeridos).
function validateArgs(name, args) {
  const def = TOOL_DEFS.find((t) => t.name === name);
  if (!def) return `Herramienta desconocida: ${name}`;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'Los argumentos deben ser un objeto JSON.';
  for (const key of def.schema.required) {
    if (typeof args[key] !== 'string') return `Falta el argumento "${key}" (texto).`;
  }
  for (const [key, spec] of Object.entries(def.schema.properties)) {
    if (args[key] === undefined) continue;
    if (spec.type === 'string' && typeof args[key] !== 'string') return `"${key}" debe ser texto.`;
    if (spec.type === 'boolean' && typeof args[key] !== 'boolean') return `"${key}" debe ser booleano.`;
  }
  return null;
}

const REJECTED = 'El usuario rechazó esta acción. No la repitas salvo que te lo pida; pregúntale cómo quiere continuar.';

// Ejecuta una herramienta. Devuelve { content, isError, meta }.
// ctx = { projectFolder, requestApproval(details) -> Promise<boolean> }
async function executeTool(name, args, ctx) {
  const invalid = validateArgs(name, args);
  if (invalid) {
    return { isError: true, content: JSON.stringify({ INVALID_JSON: invalid, received: args }) };
  }
  const base = ctx.projectFolder;
  if (!base) {
    return { isError: true, content: 'No hay carpeta de proyecto seleccionada. Pide al usuario que elija una.' };
  }

  try {
    switch (name) {
      case 'list_files':
        return { isError: false, content: await fileTools.listFiles(base, args.relative_path, !!args.recursive) };

      case 'read_file': {
        const absolute = await fileTools.resolveSafe(base, args.relative_path);
        return {
          isError: false,
          content: await fileTools.readFile(base, args.relative_path),
          meta: { path: absolute, action: 'read' },
        };
      }

      case 'create_file': {
        const absolute = await fileTools.resolveSafe(base, args.relative_path);
        if (fs.existsSync(absolute)) {
          return { isError: true, content: `Error en create_file: El archivo ya existe: ${args.relative_path}. Usa edit_file o modify_file para cambiarlo.` };
        }
        const approved = await ctx.requestApproval({
          toolName: name,
          title: 'Crear archivo',
          path: absolute,
          relPath: fileTools.relativeLabel(base, absolute),
          preview: { type: 'content', text: args.content || '' },
        });
        if (!approved) return { isError: false, content: REJECTED, meta: { rejected: true } };
        const res = await fileTools.createFile(base, args.relative_path, args.content);
        return { isError: false, content: res.message, meta: { path: res.absolute, action: 'create' } };
      }

      case 'edit_file': {
        const plan = await fileTools.planEdit(base, args.relative_path, args.old_string, args.new_string, !!args.replace_all);
        const approved = await ctx.requestApproval({
          toolName: name,
          title: 'Editar archivo',
          path: plan.absolute,
          relPath: fileTools.relativeLabel(base, plan.absolute),
          preview: { type: 'diff', before: plan.current, after: plan.updated },
        });
        if (!approved) return { isError: false, content: REJECTED, meta: { rejected: true } };
        const res = await fileTools.applyEdit(base, plan);
        return { isError: false, content: res.message, meta: { path: res.absolute, action: 'edit' } };
      }

      case 'modify_file': {
        const absolute = await fileTools.resolveSafe(base, args.relative_path);
        const before = await fileTools.readCurrentForPreview(absolute);
        const approved = await ctx.requestApproval({
          toolName: name,
          title: 'Reescribir archivo',
          path: absolute,
          relPath: fileTools.relativeLabel(base, absolute),
          preview: before === null
            ? { type: 'content', text: args.new_content }
            : { type: 'diff', before, after: args.new_content },
        });
        if (!approved) return { isError: false, content: REJECTED, meta: { rejected: true } };
        const res = await fileTools.modifyFile(base, args.relative_path, args.new_content);
        return { isError: false, content: res.message, meta: { path: res.absolute, action: 'edit' } };
      }

      case 'delete_file': {
        const plan = await fileTools.planDelete(base, args.relative_path);
        const approved = await ctx.requestApproval({
          toolName: name,
          title: plan.isDirectory ? 'Eliminar carpeta vacía' : 'Eliminar archivo',
          path: plan.absolute,
          relPath: fileTools.relativeLabel(base, plan.absolute),
          preview: { type: 'delete', size: plan.isDirectory ? null : fileTools.formatSize(plan.size) },
          danger: true,
        });
        if (!approved) return { isError: false, content: REJECTED, meta: { rejected: true } };
        const res = await fileTools.deleteFile(base, plan);
        return { isError: false, content: res.message, meta: { path: res.absolute, action: 'delete' } };
      }

      default:
        return { isError: true, content: `Herramienta desconocida: ${name}` };
    }
  } catch (err) {
    return { isError: true, content: `Error en ${name}: ${err.message}` };
  }
}

module.exports = { TOOL_DEFS, openAITools, anthropicTools, executeTool };
