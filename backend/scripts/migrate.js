'use strict';

/** Apply backend/schema.sql to DATABASE_URL. Idempotent; safe to re-run. */
const fs = require('fs');
const path = require('path');
require('../src/config'); // loads backend/.env
const { pool } = require('../src/db');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is not set. Copy backend/.env.example to backend/.env first.');
    process.exit(1);
  }
  const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
  await pool.query(sql);
  console.log('Schema applied successfully.');
  await pool.end();
}

main().catch(async (err) => {
  console.error('Migration failed:', err.message);
  await pool.end().catch(() => {});
  process.exit(1);
});
