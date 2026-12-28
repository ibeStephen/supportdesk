'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { query } = require('../db');
const { config } = require('../config');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError, requireUuidParam } = require('../middleware/http');
const { pagination, isEmail, isUuid } = require('../lib/validation');
const { ROLES, roleAtLeast } = require('../lib/rbac');
const { auditFromReq } = require('../lib/audit');

const router = express.Router();
const SELECT_USER = `SELECT u.id, u.org_id, u.name, u.email, u.role, u.department_id, u.team_id,
  u.skills, u.capacity, u.is_active, u.is_online, u.last_login_at, u.created_at, u.updated_at,
  d.name AS department_name, t.name AS team_name
  FROM users u
  LEFT JOIN departments d ON d.id = u.department_id
  LEFT JOIN teams t ON t.id = u.team_id`;

router.get('/', requireAuth, requirePermission('users:read'), asyncHandler(async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const where = ['u.org_id = $1'];
  const params = [req.user.org_id];
  if (req.query.role) { params.push(req.query.role); where.push('u.role = $' + params.length); }
  if (req.query.q) {
    params.push('%' + String(req.query.q).slice(0, 100) + '%');
    where.push('(u.name ILIKE $' + params.length + ' OR u.email ILIKE $' + params.length + ')');
  }
  const total = await query(`SELECT count(*)::int AS count FROM users u WHERE ${where.join(' AND ')}`, params);
  const rows = await query(
    `${SELECT_USER} WHERE ${where.join(' AND ')} ORDER BY u.name ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return res.json({ data: rows.rows, pagination: { limit, offset, total: total.rows[0].count } });
}));

router.get('/:id', requireAuth, requirePermission('users:read'), requireUuidParam(), asyncHandler(async (req, res) => {
  const result = await query(`${SELECT_USER} WHERE u.org_id = $1 AND u.id = $2`, [req.user.org_id, req.params.id]);
  if (!result.rows[0]) throw new HttpError(404, 'User not found.');
  return res.json({ data: result.rows[0] });
}));

// Invite/create a teammate. Only an owner can create another owner.
router.post('/', requireAuth, requirePermission('users:write'), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const errors = [];
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = body.role || 'agent';
  if (name.length < 2) errors.push('Name must be at least 2 characters.');
  if (!isEmail(email)) errors.push('A valid email address is required.');
  if (!ROLES.includes(role)) errors.push('Role must be one of: ' + ROLES.join(', ') + '.');
  if (typeof body.password !== 'string' || body.password.length < 10) errors.push('Password must be at least 10 characters.');
  if (body.department_id && !isUuid(body.department_id)) errors.push('department_id must be a valid id.');
  if (body.team_id && !isUuid(body.team_id)) errors.push('team_id must be a valid id.');
  if (errors.length) throw new HttpError(400, 'Validation failed.', errors);
  if (!roleAtLeast(req.user.role, role)) throw new HttpError(403, 'You cannot create a user with a higher role than your own.');
  const hash = await bcrypt.hash(body.password, config.bcryptRounds);
  const result = await query(
    `INSERT INTO users (org_id, name, email, password_hash, role, department_id, team_id, skills, capacity)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [req.user.org_id, name, email, hash, role, body.department_id || null, body.team_id || null,
     Array.isArray(body.skills) ? body.skills.filter((s) => typeof s === 'string').slice(0, 20) : [],
     Number.isInteger(body.capacity) && body.capacity > 0 ? body.capacity : 20]
  );
  const created = await query(`${SELECT_USER} WHERE u.org_id = $1 AND u.id = $2`, [req.user.org_id, result.rows[0].id]);
  await auditFromReq(query, req, 'user.create', 'user', result.rows[0].id, { role });
  return res.status(201).json({ data: created.rows[0] });
}));

router.patch('/:id', requireAuth, requirePermission('users:write'), requireUuidParam(), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const allowed = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim().length < 2) throw new HttpError(400, 'Name must be at least 2 characters.');
    allowed.name = body.name.trim();
  }
  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) throw new HttpError(400, 'Unknown role.');
    if (!roleAtLeast(req.user.role, body.role)) throw new HttpError(403, 'You cannot grant a higher role than your own.');
    if (req.params.id === req.user.id && body.role !== req.user.role) throw new HttpError(400, 'You cannot change your own role.');
    allowed.role = body.role;
  }
  for (const field of ['department_id', 'team_id']) {
    if (body[field] !== undefined) {
      if (body[field] !== null && !isUuid(body[field])) throw new HttpError(400, field + ' must be a valid id.');
      allowed[field] = body[field];
    }
  }
  if (body.skills !== undefined) {
    if (!Array.isArray(body.skills)) throw new HttpError(400, 'skills must be an array.');
    allowed.skills = body.skills.filter((s) => typeof s === 'string').slice(0, 20);
  }
  if (body.capacity !== undefined) {
    if (!Number.isInteger(body.capacity) || body.capacity < 1) throw new HttpError(400, 'capacity must be a positive whole number.');
    allowed.capacity = body.capacity;
  }
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') throw new HttpError(400, 'is_active must be true or false.');
    if (req.params.id === req.user.id && body.is_active === false) throw new HttpError(400, 'You cannot deactivate yourself.');
    allowed.is_active = body.is_active;
  }
  const names = Object.keys(allowed);
  if (!names.length) throw new HttpError(400, 'No updatable fields supplied.');
  const sets = names.map((n, i) => n + ' = $' + (i + 3));
  const result = await query(
    `UPDATE users SET ${sets.join(', ')} WHERE org_id = $1 AND id = $2 RETURNING id`,
    [req.user.org_id, req.params.id, ...names.map((n) => allowed[n])]
  );
  if (!result.rows[0]) throw new HttpError(404, 'User not found.');
  if (allowed.is_active === false) {
    await query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
  }
  const updated = await query(`${SELECT_USER} WHERE u.org_id = $1 AND u.id = $2`, [req.user.org_id, req.params.id]);
  await auditFromReq(query, req, 'user.update', 'user', req.params.id, { fields: names });
  return res.json({ data: updated.rows[0] });
}));

// Deactivate rather than hard-delete: history and audit stay intact.
router.delete('/:id', requireAuth, requirePermission('users:write'), requireUuidParam(), asyncHandler(async (req, res) => {
  if (req.params.id === req.user.id) throw new HttpError(400, 'You cannot deactivate yourself.');
  const result = await query(
    'UPDATE users SET is_active = FALSE, is_online = FALSE WHERE org_id = $1 AND id = $2 RETURNING id',
    [req.user.org_id, req.params.id]
  );
  if (!result.rows[0]) throw new HttpError(404, 'User not found.');
  await query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
  await auditFromReq(query, req, 'user.deactivate', 'user', req.params.id);
  return res.status(204).send();
}));

module.exports = router;
