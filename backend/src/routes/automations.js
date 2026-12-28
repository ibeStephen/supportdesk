'use strict';

const express = require('express');
const { createCrudRouter } = require('./crud');
const { validateAutomation } = require('../lib/automations');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError } = require('../middleware/http');
const { query } = require('../db');
const { evaluateAutomations } = require('../lib/automations');

const crud = createCrudRouter({
  table: 'automations', entity: 'automation',
  readPermission: 'automations:read', writePermission: 'automations:write', deletePermission: 'automations:delete',
  fields: {
    name: { required: true, max: 160 },
    trigger_type: { required: true, enum: ['conversation_created', 'message_received', 'ticket_created', 'ticket_updated', 'sla_at_risk', 'sla_breached', 'keyword'] },
    conditions: { type: 'json' },
    actions: { type: 'json', required: true },
    enabled: { type: 'bool' },
    priority: { type: 'int' },
  },
  searchColumns: ['name'], filterColumns: ['trigger_type', 'enabled'], orderBy: 'priority ASC, created_at DESC',
});

const router = express.Router();

// Validate the rule DSL before the generic create/update handlers run.
router.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/') {
    const { valid, errors } = validateAutomation(req.body || {});
    if (!valid) return next(new HttpError(400, 'Validation failed.', errors));
  }
  return next();
});

// POST /api/automations/test { trigger_type, context } -- dry-run matching.
router.post('/test', requireAuth, requirePermission('automations:read'), asyncHandler(async (req, res) => {
  const triggerType = req.body?.trigger_type;
  const context = req.body?.context && typeof req.body.context === 'object' ? req.body.context : {};
  if (!triggerType) throw new HttpError(400, 'trigger_type is required.');
  const result = await query(
    'SELECT * FROM automations WHERE org_id = $1 AND trigger_type = $2 AND enabled ORDER BY priority ASC',
    [req.user.org_id, triggerType]
  );
  return res.json({ data: { actions: evaluateAutomations(result.rows, triggerType, context) } });
}));

router.use(crud);
module.exports = router;
