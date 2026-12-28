'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query, withTransaction } = require('../db');
const { config } = require('../config');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler, HttpError } = require('../middleware/http');
const { validateRegister, validateLogin } = require('../lib/validation');
const { generateRefreshToken, hashToken, newFamilyId, refreshExpiry, decideRotation } = require('../lib/tokens');
const { auditFromReq, sanitizeIp } = require('../lib/audit');

const router = express.Router();
// Compared against when the email is unknown so login timing does not
// reveal whether an account exists.
const DUMMY_HASH = '$2a$12$abcdefghijklmnopqrstuuVZ6Kq0k0k0k0k0k0k0k0k0k0k0k0k0k0k';

function publicUser(row) {
  return {
    id: row.id, org_id: row.org_id, name: row.name, email: row.email, role: row.role,
    department_id: row.department_id || null, team_id: row.team_id || null,
    department_name: row.department_name || null,
  };
}

async function issueTokens(client, user, req, familyId = newFamilyId()) {
  const accessToken = jwt.sign(
    { sub: user.id, org_id: user.org_id, email: user.email, name: user.name, role: user.role, type: 'access' },
    config.jwtSecret,
    { expiresIn: config.accessTokenTtl, algorithm: 'HS256' }
  );
  const refreshToken = generateRefreshToken();
  const inserted = await client.query(
    `INSERT INTO refresh_tokens (org_id, user_id, token_hash, family_id, expires_at, user_agent, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6, $7::inet) RETURNING id`,
    [user.org_id, user.id, hashToken(refreshToken), familyId,
     refreshExpiry(new Date(), config.refreshTokenTtlDays),
     (req.headers['user-agent'] || '').slice(0, 300), sanitizeIp(req.ip)]
  );
  return {
    access_token: accessToken,
    token: accessToken, // backwards compatibility with the original API
    refresh_token: refreshToken,
    refresh_token_id: inserted.rows[0].id,
    token_type: 'Bearer',
    user: publicUser(user),
  };
}

function stripInternal(tokens) {
  const { refresh_token_id, ...rest } = tokens;
  return rest;
}

// POST /api/auth/register -- create an organisation and its owner account.
router.post('/register', asyncHandler(async (req, res) => {
  const { valid, errors, value } = validateRegister(req.body || {});
  if (!valid) throw new HttpError(400, 'Validation failed.', errors);
  const passwordHash = await bcrypt.hash(value.password, config.bcryptRounds);
  const tokens = await withTransaction(async (client) => {
    const org = await client.query(
      'INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id, name, slug',
      [value.org_name, value.org_slug]
    );
    const orgId = org.rows[0].id;
    const user = await client.query(
      `INSERT INTO users (org_id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'owner') RETURNING *`,
      [orgId, value.name, value.email, passwordHash]
    );
    await client.query(
      "INSERT INTO teams (org_id, name, description) VALUES ($1, 'Customer Support', 'Default support team')",
      [orgId]
    );
    await client.query(
      `INSERT INTO channels (org_id, type, name, settings) VALUES
         ($1, 'webchat', 'Website Chat', '{"chatbot_enabled": true}'::jsonb),
         ($1, 'email', 'Support Inbox', '{"chatbot_enabled": false}'::jsonb)`,
      [orgId]
    );
    const issued = await issueTokens(client, user.rows[0], req);
    return { ...issued, organization: org.rows[0] };
  });
  await auditFromReq(query, req, 'auth.register', 'organization', tokens.organization.id);
  return res.status(201).json(stripInternal(tokens));
}));

// POST /api/auth/login
router.post('/login', asyncHandler(async (req, res) => {
  const { valid, errors, value } = validateLogin(req.body || {});
  if (!valid) throw new HttpError(400, 'Validation failed.', errors);
  const result = await query(
    `SELECT u.*, d.name AS department_name FROM users u
       LEFT JOIN departments d ON d.id = u.department_id
      WHERE lower(u.email) = $1`,
    [value.email]
  );
  const user = result.rows[0];
  let matches = false;
  try {
    matches = await bcrypt.compare(value.password, user ? user.password_hash : DUMMY_HASH);
  } catch { matches = false; }
  if (!user || !matches || !user.is_active) {
    throw new HttpError(401, 'Invalid email or password.');
  }
  const tokens = await withTransaction(async (client) => {
    await client.query('UPDATE users SET last_login_at = now(), is_online = TRUE WHERE id = $1', [user.id]);
    return issueTokens(client, user, req);
  });
  await auditFromReq(query, { ...req, user: publicUser(user) }, 'auth.login', 'user', user.id);
  return res.json(stripInternal(tokens));
}));

// POST /api/auth/refresh -- rotate a refresh token (reuse revokes the family).
router.post('/refresh', asyncHandler(async (req, res) => {
  const presented = typeof req.body?.refresh_token === 'string' ? req.body.refresh_token : '';
  if (!presented) throw new HttpError(400, 'refresh_token is required.');
  const found = await query(
    `SELECT rt.*, u.name, u.email, u.role, u.is_active, u.department_id, u.team_id
       FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
      WHERE rt.token_hash = $1`,
    [hashToken(presented)]
  );
  const row = found.rows[0];
  const decision = decideRotation(row);
  if (decision === 'reuse_detected') {
    await query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [row.family_id]);
    await auditFromReq(query, { ...req, user: { id: row.user_id, org_id: row.org_id } },
      'auth.refresh_reuse_detected', 'user', row.user_id);
    throw new HttpError(401, 'Refresh token reuse detected. Please sign in again.');
  }
  if (decision !== 'rotate' || !row.is_active) {
    throw new HttpError(401, 'Invalid or expired refresh token.');
  }
  const user = {
    id: row.user_id, org_id: row.org_id, name: row.name, email: row.email,
    role: row.role, department_id: row.department_id, team_id: row.team_id,
  };
  const tokens = await withTransaction(async (client) => {
    const issued = await issueTokens(client, user, req, row.family_id);
    await client.query(
      'UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1',
      [row.id, issued.refresh_token_id]
    );
    return issued;
  });
  return res.json(stripInternal(tokens));
}));

// POST /api/auth/logout -- revoke the presented refresh token.
router.post('/logout', asyncHandler(async (req, res) => {
  const presented = typeof req.body?.refresh_token === 'string' ? req.body.refresh_token : '';
  if (presented) {
    await query(
      'UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL',
      [hashToken(presented)]
    );
  }
  return res.json({ ok: true });
}));

// GET /api/auth/me
router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT u.*, d.name AS department_name, o.name AS org_name, o.slug AS org_slug, o.plan AS org_plan
       FROM users u
       JOIN organizations o ON o.id = u.org_id
       LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.id = $1 AND u.org_id = $2`,
    [req.user.id, req.user.org_id]
  );
  if (!result.rows[0]) throw new HttpError(404, 'User not found.');
  const row = result.rows[0];
  return res.json({
    user: publicUser(row),
    organization: { id: row.org_id, name: row.org_name, slug: row.org_slug, plan: row.org_plan },
  });
}));

// POST /api/auth/change-password -- revokes every refresh token afterwards.
router.post('/change-password', requireAuth, asyncHandler(async (req, res) => {
  const current = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const next = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
  if (next.length < 10) throw new HttpError(400, 'New password must be at least 10 characters.');
  const result = await query('SELECT password_hash FROM users WHERE id = $1 AND org_id = $2', [req.user.id, req.user.org_id]);
  const matches = result.rows[0] && await bcrypt.compare(current, result.rows[0].password_hash).catch(() => false);
  if (!matches) throw new HttpError(401, 'Current password is incorrect.');
  const hash = await bcrypt.hash(next, config.bcryptRounds);
  await withTransaction(async (client) => {
    await client.query('UPDATE users SET password_hash = $3 WHERE id = $1 AND org_id = $2', [req.user.id, req.user.org_id, hash]);
    await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.user.id]);
  });
  await auditFromReq(query, req, 'auth.change_password', 'user', req.user.id);
  return res.json({ ok: true });
}));

module.exports = router;
