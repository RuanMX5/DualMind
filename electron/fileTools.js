// Operaciones de archivos confinadas a la carpeta de proyecto (sandbox).
// Toda ruta se resuelve contra la carpeta elegida y se rechaza si sale de ella
// (.., rutas absolutas ajenas o enlaces simbólicos que apunten fuera).
const fs = require('fs/promises');
const path = require('path');

const MAX_READ_BYTES = 400 * 1024;
const MAX_LIST_ENTRIES = 400;
const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'release', '.next', '.nuxt',
  '__pycache__', '.venv', 'venv', '.cache', '.idea', 'coverage', 'target',
]);

function isInside(base, target) {
  const rel = path.relative(base, target);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// realpath del ancestro existente más cercano (la ruta puede no existir aún).
async function realpathOfExisting(target) {
  let current = target;
  const rest = [];
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return path.join(real, ...rest.reverse());
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
      const parent = path.dirname(current);
      if (parent === current) return target;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

async function resolveSafe(baseDir, relativePath) {
  if (!baseDir) throw new Error('No hay carpeta de proyecto seleccionada.');
  const base = path.resolve(baseDir);
  const input = typeof relativePath === 'string' && relativePath.trim() ? relativePath.trim() : '.';
  const target = path.resolve(base, input);
  if (!isInside(base, target)) {
    throw new Error(`Ruta fuera de la carpeta del proyecto: ${input}`);
  }
  const realBase = await fs.realpath(base);
  const realTarget = await realpathOfExisting(target);
  if (!isInside(realBase, realTarget)) {
    throw new Error(`La ruta apunta fuera de la carpeta del proyecto: ${input}`);
  }
  return target;
}

function relativeLabel(baseDir, absolute) {
  return path.relative(path.resolve(baseDir), absolute).split(path.sep).join('/') || '.';
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function looksBinary(buffer) {
  const len = Math.min(buffer.length, 8000);
  for (let i = 0; i < len; i++) if (buffer[i] === 0) return true;
  return false;
}

async function listFiles(baseDir, relativePath = '.', recursive = false) {
  const absolute = await resolveSafe(baseDir, relativePath);
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat) throw new Error(`No existe: ${relativePath}`);
  if (!stat.isDirectory()) throw new Error(`No es una carpeta: ${relativePath}`);

  const lines = [];
  let truncated = false;
  async function walk(dirAbs, depth) {
    let entries = await fs.readdir(dirAbs, { withFileTypes: true });
    entries = entries.sort((a, b) =>
      a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1
    );
    for (const entry of entries) {
      if (lines.length >= MAX_LIST_ENTRIES) {
        truncated = true;
        return;
      }
      const full = path.join(dirAbs, entry.name);
      const label = relativeLabel(baseDir, full);
      if (entry.isDirectory()) {
        const skip = IGNORED_DIRS.has(entry.name);
        lines.push(`[DIR]  ${label}/${skip && recursive ? '  (omitida)' : ''}`);
        if (recursive && !skip && depth < 4) await walk(full, depth + 1);
      } else {
        const size = await fs.stat(full).then((s) => s.size).catch(() => null);
        lines.push(`[FILE] ${label}${size !== null ? `  (${formatSize(size)})` : ''}`);
      }
    }
  }
  await walk(absolute, 0);
  if (lines.length === 0) return '(carpeta vacía)';
  if (truncated) lines.push(`… (lista truncada a ${MAX_LIST_ENTRIES} entradas)`);
  return lines.join('\n');
}

async function readFile(baseDir, relativePath) {
  const absolute = await resolveSafe(baseDir, relativePath);
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat) throw new Error(`El archivo no existe: ${relativePath}`);
  if (stat.isDirectory()) throw new Error(`Es una carpeta, usa list_files: ${relativePath}`);
  const handle = await fs.open(absolute, 'r');
  try {
    const length = Math.min(stat.size, MAX_READ_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, 0);
    if (looksBinary(buffer)) return `(archivo binario de ${formatSize(stat.size)}; no se puede mostrar como texto)`;
    let text = buffer.toString('utf-8');
    if (stat.size > MAX_READ_BYTES) {
      text += `\n\n… (archivo truncado: se muestran ${formatSize(MAX_READ_BYTES)} de ${formatSize(stat.size)})`;
    }
    return text.length > 0 ? text : '(archivo vacío)';
  } finally {
    await handle.close();
  }
}

// Lee el contenido actual (si es texto razonable) para mostrar diffs.
async function readCurrentForPreview(absolute) {
  try {
    const stat = await fs.stat(absolute);
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) return null;
    const buffer = await fs.readFile(absolute);
    if (looksBinary(buffer)) return null;
    return buffer.toString('utf-8');
  } catch {
    return null;
  }
}

async function createFile(baseDir, relativePath, content = '') {
  const absolute = await resolveSafe(baseDir, relativePath);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  try {
    await fs.writeFile(absolute, content, { encoding: 'utf-8', flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') {
      throw new Error(`El archivo ya existe: ${relativePath}. Usa edit_file o modify_file para cambiarlo.`);
    }
    throw err;
  }
  return { absolute, message: `Archivo creado: ${relativeLabel(baseDir, absolute)}` };
}

async function modifyFile(baseDir, relativePath, newContent) {
  const absolute = await resolveSafe(baseDir, relativePath);
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat) throw new Error(`El archivo no existe: ${relativePath}. Usa create_file para crearlo.`);
  if (!stat.isFile()) throw new Error(`No es un archivo: ${relativePath}`);
  await fs.writeFile(absolute, newContent, 'utf-8');
  return { absolute, message: `Archivo reescrito: ${relativeLabel(baseDir, absolute)}` };
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = haystack.indexOf(needle);
  while (pos !== -1) {
    count++;
    pos = haystack.indexOf(needle, pos + needle.length);
  }
  return count;
}

// Prepara un reemplazo exacto sin escribirlo (para validar antes de pedir permiso).
async function planEdit(baseDir, relativePath, oldString, newString, replaceAll = false) {
  const absolute = await resolveSafe(baseDir, relativePath);
  const current = await readCurrentForPreview(absolute);
  if (current === null) throw new Error(`No se puede editar (no existe, es binario o es demasiado grande): ${relativePath}`);
  if (!oldString) throw new Error('old_string no puede estar vacío.');
  // Tolera finales de línea CRLF cuando el modelo envía LF.
  let oldS = oldString;
  let newS = newString;
  if (!current.includes(oldS) && current.includes('\r\n') && !oldS.includes('\r\n')) {
    oldS = oldS.replace(/\n/g, '\r\n');
    newS = newS.replace(/\r?\n/g, '\r\n');
  }
  const count = countOccurrences(current, oldS);
  if (count === 0) throw new Error(`No se encontró el texto a reemplazar en ${relativePath}. Lee el archivo y copia el fragmento exacto.`);
  if (count > 1 && !replaceAll) {
    throw new Error(`El texto aparece ${count} veces en ${relativePath}. Incluye más contexto para que sea único o usa replace_all.`);
  }
  const updated = replaceAll ? current.split(oldS).join(newS) : current.replace(oldS, () => newS);
  return { absolute, current, updated, count };
}

async function applyEdit(baseDir, plan) {
  await fs.writeFile(plan.absolute, plan.updated, 'utf-8');
  const n = plan.count > 1 ? ` (${plan.count} reemplazos)` : '';
  return { absolute: plan.absolute, message: `Archivo editado: ${relativeLabel(baseDir, plan.absolute)}${n}` };
}

// Valida un borrado sin ejecutarlo (para no pedir permiso por algo que fallará).
async function planDelete(baseDir, relativePath) {
  const absolute = await resolveSafe(baseDir, relativePath);
  if (path.resolve(absolute) === path.resolve(baseDir)) {
    throw new Error('No se puede borrar la carpeta raíz del proyecto.');
  }
  const stat = await fs.lstat(absolute).catch(() => null);
  if (!stat) throw new Error(`No existe: ${relativePath}`);
  if (stat.isDirectory()) {
    const entries = await fs.readdir(absolute);
    if (entries.length > 0) throw new Error(`La carpeta no está vacía: ${relativePath}. Solo se pueden borrar archivos o carpetas vacías.`);
  }
  return { absolute, isDirectory: stat.isDirectory(), size: stat.size };
}

async function deleteFile(baseDir, plan) {
  if (plan.isDirectory) await fs.rmdir(plan.absolute);
  else await fs.unlink(plan.absolute);
  return { absolute: plan.absolute, message: `Eliminado: ${relativeLabel(baseDir, plan.absolute)}` };
}

module.exports = {
  resolveSafe,
  relativeLabel,
  readCurrentForPreview,
  listFiles,
  readFile,
  createFile,
  modifyFile,
  planEdit,
  applyEdit,
  planDelete,
  deleteFile,
  formatSize,
};
