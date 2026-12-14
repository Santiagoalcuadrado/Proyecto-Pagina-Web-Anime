'use strict';

const clients = new Set();

/**
 * Endpoint GET /api/public/events
 */
function sseHandler(req, res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Evita buffering en proxies (Nginx/Render)
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  clients.add(res);
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);

  // Latido cada 25 segundos para mantener viva la conexión en móviles y proxies
  const heartbeat = setInterval(() => {
    if (res.writableEnded) {
      clearInterval(heartbeat);
      clients.delete(res);
      return;
    }
    res.write(': ping\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
}

/**
 * Envía un evento en tiempo real a todos los clientes conectados a la tienda.
 * Nunca incluir tasa de cambio ni costos en el payload.
 */
function broadcast(eventName, payload = {}) {
  const message = `event: ${eventName}\ndata: ${JSON.stringify({
    ...payload,
    ts: Date.now()
  })}\n\n`;

  for (const res of clients) {
    if (res.writableEnded) {
      clients.delete(res);
      continue;
    }
    try {
      res.write(message);
    } catch {
      clients.delete(res);
    }
  }
}

module.exports = {
  sseHandler,
  broadcast
};