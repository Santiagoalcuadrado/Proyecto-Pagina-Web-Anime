'use strict';

const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const env = require('../config/env');
const { query } = require('../config/db');

const COOKIE_NAME = 'otaku_admin_session';

function passwordFingerprint(passwordHash) {
  return crypto
    .createHash('sha256')
    .update(String(passwordHash || ''))
    .digest('hex')
    .slice(0, 16);
}

function signPayload(encodedPayload) {
  return crypto
    .createHmac('sha256', env.sessionSecret)
    .update(encodedPayload)
    .digest('base64url');
}

function createSessionToken(passwordHash) {
  const payload = {
    role: 'admin',
    pv: passwordFingerprint(passwordHash),
    exp: Date.now() + env.sessionTtlMs
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(encoded);
  return `${encoded}.${signature}`;
}

function verifySessionToken(token, currentPasswordHash) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [encoded, providedSig] = parts;
  const expectedSig = signPayload(encoded);

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.role !== 'admin') return false;
    if (!payload.exp || Date.now() > payload.exp) return false;
    if (payload.pv !== passwordFingerprint(currentPasswordHash)) return false;
    return true;
  } catch {
    return false;
  }
}

function setAdminCookie(res, passwordHash) {
  const token = createSessionToken(passwordHash);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd,
    path: '/',
    maxAge: env.sessionTtlMs
  });
}

function clearAdminCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd,
    path: '/'
  });
}

async function isRequestAuthenticated(req) {
  const token = req.cookies ? req.cookies[COOKIE_NAME] : null;
  if (!token) return false;

  const { rows } = await query('SELECT admin_password_hash FROM settings WHERE id = 1');
  if (!rows.length) return false;

  return verifySessionToken(token, rows[0].admin_password_hash);
}

/**
 * Middleware que exige sesión válida de administrador en /api/admin/*
 */
async function requireAdmin(req, res, next) {
  try {
    const ok = await isRequestAuthenticated(req);
    if (!ok) {
      return res.status(401).json({ error: 'Acceso no autorizado. Inicia sesión en /admin.' });
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Protección contra fuerza bruta en el endpoint de login.
 */
const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentar.'
  }
});

module.exports = {
  COOKIE_NAME,
  setAdminCookie,
  clearAdminCookie,
  isRequestAuthenticated,
  requireAdmin,
  loginRateLimiter
};  