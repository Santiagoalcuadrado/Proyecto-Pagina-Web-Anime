'use strict';

require('dotenv').config();

const required = ['DATABASE_URL', 'SESSION_SECRET'];
const missing = required.filter((key) => !process.env[key] || !process.env[key].trim());

if (missing.length > 0) {
  console.error(`[ENV] Faltan variables obligatorias en .env: ${missing.join(', ')}`);
  process.exit(1);
}

if (process.env.SESSION_SECRET.length < 32) {
  console.warn('[ENV] Advertencia: SESSION_SECRET debería tener al menos 32 caracteres.');
}

const env = Object.freeze({
  port: Number(process.env.PORT) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  databaseUrl: process.env.DATABASE_URL,
  adminInitialPassword: process.env.ADMIN_INITIAL_PASSWORD || 'Otaku#Admin!2026$Store',
  sessionSecret: process.env.SESSION_SECRET,
  sessionTtlMs: 1000 * 60 * 60 * 12 // 12 horas de sesión para /admin
});

module.exports = env;