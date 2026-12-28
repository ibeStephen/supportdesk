'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const ASSET_STATUSES = ['in_use', 'in_store', 'under_repair', 'retired'];

const SELECT_ASSET = `
  SELECT a.id, a.asset_tag, a.name, a.category, a.serial_number, a.status,
         a.location, a.assigned_to, a.department_id, a.purchase_date,
         a.created_at, a.updated_at,
         u.name AS assigned_to_name,
         d.name AS department_name
    FROM assets a
    LEFT JOIN users u ON u.id = a.assigned_to
    LEFT JOIN departments d ON d.id = a.department_id`;

// GET /api/assets  with optional ?status= ?category= ?search=
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const conditions = [];
    const params = [];

    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      if (!ASSET_STATUSES.includes(req.query.status)) {
        return res.status(400).json({ error: 'Status must be one of: ' + ASSET_STATUSES.join(', ') + '.' });
      }
      params.push(req.query.status);
      conditions.push('a.status = $' + params.length);
    }
    if (typeof req.query.category === 'string' && req.query.category.trim()) {
      params.push(req.query.category.trim());
      conditions.push('a.category = $' + params.length);
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      params.push('%' + req.query.search.trim() + '%');
      const ref = '$' + params.length;
      conditions.push(
        '(a.name ILIKE ' + ref + ' OR a.asset_tag ILIKE ' + ref +
        ' OR a.serial_number ILIKE ' + ref + ')'
      );
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const result = await query(SELECT_ASSET + ' ' + where + ' ORDER BY a.asset_tag ASC', params);
    return res.json({ assets: result.rows });
  } catch (err) {
    return next(err);
  }
});

// POST /api/assets  (admin and agent only)
router.post('/', requireAuth, requireRole('admin', 'agent'), async (req, res, next) => {
  try {
    const assetTag = typeof req.body.asset_tag === 'string' ? req.body.asset_tag.trim() : '';
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';
    if (!assetTag || !name || !category) {
      return res.status(400).json({ error: 'asset_tag, name and category are required.' });
    }
    const status = req.body.status === undefined ? 'in_store' : req.body.status;
    if (!ASSET_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Status must be one of: ' + ASSET_STATUSES.join(', ') + '.' });
    }

    const result = await query(
      `INSERT INTO assets
         (asset_tag, name, category, serial_number, status, location,
          assigned_to, department_id, purchase_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        assetTag,
        name,
        category,
        req.body.serial_number || null,
        status,
        req.body.location || null,
        req.body.assigned_to || null,
        req.body.department_id || null,
        req.body.purchase_date || null,
      ]
    );
    const created = await query(SELECT_ASSET + ' WHERE a.id = $1', [result.rows[0].id]);
    return res.status(201).json({ asset: created.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An asset with that asset tag already exists.' });
    }
    return next(err);
  }
});

// PATCH /api/assets/:id  (admin and agent only)
router.patch('/:id', requireAuth, requireRole('admin', 'agent'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Asset id must be a positive whole number.' });
    }

    const allowed = [
      'name', 'category', 'serial_number', 'status', 'location',
      'assigned_to', 'department_id', 'purchase_date',
    ];
    const updates = [];
    const params = [];
    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        if (field === 'status' && !ASSET_STATUSES.includes(req.body.status)) {
          return res.status(400).json({
            error: 'Status must be one of: ' + ASSET_STATUSES.join(', ') + '.',
          });
        }
        params.push(req.body[field] === '' ? null : req.body[field]);
        updates.push(field + ' = $' + params.length);
      }
    }
    if (updates.length === 0) {
      return res.status(400).json({ error: 'No editable fields were provided.' });
    }
    params.push(id);
    const result = await query(
      'UPDATE assets SET ' + updates.join(', ') +
        ', updated_at = now() WHERE id = $' + params.length + ' RETURNING id',
      params
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Asset not found.' });
    }
    const updated = await query(SELECT_ASSET + ' WHERE a.id = $1', [id]);
    return res.json({ asset: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
