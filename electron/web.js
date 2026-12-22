// Búsqueda web, lectura de páginas y de documentos con los servicios nativos
// de DeepSeek (Search API, Fetch API y Files API). Usan la API key de DeepSeek.
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const BASE_URL = 'https://api.deepseek.com';
// Precio oficial: 0,75 USD por cada 1.000 búsquedas o lecturas correctas.
const SEARCH_COST_USD = 0.75 / 1000;
const FETCH_PAGE_CHARS = 60000;

const DOC_MIME = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.epub': 'application/epub+zip',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.rtf': 'application/rtf',
};

function apiError(err, what) {
  const status = err.response?.status;
  const detail = err.response?.data?.error?.message || err.response?.data?.message || err.message;
  if (status === 401) return new Error(`${what}: la API key de DeepSeek no es válida.`);
  if (status === 402) return new Error(`${what}: la cuenta de DeepSeek no tiene saldo suficiente.`);
  if (status === 403) return new Error(`${what}: la página fue rechazada por la política de seguridad de DeepSeek.`);
  if (status === 404) return new Error(`${what}: no se encontró contenido utilizable.`);
  if (status === 429) return new Error(`${what}: demasiadas peticiones; espera unos segundos y reintenta.`);
  return new Error(`${what} falló${status ? ` (${status})` : ''}: ${detail}`);
}

async function search(apiKey, { query, count = 8 }, signal) {
  if (!apiKey) throw new Error('La búsqueda web necesita la API key de DeepSeek.');
  try {
    const res = await axios.post(
      `${BASE_URL}/v1/tools/search`,
      { query: String(query).slice(0, 10000), count: Math.max(1, Math.min(Number(count) || 8, 50)) },
      { headers: { Authorization: `Bearer ${apiKey}` }, timeout: 60000, signal }
    );
    const results = (res.data?.results || []).map((r) => ({
      title: r.title || r.site_name || r.url,
      url: r.url,
      date: r.date || null,
      site: r.site_name || null,
      text: (r.summary || r.snippet || '').trim(),
    }));
    const text = results.length
      ? results
          .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.date ? ` · ${r.date}` : ''}\n   ${r.text.replace(/\s+/g, ' ').slice(0, 900)}`)
          .join('\n\n')
      : 'Sin resultados.';
    return { text, results, costUsd: results.length ? SEARCH_COST_USD : 0 };
  } catch (err) {
    if (signal?.aborted) throw err;
    throw apiError(err, 'La búsqueda web');
  }
}

async function fetchPage(apiKey, { url, offset = 0 }, signal) {
  if (!apiKey) throw new Error('Leer páginas web necesita la API key de DeepSeek.');
  if (!/^https?:\/\//i.test(String(url))) throw new Error('La URL debe empezar por http:// o https://');
  try {
    const res = await axios.post(`${BASE_URL}/v1/tools/fetch`, { url: String(url).slice(0, 8192) }, { headers: { Authorization: `Bearer ${apiKey}` }, timeout: 90000, signal });
    const content = String(res.data?.content || '');
    const start = Math.max(0, Number(offset) || 0);
    const part = content.slice(start, start + FETCH_PAGE_CHARS);
    const more = start + part.length < content.length ? `\n\n… (página larga: ${content.length.toLocaleString('es')} caracteres. Para seguir leyendo usa offset=${start + part.length})` : '';
    return {
      text: `# ${res.data?.title || url}\nURL: ${url}\n\n${part || '(sin contenido)'}${more}`,
      title: res.data?.title || '',
      costUsd: SEARCH_COST_USD,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    throw apiError(err, 'La lectura de la página');
  }
}

// Sube un documento a la Files API (caduca en 24 h) y devuelve su file_id.
async function uploadDocument(apiKey, absolute, signal) {
  if (!apiKey) throw new Error('Leer documentos necesita la API key de DeepSeek.');
  const ext = path.extname(absolute).toLowerCase();
  const mime = DOC_MIME[ext] || 'application/octet-stream';
  const data = await fs.promises.readFile(absolute);
  const form = new FormData();
  form.append('purpose', 'user_data');
  form.append('expires_after[anchor]', 'created_at');
  form.append('expires_after[seconds]', String(24 * 3600));
  form.append('file', new Blob([data], { type: mime }), path.basename(absolute));
  const res = await fetch(`${BASE_URL}/files`, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || !body?.id) {
    const msg = body?.error?.message || `HTTP ${res.status}`;
    throw new Error(`No se pudo subir el documento a DeepSeek: ${msg}`);
  }
  return { fileId: body.id, bytes: body.bytes };
}

module.exports = { search, fetchPage, uploadDocument, SEARCH_COST_USD, DOC_MIME };
