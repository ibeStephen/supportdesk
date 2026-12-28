'use strict';

const express = require('express');
const { query, withTransaction } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError, requireUuidParam } = require('../middleware/http');
const { pagination, isUuid, validateMessage } = require('../lib/validation');
const { slaDeadlines, evaluateSla } = require('../lib/sla');
const { assignNext } = require('../services/assignmentService');
const { runAutomations } = require('../services/automationRunner');
const { auditFromReq } = require('../lib/audit');

const router = express.Router();
const STATUSES = ['open', 'pending', 'on_hold', 'resolved', 'closed'];
const PRIORITIES = ['low', 'medium', 'high', 'critical'];
const CHANNEL_TYPES = ['whatsapp', 'messenger', 'telegram', 'email', 'webchat', 'sms'];

const SELECT_CONVERSATION = `
  SELECT c.*, cu.name AS customer_name, cu.email AS customer_email, cu.phone AS customer_phone,
         u.name AS assignee_name, t.name AS team_name,
         (SELECT m.body FROM messages m WHERE m.conversation_id = c.id AND NOT m.is_internal
           ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
    FROM conversations c
    LEFT JOIN customers cu ON cu.id = c.customer_id
    LEFT JOIN users u ON u.id = c.assignee_id
    LEFT JOIN teams t ON t.id = c.team_id`;

function decorate(row) {
  return { ...row, sla: evaluateSla(row) };
}

router.get('/', requireAuth, requirePermission('conversations:read'), asyncHandler(async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const where = ['c.org_id = $1'];
  const params = [req.user.org_id];
  const filters = { status: 'c.status', priority: 'c.priority', channel_type: 'c.channel_type', assignee_id: 'c.assignee_id', team_id: 'c.team_id', customer_id: 'c.customer_id' };
  for (const [param, column] of Object.entries(filters)) {
    if (req.query[param]) { params.push(req.query[param]); where.push(column + ' = $' + params.length); }
  }
  if (req.query.unassigned === 'true') where.push('c.assignee_id IS NULL');
  if (req.query.q) {
    params.push('%' + String(req.query.q).slice(0, 100) + '%');
    where.push('(c.subject ILIKE $' + params.length + ' OR cu.name ILIKE $' + params.length + ' OR cu.email ILIKE $' + params.length + ')');
  }
  const whereSql = where.join(' AND ');
  const total = await query(
    `SELECT count(*)::int AS count FROM conversations c LEFT JOIN customers cu ON cu.id = c.customer_id WHERE ${whereSql}`, params);
  const rows = await query(
    `${SELECT_CONVERSATION} WHERE ${whereSql}
      ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return res.json({ data: rows.rows.map(decorate), pagination: { limit, offset, total: total.rows[0].count } });
}));

router.post('/', requireAuth, requirePermission('conversations:write'), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const priority = body.priority || 'medium';
  const channelType = body.channel_type || 'webchat';
  if (!PRIORITIES.includes(priority)) throw new HttpError(400, 'Unknown priority.');
  if (!CHANNEL_TYPES.includes(channelType)) throw new HttpError(400, 'Unknown channel_type.');
  if (body.customer_id && !isUuid(body.customer_id)) throw new HttpError(400, 'customer_id must be a valid id.');
  if (!body.customer_id && !(body.customer && (body.customer.email || body.customer.phone || body.customer.name))) {
    throw new HttpError(400, 'customer_id or customer details are required.');
  }
  const now = new Date();
  const deadlines = slaDeadlines(now, priority);
  const created = await withTransaction(async (client) => {
    let customerId = body.customer_id || null;
    if (!customerId) {
      const c = body.customer;
      const inserted = await client.query(
        `INSERT INTO customers (org_id, name, email, phone, source_channel)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [req.user.org_id, c.name || null, c.email ? String(c.email).toLowerCase() : null, c.phone || null, channelType]
      );
      customerId = inserted.rows[0].id;
    }
    const conv = await client.query(
      `INSERT INTO conversations
         (org_id, customer_id, channel_id, channel_type, subject, priority, assignee_id, team_id, tags,
          first_response_due_at, resolution_due_at, last_message_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now()) RETURNING *`,
      [req.user.org_id, customerId, isUuid(body.channel_id) ? body.channel_id : null, channelType,
       body.subject ? String(body.subject).slice(0, 300) : null, priority,
       isUuid(body.assignee_id) ? body.assignee_id : null,
       isUuid(body.team_id) ? body.team_id : null,
       Array.isArray(body.tags) ? body.tags.filter((t) => typeof t === 'string').slice(0, 20) : [],
       deadlines.firstResponseDueAt, deadlines.resolutionDueAt]
    );
    if (typeof body.message === 'string' && body.message.trim()) {
      await client.query(
        `INSERT INTO messages (org_id, conversation_id, sender_type, sender_user_id, direction, body)
         VALUES ($1,$2,'agent',$3,'outbound',$4)`,
        [req.user.org_id, conv.rows[0].id, req.user.id, body.message.trim().slice(0, 10000)]
      );
    }
    return conv.rows[0];
  });
  const deps = { query, queue: req.app.locals.queue, realtime: req.app.locals.realtime };
  await runAutomations(deps, { orgId: req.user.org_id, triggerType: 'conversation_created', context: created });
  req.app.locals.realtime?.broadcast(req.user.org_id, 'conversation.created', { conversation: decorate(created) });
  await auditFromReq(query, req, 'conversation.create', 'conversation', created.id);
  return res.status(201).json({ data: decorate(created) });
}));

router.get('/:id', requireAuth, requirePermission('conversations:read'), requireUuidParam(), asyncHandler(async (req, res) => {
  const result = await query(`${SELECT_CONVERSATION} WHERE c.org_id = $1 AND c.id = $2`, [req.user.org_id, req.params.id]);
  if (!result.rows[0]) throw new HttpError(404, 'Conversation not found.');
  return res.json({ data: decorate(result.rows[0]) });
}));

router.patch('/:id', requireAuth, requirePermission('conversations:write'), requireUuidParam(), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const allowed = {};
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Unknown status.');
    allowed.status = body.status;
  }
  if (body.priority !== undefined) {
    if (!PRIORITIES.includes(body.priority)) throw new HttpError(400, 'Unknown priority.');
    allowed.priority = body.priority;
  }
  for (const field of ['assignee_id', 'team_id']) {
    if (body[field] !== undefined) {
      if (body[field] !== null && !isUuid(body[field])) throw new HttpError(400, field + ' must be a valid id.');
      allowed[field] = body[field];
    }
  }
  if (body.subject !== undefined) allowed.subject = body.subject === null ? null : String(body.subject).slice(0, 300);
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) throw new HttpError(400, 'tags must be an array.');
    allowed.tags = body.tags.filter((t) => typeof t === 'string').slice(0, 20);
  }
  const names = Object.keys(allowed);
  if (!names.length) throw new HttpError(400, 'No updatable fields supplied.');
  const sets = names.map((n, i) => n + ' = $' + (i + 3));
  if (allowed.status === 'resolved' || allowed.status === 'closed') sets.push('resolved_at = COALESCE(resolved_at, now())');
  if (allowed.status === 'open') sets.push('resolved_at = NULL');
  const result = await query(
    `UPDATE conversations SET ${sets.join(', ')} WHERE org_id = $1 AND id = $2 RETURNING *`,
    [req.user.org_id, req.params.id, ...names.map((n) => allowed[n])]
  );
  if (!result.rows[0]) throw new HttpError(404, 'Conversation not found.');
  req.app.locals.realtime?.broadcast(req.user.org_id, 'conversation.updated', { conversation: decorate(result.rows[0]) });
  await auditFromReq(query, req, 'conversation.update', 'conversation', req.params.id, { fields: names });
  return res.json({ data: decorate(result.rows[0]) });
}));

// POST /:id/assign-auto -- round-robin / least-loaded assignment.
router.post('/:id/assign-auto', requireAuth, requirePermission('conversations:assign'), requireUuidParam(), asyncHandler(async (req, res) => {
  const conv = await query('SELECT * FROM conversations WHERE org_id = $1 AND id = $2', [req.user.org_id, req.params.id]);
  if (!conv.rows[0]) throw new HttpError(404, 'Conversation not found.');
  const agent = await assignNext(query, {
    orgId: req.user.org_id,
    teamId: isUuid(req.body?.team_id) ? req.body.team_id : conv.rows[0].team_id,
    strategy: req.body?.strategy,
    skills: Array.isArray(req.body?.skills) ? req.body.skills : undefined,
  });
  if (!agent) throw new HttpError(409, 'No eligible agent is available for assignment.');
  const result = await query(
    'UPDATE conversations SET assignee_id = $3 WHERE org_id = $1 AND id = $2 RETURNING *',
    [req.user.org_id, req.params.id, agent.id]
  );
  req.app.locals.realtime?.broadcast(req.user.org_id, 'conversation.updated', { conversation: decorate(result.rows[0]) });
  await auditFromReq(query, req, 'conversation.assign', 'conversation', req.params.id, { assignee_id: agent.id, strategy: 'auto' });
  return res.json({ data: decorate(result.rows[0]), assignee: { id: agent.id, name: agent.name } });
}));

router.delete('/:id', requireAuth, requirePermission('conversations:delete'), requireUuidParam(), asyncHandler(async (req, res) => {
  const result = await query('DELETE FROM conversations WHERE org_id = $1 AND id = $2 RETURNING id', [req.user.org_id, req.params.id]);
  if (!result.rows[0]) throw new HttpError(404, 'Conversation not found.');
  await auditFromReq(query, req, 'conversation.delete', 'conversation', req.params.id);
  return res.status(204).send();
}));

// Messages ---------------------------------------------------------------------
router.get('/:id/messages', requireAuth, requirePermission('messages:read'), requireUuidParam(), asyncHandler(async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const conv = await query('SELECT id FROM conversations WHERE org_id = $1 AND id = $2', [req.user.org_id, req.params.id]);
  if (!conv.rows[0]) throw new HttpError(404, 'Conversation not found.');
  const rows = await query(
    `SELECT m.*, u.name AS sender_name FROM messages m
       LEFT JOIN users u ON u.id = m.sender_user_id
      WHERE m.org_id = $1 AND m.conversation_id = $2
      ORDER BY m.created_at ASC LIMIT $3 OFFSET $4`,
    [req.user.org_id, req.params.id, limit, offset]
  );
  return res.json({ data: rows.rows, pagination: { limit, offset } });
}));

router.post('/:id/messages', requireAuth, requirePermission('messages:write'), requireUuidParam(), asyncHandler(async (req, res) => {
  const { valid, errors, value } = validateMessage(req.body || {});
  if (!valid) throw new HttpError(400, 'Validation failed.', errors);
  const message = await withTransaction(async (client) => {
    const conv = await client.query(
      'SELECT * FROM conversations WHERE org_id = $1 AND id = $2 FOR UPDATE',
      [req.user.org_id, req.params.id]
    );
    if (!conv.rows[0]) throw new HttpError(404, 'Conversation not found.');
    const inserted = await client.query(
      `INSERT INTO messages (org_id, conversation_id, sender_type, sender_user_id, direction, kind, body, is_internal, delivery_status)
       VALUES ($1,$2,'agent',$3,'outbound',$4,$5,$6,$7) RETURNING *`,
      [req.user.org_id, req.params.id, req.user.id, value.kind, value.body, value.is_internal,
       value.is_internal ? 'received' : 'queued']
    );
    await client.query(
      `UPDATE conversations
          SET last_message_at = now(),
              first_responded_at = COALESCE(first_responded_at, CASE WHEN $3 THEN NULL ELSE now() END),
              status = CASE WHEN status = 'open' AND NOT $3 THEN 'pending' ELSE status END
        WHERE org_id = $1 AND id = $2`,
      [req.user.org_id, req.params.id, value.is_internal]
    );
    return { message: inserted.rows[0], conversation: conv.rows[0] };
  });
  const realtime = req.app.locals.realtime;
  realtime?.broadcast(req.user.org_id, 'message.created', { message: message.message }, { conversationId: req.params.id });
  realtime?.broadcast(req.user.org_id, 'conversation.updated', { conversation_id: req.params.id });
  if (!value.is_internal && message.conversation.channel_type !== 'webchat') {
    await req.app.locals.queue?.enqueue('outbound_message', {
      orgId: req.user.org_id, conversationId: req.params.id, body: value.body, source: 'agent',
    }).catch((err) => console.error('[queue] outbound enqueue failed:', err.message));
  }
  return res.status(201).json({ data: message.message });
}));

module.exports = router;
