// Operaciones de archivos para las herramientas de los modelos. Tienen acceso
// a todo el equipo: las rutas relativas se resuelven contra la carpeta de
// trabajo (la del proyecto o, si no hay, la carpeta del usuario) y también se
// aceptan rutas absolutas, "~" y variables %ENTORNO%.
// No hay topes fijos de tamaño: los archivos y listados grandes se leen por
// partes (offset/limit) para no desbordar el contexto del modelo.
const fs = require('fs/promises');
const fsSync = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const DEFAULT_READ_LINES = 2000;
const READ_CHUNK_BYTES = 512 * 1024; // máximo por llamada; se continúa con offset
const FULL_READ_BYTES = 32 * 1024 * 1024; // por debajo se lee entero para contar líneas
const LIST_PAGE = 500;
const SEARCH_PAGE = 250;
const MAX_LINE_CHARS = 600; // en resultados de búsqueda
const PREVIEW_MAX_BYTES = 1024 * 1024; // diff completo en la vista previa
const EDIT_MAX_BYTES = 64 * 1024 * 1024;
const GREP_MAX_FILE_BYTES = 64 * 1024 * 1024;

// Carpetas pesadas que no se recorren por defecto (sí se listan).
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', '__pycache__', '.venv', 'venv', '.tox', '.mypy_cache',
  '.pytest_cache', '.next', '.nuxt', '.cache', '.gradle', '.idea', '.vs', 'bower_components',
  '$RECYCLE.BIN', 'System Volume Information',
]);

const IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};
const DOCUMENT_EXT = new Set(['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.epub', '.odt', '.ods', '.odp', '.rtf']);

// ===== Rutas =====
function workDir(projectFolder) {
  return projectFolder || os.homedir();
}

function resolvePath(cwd, input) {
  let s = typeof input === 'string' ? input.trim() : '';
  if (!s) return path.resolve(cwd);
  s = s.replace(/^["']|["']$/g, '');
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(1));
  s = s.replace(/%([A-Za-z_][A-Za-z0-9_()]*)%/g, (m, name) => process.env[name] ?? m);
  s = s.replace(/^\$env:([A-Za-z_][A-Za-z0-9_]*)/i, (m, name) => process.env[name] ?? m);
  return path.resolve(cwd, s);
}

// Ruta corta para mostrar: relativa si está dentro de la carpeta de trabajo.
function displayPath(cwd, absolute) {
  const rel = path.relative(cwd, absolute);
  if (rel === '') return '.';
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  return absolute;
}

function formatSize(bytes) {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function checkAbort(signal) {
  if (signal?.aborted) {
    const err = new Error('Cancelado');
    err.name = 'AbortError';
    throw err;
  }
}

async function statOrNull(p) {
  try {
    return await fs.stat(p);
  } catch {
    return null;
  }
}

// ===== Texto =====
function looksBinary(buffer) {
  const len = Math.min(buffer.length, 8000);
  for (let i = 0; i < len; i++) if (buffer[i] === 0) return true;
  return false;
}

// Decodifica respetando BOM (UTF-8, UTF-16 LE/BE). PowerShell 5 escribe a
// menudo en UTF-16 LE.
function decodeText(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return { text: buffer.slice(2).toString('utf16le'), encoding: 'utf16le' };
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.slice(2));
    swapped.swap16();
    return { text: swapped.toString('utf16le'), encoding: 'utf16be' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return { text: buffer.slice(3).toString('utf-8'), encoding: 'utf8bom' };
  return { text: buffer.toString('utf-8'), encoding: 'utf8' };
}

function encodeText(text, encoding) {
  if (encoding === 'utf16le') return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  if (encoding === 'utf8bom') return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf-8')]);
  if (encoding === 'utf16be') {
    const b = Buffer.from(text, 'utf16le');
    b.swap16();
    return Buffer.concat([Buffer.from([0xfe, 0xff]), b]);
  }
  return Buffer.from(text, 'utf-8');
}

function hasBom(buffer) {
  return (buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff);
}

// Lee un archivo de texto completo (para editar o previsualizar).
async function readText(absolute, maxBytes) {
  const stat = await statOrNull(absolute);
  if (!stat) return null;
  if (!stat.isFile() || stat.size > maxBytes) return null;
  const buffer = await fs.readFile(absolute);
  if (!hasBom(buffer) && looksBinary(buffer)) return null;
  return decodeText(buffer);
}

async function readCurrentForPreview(absolute) {
  const r = await readText(absolute, PREVIEW_MAX_BYTES).catch(() => null);
  return r ? r.text : null;
}

// ===== Listar =====
async function listDirectory(absolute, { cwd, depth = 1, offset = 0, limit = LIST_PAGE, includeHidden = true, signal } = {}) {
  const stat = await statOrNull(absolute);
  if (!stat) throw new Error(`No existe: ${absolute}`);
  if (!stat.isDirectory()) throw new Error(`No es una carpeta: ${absolute}. Usa read_file para leer archivos.`);
  const maxDepth = Math.max(1, Math.min(Number(depth) || 1, 50));
  const start = Math.max(0, Number(offset) || 0);
  const pageSize = Math.max(1, Number(limit) || LIST_PAGE);
  const lines = [];
  let seen = 0;
  let more = false;

  async function walk(dir, level) {
    checkAbort(signal);
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (level === 1) throw err;
      return;
    }
    entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    for (const entry of entries) {
      if (more) return;
      if (!includeHidden && entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      const label = displayPath(absolute, full);
      const isDir = entry.isDirectory();
      const skip = isDir && SKIP_DIRS.has(entry.name);
      if (seen >= start) {
        if (lines.length >= pageSize) {
          more = true;
          return;
        }
        if (isDir) {
          lines.push(`[DIR]  ${label}/${skip && level < maxDepth ? '  (no se recorre; lístala aparte si la necesitas)' : ''}`);
        } else {
          const s = await fs.stat(full).catch(() => null);
          lines.push(`[FILE] ${label}${s ? `  (${formatSize(s.size)})` : ''}`);
        }
      }
      seen++;
      if (isDir && !skip && level < maxDepth) await walk(full, level + 1);
    }
  }
  await walk(absolute, 1);
  const header = `Carpeta: ${absolute}`;
  if (lines.length === 0) return `${header}\n${start > 0 ? '(no hay más entradas)' : '(carpeta vacía)'}`;
  const footer = more ? `\n… hay más entradas: vuelve a llamar con offset=${start + lines.length}` : '';
  return `${header}\n${lines.join('\n')}${footer}`;
}

// ===== Leer =====
async function readLinesStreaming(absolute, from, count, signal) {
  const stream = fsSync.createReadStream(absolute, { encoding: 'utf-8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const out = [];
  let n = 0;
  let bytes = 0;
  let cut = false;
  try {
    for await (const line of rl) {
      n++;
      if (n < from) {
        if (n % 5000 === 0) checkAbort(signal);
        continue;
      }
      if (out.length >= count || bytes + line.length > READ_CHUNK_BYTES) {
        cut = true;
        break;
      }
      out.push(line);
      bytes += line.length + 1;
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  return { lines: out, cut };
}

// Devuelve { text } o { image: { mediaType, data } } o { document: true }.
async function readFile(absolute, { offset = 1, limit = DEFAULT_READ_LINES, signal } = {}) {
  const stat = await statOrNull(absolute);
  if (!stat) throw new Error(`El archivo no existe: ${absolute}`);
  if (stat.isDirectory()) throw new Error(`Es una carpeta: ${absolute}. Usa list_directory.`);
  const ext = path.extname(absolute).toLowerCase();
  if (IMAGE_TYPES[ext]) {
    return { image: { path: absolute, mediaType: IMAGE_TYPES[ext], size: stat.size } };
  }
  if (DOCUMENT_EXT.has(ext)) return { document: true, size: stat.size };

  const from = Math.max(1, Math.floor(Number(offset) || 1));
  const count = Math.max(1, Math.floor(Number(limit) || DEFAULT_READ_LINES));

  // Muestra inicial para detectar binarios y codificación.
  const handle = await fs.open(absolute, 'r');
  let head;
  try {
    head = Buffer.alloc(Math.min(stat.size, 8192));
    await handle.read(head, 0, head.length, 0);
  } finally {
    await handle.close();
  }
  if (!hasBom(head) && looksBinary(head)) {
    return { text: `(archivo binario de ${formatSize(stat.size)}; no se puede mostrar como texto)` };
  }

  if (stat.size <= FULL_READ_BYTES || hasBom(head)) {
    const { text } = decodeText(await fs.readFile(absolute));
    if (text.length === 0) return { text: '(archivo vacío)' };
    const all = text.split(/\r?\n/);
    if (from > all.length) return { text: `(el archivo tiene ${all.length} líneas; offset ${from} está fuera de rango)` };
    const out = [];
    let bytes = 0;
    let i = from - 1;
    for (; i < all.length && out.length < count; i++) {
      if (bytes + all[i].length > READ_CHUNK_BYTES && out.length > 0) break;
      out.push(all[i]);
      bytes += all[i].length + 1;
    }
    const last = from + out.length - 1;
    const partial = from > 1 || last < all.length;
    const header = partial ? `[Líneas ${from}-${last} de ${all.length}. Para seguir leyendo usa offset=${last + 1}]\n` : '';
    return { text: header + out.join('\n') };
  }

  // Archivo muy grande: lectura en streaming sin cargarlo entero.
  const { lines, cut } = await readLinesStreaming(absolute, from, count, signal);
  if (lines.length === 0) return { text: `(no hay líneas a partir de la ${from})` };
  const last = from + lines.length - 1;
  const header = `[Archivo grande (${formatSize(stat.size)}). Líneas ${from}-${last}.${cut ? ` Para seguir leyendo usa offset=${last + 1}.` : ' Fin del archivo.'}]\n`;
  return { text: header + lines.join('\n') };
}

// ===== Escribir y editar =====
async function writeFile(absolute, content) {
  const existing = await statOrNull(absolute);
  if (existing?.isDirectory()) throw new Error(`Es una carpeta: ${absolute}`);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  let encoding = 'utf8';
  if (existing) {
    // Conserva la codificación (BOM) del archivo original.
    const head = Buffer.alloc(3);
    const h = await fs.open(absolute, 'r');
    try {
      await h.read(head, 0, 3, 0);
    } finally {
      await h.close();
    }
    encoding = decodeText(head).encoding;
  }
  await fs.writeFile(absolute, encodeText(String(content ?? ''), encoding));
  return { created: !existing };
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
async function planEdit(absolute, oldString, newString, replaceAll = false) {
  const stat = await statOrNull(absolute);
  if (!stat) throw new Error(`El archivo no existe: ${absolute}. Usa write_file para crearlo.`);
  const current = await readText(absolute, EDIT_MAX_BYTES);
  if (!current) throw new Error(`No se puede editar como texto (binario o mayor de ${formatSize(EDIT_MAX_BYTES)}): ${absolute}`);
  if (typeof oldString !== 'string' || !oldString) throw new Error('old_string no puede estar vacío.');
  const text = current.text;
  // Tolera finales de línea CRLF cuando el modelo envía LF.
  let oldS = oldString;
  let newS = String(newString ?? '');
  if (!text.includes(oldS) && text.includes('\r\n') && !oldS.includes('\r\n')) {
    oldS = oldS.replace(/\n/g, '\r\n');
    newS = newS.replace(/\r?\n/g, '\r\n');
  }
  const count = countOccurrences(text, oldS);
  if (count === 0) throw new Error(`No se encontró el texto a reemplazar en ${absolute}. Lee el archivo y copia el fragmento exacto (con la misma indentación).`);
  if (count > 1 && !replaceAll) {
    throw new Error(`El texto aparece ${count} veces en ${absolute}. Incluye más contexto para que sea único o usa replace_all=true.`);
  }
  const updated = replaceAll ? text.split(oldS).join(newS) : text.replace(oldS, () => newS);
  return { absolute, current: text, updated, count, encoding: current.encoding, size: stat.size };
}

async function applyEdit(plan) {
  await fs.writeFile(plan.absolute, encodeText(plan.updated, plan.encoding));
}

// ===== Borrar, mover, copiar =====
async function planDelete(absolute, recursive) {
  const resolved = path.resolve(absolute);
  if (resolved === path.parse(resolved).root) throw new Error('No se puede borrar la raíz de una unidad.');
  const stat = await fs.lstat(resolved).catch(() => null);
  if (!stat) throw new Error(`No existe: ${resolved}`);
  let entries = 0;
  if (stat.isDirectory()) {
    entries = (await fs.readdir(resolved)).length;
    if (entries > 0 && !recursive) {
      throw new Error(`La carpeta no está vacía (${entries} elementos): ${resolved}. Usa recursive=true para borrarla con todo su contenido.`);
    }
  }
  return { absolute: resolved, isDirectory: stat.isDirectory(), size: stat.size, entries };
}

// Envía a la Papelera de reciclaje (recuperable). Con permanent=true borra del todo.
async function deletePath(plan, { permanent = false } = {}) {
  if (!permanent) {
    const { shell } = require('electron');
    try {
      await shell.trashItem(plan.absolute);
      return { trashed: true };
    } catch (err) {
      throw new Error(`No se pudo enviar a la Papelera (${err.message}). Si quieres borrarlo definitivamente, repite con permanent=true.`);
    }
  }
  await fs.rm(plan.absolute, { recursive: true, force: true });
  return { trashed: false };
}

async function planTransfer(source, destination, overwrite) {
  const src = await fs.lstat(source).catch(() => null);
  if (!src) throw new Error(`No existe el origen: ${source}`);
  const dst = await fs.lstat(destination).catch(() => null);
  if (dst && !overwrite) throw new Error(`El destino ya existe: ${destination}. Usa overwrite=true para reemplazarlo.`);
  if (path.resolve(source).toLowerCase() === path.resolve(destination).toLowerCase()) throw new Error('El origen y el destino son el mismo.');
  return { isDirectory: src.isDirectory(), destinationExists: !!dst };
}

async function movePath(source, destination, overwrite) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  if (overwrite) await fs.rm(destination, { recursive: true, force: true });
  try {
    await fs.rename(source, destination);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    // Entre unidades distintas: copiar y borrar.
    await fs.cp(source, destination, { recursive: true, force: true });
    await fs.rm(source, { recursive: true, force: true });
  }
}

async function copyPath(source, destination, overwrite) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.cp(source, destination, { recursive: true, force: !!overwrite, errorOnExist: !overwrite });
}

async function makeDirectory(absolute) {
  const existed = !!(await statOrNull(absolute));
  await fs.mkdir(absolute, { recursive: true });
  return { existed };
}

// ===== Buscar =====
// Convierte un patrón glob (**, *, ?, {a,b}, [abc]) en RegExp sobre rutas con "/".
function globToRegExp(pattern) {
  let re = '';
  let i = 0;
  let inGroup = 0;
  const p = pattern.replace(/\\/g, '/');
  while (i < p.length) {
    const c = p[i];
    if (c === '*') {
      if (p[i + 1] === '*') {
        const slashAfter = p[i + 2] === '/';
        re += slashAfter ? '(?:.*/)?' : '.*';
        i += slashAfter ? 3 : 2;
        continue;
      }
      re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      inGroup++;
      re += '(?:';
    } else if (c === '}' && inGroup) {
      inGroup--;
      re += ')';
    } else if (c === ',' && inGroup) re += '|';
    else if (c === '[') {
      const end = p.indexOf(']', i);
      if (end === -1) re += '\\[';
      else {
        re += '[' + p.slice(i + 1, end).replace(/^!/, '^') + ']';
        i = end;
      }
    } else re += c.replace(/[.+^$()|\\]/g, '\\$&');
    i++;
  }
  return new RegExp('^' + re + '$', 'i');
}

async function* walkFiles(root, { includeIgnored = false, signal } = {}) {
  const stack = [root];
  let visited = 0;
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (++visited % 500 === 0) checkAbort(signal);
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!includeIgnored && SKIP_DIRS.has(e.name)) continue;
        stack.push(full);
      } else if (e.isFile()) {
        yield full;
      }
    }
  }
}

async function globFiles(root, pattern, { offset = 0, limit = SEARCH_PAGE, includeIgnored = false, signal } = {}) {
  const stat = await statOrNull(root);
  if (!stat?.isDirectory()) throw new Error(`No es una carpeta: ${root}`);
  const pat = String(pattern || '').trim().replace(/\\/g, '/');
  if (!pat) throw new Error('Falta el patrón.');
  // "*.py" sin carpeta se busca en todas las subcarpetas.
  const re = globToRegExp(pat.includes('/') ? pat : `**/${pat}`);
  const matches = [];
  for await (const file of walkFiles(root, { includeIgnored, signal })) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (re.test(rel)) {
      const s = await fs.stat(file).catch(() => null);
      matches.push({ rel, mtime: s?.mtimeMs || 0, size: s?.size });
    }
  }
  matches.sort((a, b) => b.mtime - a.mtime);
  const start = Math.max(0, Number(offset) || 0);
  const page = matches.slice(start, start + Math.max(1, Number(limit) || SEARCH_PAGE));
  if (matches.length === 0) return `Sin coincidencias para "${pat}" en ${root}${includeIgnored ? '' : ' (se omitieron node_modules, .git y similares; usa include_ignored=true para incluirlas)'}.`;
  const lines = page.map((m) => `${m.rel}  (${formatSize(m.size)})`);
  const more = start + page.length < matches.length ? `\n… ${matches.length - start - page.length} más: usa offset=${start + page.length}` : '';
  return `${matches.length} archivo(s) en ${root} (más recientes primero):\n${lines.join('\n')}${more}`;
}

async function grepFiles(root, pattern, opts = {}) {
  const { glob, ignoreCase = false, mode = 'content', context = 0, offset = 0, limit = SEARCH_PAGE, includeIgnored = false, signal } = opts;
  let re;
  try {
    re = new RegExp(pattern, ignoreCase ? 'i' : '');
  } catch (err) {
    throw new Error(`Expresión regular inválida: ${err.message}. Escapa los caracteres especiales o usa texto literal.`);
  }
  const stat = await statOrNull(root);
  if (!stat) throw new Error(`No existe: ${root}`);
  const files = stat.isFile() ? [root] : null;
  const base = stat.isFile() ? path.dirname(root) : root;
  const globRe = glob ? globToRegExp(String(glob).includes('/') ? String(glob) : `**/${glob}`) : null;
  const ctx = Math.max(0, Math.min(Number(context) || 0, 20));
  const start = Math.max(0, Number(offset) || 0);
  const pageSize = Math.max(1, Number(limit) || SEARCH_PAGE);

  const out = [];
  let produced = 0;
  let matchedFiles = 0;
  let totalMatches = 0;
  let more = false;
  const push = (line) => {
    if (produced >= start && out.length < pageSize) out.push(line);
    else if (produced >= start) more = true;
    produced++;
  };

  const iterate = files ? files : walkFiles(base, { includeIgnored, signal });
  for await (const file of iterate) {
    const rel = path.relative(base, file).split(path.sep).join('/') || path.basename(file);
    if (globRe && !globRe.test(rel)) continue;
    const s = await fs.stat(file).catch(() => null);
    if (!s || s.size > GREP_MAX_FILE_BYTES) continue;
    let buffer;
    try {
      buffer = await fs.readFile(file);
    } catch {
      continue;
    }
    if (!hasBom(buffer) && looksBinary(buffer)) continue;
    const lines = decodeText(buffer).text.split(/\r?\n/);
    const hits = [];
    for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) hits.push(i);
    if (hits.length === 0) continue;
    matchedFiles++;
    totalMatches += hits.length;
    if (mode === 'files') push(rel);
    else if (mode === 'count') push(`${rel}: ${hits.length}`);
    else {
      const shown = new Set();
      for (const h of hits) {
        for (let j = Math.max(0, h - ctx); j <= Math.min(lines.length - 1, h + ctx); j++) {
          if (shown.has(j)) continue;
          shown.add(j);
          const t = lines[j].length > MAX_LINE_CHARS ? lines[j].slice(0, MAX_LINE_CHARS) + '…' : lines[j];
          push(`${rel}:${j + 1}${j === h ? ':' : '-'} ${t}`);
        }
      }
    }
    if (more && out.length >= pageSize && mode !== 'count') {
      // Ya hay página completa; seguimos solo para contar si es barato.
      if (matchedFiles > 5000) break;
    }
  }
  if (matchedFiles === 0) {
    return `Sin coincidencias para /${pattern}/ en ${root}${includeIgnored ? '' : ' (se omitieron node_modules, .git y similares; usa include_ignored=true para incluirlas)'}.`;
  }
  const header = `${totalMatches} coincidencia(s) en ${matchedFiles} archivo(s) (carpeta: ${base}):`;
  const footer = more ? `\n… hay más resultados: usa offset=${start + out.length}` : '';
  return `${header}\n${out.join('\n')}${footer}`;
}

module.exports = {
  IMAGE_TYPES,
  DOCUMENT_EXT,
  workDir,
  resolvePath,
  displayPath,
  formatSize,
  readCurrentForPreview,
  listDirectory,
  readFile,
  writeFile,
  planEdit,
  applyEdit,
  planDelete,
  deletePath,
  planTransfer,
  movePath,
  copyPath,
  makeDirectory,
  globFiles,
  grepFiles,
  PREVIEW_MAX_BYTES,
};
