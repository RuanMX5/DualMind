// Preparación de imágenes adjuntas: valida el tipo y reduce las grandes para
// no inflar las conversaciones ni superar los límites de las APIs.
const SUPPORTED = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_EDGE = 1568;
const MAX_BYTES = 3.5 * 1024 * 1024;
export const MAX_ATTACHMENTS = 8;

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo leer la imagen'));
    img.src = src;
  });
}

function dataUrlBytes(dataUrl) {
  const comma = dataUrl.indexOf(',');
  return Math.floor(((dataUrl.length - comma - 1) * 3) / 4);
}

export async function prepareImage(file) {
  if (!SUPPORTED.has(file.type)) {
    throw new Error(`Formato no soportado: ${file.name || file.type}. Usa PNG, JPG, GIF o WebP.`);
  }
  let dataUrl = await readAsDataUrl(file);
  let type = file.type;
  if (type !== 'image/gif') {
    const img = await loadImage(dataUrl);
    const edge = Math.max(img.naturalWidth, img.naturalHeight);
    if (edge > MAX_EDGE || dataUrlBytes(dataUrl) > MAX_BYTES) {
      const scale = Math.min(1, MAX_EDGE / edge);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = type === 'image/png' ? canvas.toDataURL('image/png') : null;
      if (png && dataUrlBytes(png) <= MAX_BYTES) {
        dataUrl = png;
      } else {
        dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        type = 'image/jpeg';
      }
    }
  } else if (dataUrlBytes(dataUrl) > MAX_BYTES) {
    throw new Error(`El GIF ${file.name || ''} es demasiado grande (máx. 3,5 MB).`);
  }
  return {
    id: Math.random().toString(36).slice(2),
    name: file.name || 'imagen',
    type,
    size: dataUrlBytes(dataUrl),
    dataUrl,
  };
}
