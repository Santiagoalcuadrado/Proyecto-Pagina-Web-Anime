'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');

const env = require('./config/env');
const { bootstrapDatabase } = require('./config/db');
const publicRoutes = require('./routes/public.routes');
const adminRoutes = require('./routes/admin.routes');
const { notFoundHandler, errorHandler } = require('./middlewares/errorHandler');

const app = express();

// Confiar en proxy inverso en producción (Render, Railway, Fly.io) para cookies y rate-limit
if (env.isProd) {
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    contentSecurityPolicy: env.isProd
      ? {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:'],
            connectSrc: ["'self'"]
          }
        }
      : false
  })
);

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// API Pública y API Administrativa
app.use('/api/public', publicRoutes);
app.use('/api/admin', adminRoutes);

// Salud del servidor (útil para monitoreo / despliegue)
app.get('/health', (_req, res) => {
  res.json({ ok: true, env: env.nodeEnv });
});

// Archivos estáticos del frontend (/ y /admin)
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));

// Asegurar que /admin sin barra final entregue public/admin/index.html
app.get(['/admin', '/admin/'], (_req, res) => {
  res.sendFile(path.join(publicDir, 'admin', 'index.html'));
});

// Manejo de rutas API inexistentes y errores globales
app.use('/api', notFoundHandler);
app.use(errorHandler);

async function start() {
  try {
    await bootstrapDatabase();
    app.listen(env.port, () => {
      console.log(`Servidor corriendo en http://localhost:${env.port}`);
      console.log(`Tienda pública: http://localhost:${env.port}/`);
      console.log(`Panel admin:    http://localhost:${env.port}/admin`);
    });
  } catch (err) {
    console.error('[BOOT] No se pudo conectar a Neon o inicializar el servidor:', err.message);
    process.exit(1);
  }
}

start();