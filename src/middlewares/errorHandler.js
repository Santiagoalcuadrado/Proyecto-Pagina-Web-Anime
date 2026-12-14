'use strict';

const env = require('../config/env');

class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

function notFoundHandler(req, res) {
  res.status(404).json({ error: `Ruta no encontrada: ${req.method} ${req.originalUrl}` });
}

function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message });
  }

  // Mapeo de errores frecuentes de PostgreSQL / Neon
  if (err && err.code) {
    switch (err.code) {
      case '23505':
        return res.status(409).json({ error: 'Ya existe un registro con ese valor único.' });
      case '23514':
        return res.status(400).json({
          error: 'Operación rechazada por restricción de datos (stock negativo o monto inválido).'
        });
      case '23503':
        return res.status(400).json({ error: 'Referencia inválida a otro registro.' });
      case '22P02':
        return res.status(400).json({ error: 'Formato de identificador o dato numérico inválido.' });
      default:
        break;
    }
  }

  console.error('[ERROR]', err);
  return res.status(500).json({
    error: env.isProd ? 'Error interno del servidor.' : err.message || 'Error interno del servidor.'
  });
}

module.exports = {
  AppError,
  notFoundHandler,
  errorHandler
};