'use strict';

const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const env = require('./env');

const pool = new Pool({
  connectionString: env.databaseUrl,
  ssl: { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on('error', (err) => {
  console.error('[DB] Error inesperado en cliente inactivo del pool:', err.message);
});

/**
 * Ejecuta una consulta simple usando el pool de Neon.
 */
async function query(text, params = []) {
  return pool.query(text, params);
}

/**
 * Ejecuta un bloque dentro de una transacción ACID (BEGIN / COMMIT / ROLLBACK).
 * Úsala siempre que se modifique stock o se registren ventas/mermas.
 */
async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Verifica conectividad con Neon y asegura que settings tenga clave inicial hasheada.
 */
async function bootstrapDatabase() {
  const { rows } = await pool.query(
    'SELECT id, admin_password_hash FROM settings WHERE id = 1'
  );

  if (rows.length === 0) {
    const hash = await bcrypt.hash(env.adminInitialPassword, 12);
    await pool.query(
      `INSERT INTO settings (id, admin_password_hash)
       VALUES (1, $1)
       ON CONFLICT (id) DO NOTHING`,
      [hash]
    );
    console.log('[DB] Configuración inicial creada con clave de administrador encriptada.');
    return;
  }

  if (!rows[0].admin_password_hash || rows[0].admin_password_hash.trim() === '') {
    const hash = await bcrypt.hash(env.adminInitialPassword, 12);
    await pool.query(
      'UPDATE settings SET admin_password_hash = $1, updated_at = NOW() WHERE id = 1',
      [hash]
    );
    console.log('[DB] Clave inicial de /admin inicializada y encriptada con bcrypt.');
  }
}

module.exports = {
  pool,
  query,
  withTransaction,
  bootstrapDatabase
};