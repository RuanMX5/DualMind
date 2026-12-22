// Utilidades compartidas por los proveedores para respuestas largas:
// continuar una respuesta interrumpida, esperas cancelables y autoguardado.

// Los mensajes internos empiezan por este prefijo (no los escribió el usuario).
const INTERNAL_PREFIX = '[DualMind]';
const CONTINUE_NOTE = `${INTERNAL_PREFIX} La respuesta anterior se interrumpió. Continúa exactamente donde lo dejaste, sin repetir el trabajo ya hecho.`;
const CANCELLED_PREFIX = 'Cancelado:';
const SAVE_EVERY_MS = 15000;

function isInternalText(text) {
  return typeof text === 'string' && text.startsWith(INTERNAL_PREFIX);
}

// Espera que termina antes si el usuario detiene la respuesta.
function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

// Guarda como mucho cada SAVE_EVERY_MS: si la app se cierra a mitad de una
// tarea larga, lo hecho hasta entonces no se pierde.
function throttleSave(save) {
  let last = 0;
  return () => {
    if (Date.now() - last < SAVE_EVERY_MS) return;
    last = Date.now();
    save();
  };
}

module.exports = { CONTINUE_NOTE, CANCELLED_PREFIX, isInternalText, sleep, throttleSave };
