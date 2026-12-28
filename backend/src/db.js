'use strict';

const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  // The pool is still created so the app can boot and report a clear
  // health error. Real queries will fail until DATABASE_URL is set.
  console.warn('DATABASE_URL is not set. Database queries will fail.');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

pool.on('error', (err) => {
  console.error('Unexpected database pool error:', err.message);
});

/**
 * Run a parameterised query. Always pass values as params so user
 * input is never stitched into the SQL string.
 */
function query(text, params) {
  return pool.query(text, params);
}

module.exports = { pool, query };
