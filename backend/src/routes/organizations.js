'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError } = require('../middleware/http');
const { auditFromReq } = require('../lib/audit');

const router = express.Router();

// The caller's own organisation only; there is no cross-tenant listing.
router.get('/current', requireAuth, requirePermission('org:read'), asyncHandler(async (req, res) => {
  const result = await query(
    'SELECT id, name, slug, plan, settings, is_active, created_at, updated_at FROM organizations WHERE id = $1',
    [req.user.org_id]
  );
  if (!result.rows[0]) throw new HttpError(404, 'Organisation not found.');
  return res.json({ data: result.rows[0] });
}));

router.patch('/current', requireAuth, requirePermission('org:update'), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const allowed = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim().length < 2) throw new HttpError(400, 'Name must be at least 2 characters.');
    allowed.name = body.name.trim().slice(0, 120);
  }
  if (body.settings !== undefined) {
    if (typeof body.settings !== 'object' || body.settings === null || Array.isArray(body.settings)) {
      throw new HttpError(400, 'settings must be an object.');
    }
    allowed.settings = JSON.stringify(body.settings);
  }
  const names = Object.keys(allowed);
  if (!names.length) throw new HttpError(400, 'No updatable fields supplied.');
  const sets = names.map((n, i) => n + ' = $' + (i + 2) + (n === 'settings' ? '::jsonb' : ''));
  const result = await query(
    `UPDATE organizations SET ${sets.join(', ')} WHERE id = $1
     RETURNING id, name, slug, plan, settings, is_active, created_at, updated_at`,
    [req.user.org_id, ...names.map((n) => allowed[n])]
  );
  await auditFromReq(query, req, 'organization.update', 'organization', req.user.org_id, { fields: names });
  return res.json({ data: result.rows[0] });
}));

module.exports = router;
