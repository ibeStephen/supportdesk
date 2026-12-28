'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError, requireUuidParam } = require('../middleware/http');
const { pagination, isUuid } = require('../lib/validation');
const { auditFromReq } = require('../lib/audit');

/**
 * Tenant-scoped CRUD router factory. Table and column names come only from
 * the static config below (never from the request), values are always bound
 * parameters, and every query is filtered by the caller's org_id.
 *
 * config: { table, entity, readPermission, writePermission, deletePermission,
 *           fields: { column: {required, max, enum, type:'uuid'|'bool'|'int'|'json'|'text[]'} },
 *           searchColumns: [], filterColumns: [], orderBy }
 */
function createCrudRouter(config) {
  const router = express.Router();
  const fields = config.fields || {};
  const fieldNames = Object.keys(fields);

  function validateBody(body, { partial }) {
    const errors = [];
    const value = {};
    for (const name of fieldNames) {
      const rule = fields[name] || {};
      const raw = body ? body[name] : undefined;
      if (raw === undefined) {
        if (rule.required && !partial) errors.push(name + ' is required.');
        continue;
      }
      if (raw === null) { value[name] = null; continue; }
      if (rule.enum && !rule.enum.includes(raw)) { errors.push(name + ' must be one of: ' + rule.enum.join(', ') + '.'); continue; }
      if (rule.type === 'uuid' && !isUuid(raw)) { errors.push(name + ' must be a valid id.'); continue; }
      if (rule.type === 'bool' && typeof raw !== 'boolean') { errors.push(name + ' must be true or false.'); continue; }
      if (rule.type === 'int' && !Number.isInteger(raw)) { errors.push(name + ' must be a whole number.'); continue; }
      if (rule.type === 'text[]' && (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string'))) {
        errors.push(name + ' must be an array of strings.'); continue;
      }
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (rule.required && !trimmed) { errors.push(name + ' is required.'); continue; }
        if (rule.max && trimmed.length > rule.max) { errors.push(name + ' must be ' + rule.max + ' characters or fewer.'); continue; }
        value[name] = trimmed;
      } else {
        value[name] = raw;
      }
    }
    return { errors, value };
  }

  function encode(name, value) {
    if (value === null) return null;
    if (fields[name] && fields[name].type === 'json') return JSON.stringify(value);
    return value;
  }
  function placeholder(name, index) {
    return fields[name] && fields[name].type === 'json' ? '$' + index + '::jsonb' : '$' + index;
  }

  router.get('/', requireAuth, requirePermission(config.readPermission), asyncHandler(async (req, res) => {
    const { limit, offset } = pagination(req.query);
    const where = ['org_id = $1'];
    const params = [req.user.org_id];
    for (const col of config.filterColumns || []) {
      if (req.query[col] !== undefined && req.query[col] !== '') {
        params.push(req.query[col]);
        where.push(col + ' = $' + params.length);
      }
    }
    if (req.query.q && (config.searchColumns || []).length) {
      params.push('%' + String(req.query.q).slice(0, 100) + '%');
      const idx = params.length;
      where.push('(' + config.searchColumns.map((c) => c + ' ILIKE $' + idx).join(' OR ') + ')');
    }
    const whereSql = where.join(' AND ');
    const total = await query(`SELECT count(*)::int AS count FROM ${config.table} WHERE ${whereSql}`, params);
    const rows = await query(
      `SELECT * FROM ${config.table} WHERE ${whereSql} ORDER BY ${config.orderBy || 'created_at DESC'} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    return res.json({ data: rows.rows, pagination: { limit, offset, total: total.rows[0].count } });
  }));

  router.get('/:id', requireAuth, requirePermission(config.readPermission), requireUuidParam(), asyncHandler(async (req, res) => {
    const result = await query(`SELECT * FROM ${config.table} WHERE org_id = $1 AND id = $2`, [req.user.org_id, req.params.id]);
    if (!result.rows[0]) throw new HttpError(404, config.entity + ' not found.');
    return res.json({ data: result.rows[0] });
  }));

  router.post('/', requireAuth, requirePermission(config.writePermission), asyncHandler(async (req, res) => {
    const { errors, value } = validateBody(req.body || {}, { partial: false });
    if (errors.length) throw new HttpError(400, 'Validation failed.', errors);
    const names = Object.keys(value);
    const columns = ['org_id', ...names];
    const placeholders = ['$1', ...names.map((n, i) => placeholder(n, i + 2))];
    const result = await query(
      `INSERT INTO ${config.table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`,
      [req.user.org_id, ...names.map((n) => encode(n, value[n]))]
    );
    await auditFromReq(query, req, config.entity + '.create', config.entity, result.rows[0].id);
    return res.status(201).json({ data: result.rows[0] });
  }));

  router.patch('/:id', requireAuth, requirePermission(config.writePermission), requireUuidParam(), asyncHandler(async (req, res) => {
    const { errors, value } = validateBody(req.body || {}, { partial: true });
    if (errors.length) throw new HttpError(400, 'Validation failed.', errors);
    const names = Object.keys(value);
    if (!names.length) throw new HttpError(400, 'No updatable fields supplied.');
    const sets = names.map((n, i) => n + ' = ' + placeholder(n, i + 3));
    const result = await query(
      `UPDATE ${config.table} SET ${sets.join(', ')} WHERE org_id = $1 AND id = $2 RETURNING *`,
      [req.user.org_id, req.params.id, ...names.map((n) => encode(n, value[n]))]
    );
    if (!result.rows[0]) throw new HttpError(404, config.entity + ' not found.');
    await auditFromReq(query, req, config.entity + '.update', config.entity, req.params.id, { fields: names });
    return res.json({ data: result.rows[0] });
  }));

  router.delete('/:id', requireAuth, requirePermission(config.deletePermission || config.writePermission), requireUuidParam(), asyncHandler(async (req, res) => {
    const result = await query(
      `DELETE FROM ${config.table} WHERE org_id = $1 AND id = $2 RETURNING id`,
      [req.user.org_id, req.params.id]
    );
    if (!result.rows[0]) throw new HttpError(404, config.entity + ' not found.');
    await auditFromReq(query, req, config.entity + '.delete', config.entity, req.params.id);
    return res.status(204).send();
  }));

  return router;
}

module.exports = { createCrudRouter };
