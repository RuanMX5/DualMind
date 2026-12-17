// Errores con código para que la UI pueda ofrecer acciones (abrir ajustes, reintentar…).
class AppError extends Error {
  constructor(message, code = 'ERROR', details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (details) this.details = details;
  }
}

function abortError() {
  const err = new Error('Cancelado por el usuario');
  err.name = 'AbortError';
  err.code = 'ABORTED';
  return err;
}

function isAbort(err, signal) {
  if (signal?.aborted) return true;
  return !!err && (err.name === 'AbortError' || err.name === 'CanceledError' || err.code === 'ERR_CANCELED' || err.code === 'ABORTED');
}

module.exports = { AppError, abortError, isAbort };
