'use strict';

const { Pool } = require('pg');
const { config } = require('./config');

if (!config.databaseUrl) {
  // Still create the pool so the app can boot and /api/health can report a
  // clear error. Queries fail until DATABASE_URL is set.
  console.warn('[db] DATABASE_URL is not set. Database queries will fail.');
}

const pool = new Pool({
  connectionString: config.databaseUrl || undefined,
  max: config.pg.max,
  idleTimeoutMillis: config.pg.idleTimeoutMillis,
  connectionTimeoutMillis: config.pg.connectionTimeoutMillis,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  application_name: 'supportdesk-pro',
});

pool.on('error', (err) => {
  console.error('[db] Unexpected pool error:', err.message);
});

/** Parameterised query helper. Never stitch user input into SQL text. */
function query(text, params) {
  return pool.query(text, params);
}

/** Run `fn(client)` inside a transaction; commits on success, rolls back on throw. */
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function healthCheck(timeoutMs = 2000) {
  let timer;
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('db timeout')), timeoutMs); }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { pool, query, withTransaction, healthCheck };
