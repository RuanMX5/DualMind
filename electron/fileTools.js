const fs = require('fs/promises');
const path = require('path');

function resolveSafe (baseDir, relativePath) {
  if (!baseDir) {
    throw new Error('No hay carpeta de proyecto seleccionada.');
  }
  const target = path.resolve(baseDir, relativePath || '.');
  const normalizedBase = path.resolve(baseDir);
  if (!target.startsWith(normalizedBase)) {
    throw new Error('Ruta fuera del proyecto.');
  }
  return target;
}

async function listFiles (baseDir, relativePath = '.') {
  const absolute = resolveSafe(baseDir, relativePath);
  const entries = await fs.readdir(absolute, { withFileTypes: true });
  const result = entries.map(entry => ({
    name: entry.name,
    type: entry.isDirectory() ? 'directory' : 'file'
  }));
  if (result.length === 0) {
    return '(carpeta vacía)';
  }
  return result
    .map(item => `${item.type === 'directory' ? '[DIR]' : '[FILE]'} ${item.name}`)
    .join('\n');
}

async function readFile (baseDir, relativePath) {
  if (!relativePath) {
    throw new Error('Se requiere la ruta del archivo.');
  }
  const absolute = resolveSafe(baseDir, relativePath);
  const content = await fs.readFile(absolute, 'utf-8');
  // FIX: evitar devolver string vacío que rompería la API de Anthropic
  // (messages.X: user messages must have non-empty content)
  if (content.length === 0) {
    return '(archivo vacío)';
  }
  return content;
}

async function createFile (baseDir, relativePath, content = '') {
  if (!relativePath) {
    throw new Error('Se requiere la ruta del archivo.');
  }
  const absolute = resolveSafe(baseDir, relativePath);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  try {
    await fs.access(absolute);
    throw new Error('El archivo ya existe. Usa modify_file para sobrescribirlo.');
  } catch (error) {
    if (error.code !== 'ENOENT') {
      if (error.message.includes('ya existe')) {
        throw error;
      }
    }
  }
  await fs.writeFile(absolute, content, 'utf-8');
  return `Archivo creado: ${relativePath}`;
}

async function modifyFile (baseDir, relativePath, newContent) {
  if (!relativePath) {
    throw new Error('Se requiere la ruta del archivo.');
  }
  if (typeof newContent !== 'string') {
    throw new Error('Se requiere el nuevo contenido del archivo.');
  }
  const absolute = resolveSafe(baseDir, relativePath);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, newContent, 'utf-8');
  return `Archivo modificado: ${relativePath}`;
}

async function deleteFile (baseDir, relativePath) {
  if (!relativePath) {
    throw new Error('Se requiere la ruta del archivo.');
  }
  const absolute = resolveSafe(baseDir, relativePath);
  await fs.rm(absolute, { recursive: true, force: true });
  return `Archivo eliminado: ${relativePath}`;
}

module.exports = {
  listFiles,
  readFile,
  createFile,
  modifyFile,
  deleteFile,
  resolveSafe
};
