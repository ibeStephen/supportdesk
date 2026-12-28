'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError, requireUuidParam } = require('../middleware/http');
const { pagination, isUuid } = require('../lib/validation');
const { validateTicketInput, canTransition, STATUSES, PRIORITIES, CATEGORIES } = require('../lib/tickets');
const { slaDeadlines, evaluateSla } = require('../lib/sla');
const { assignNext } = require('../services/assignmentService');
const { runAutomations } = require('../services/automationRunner');
const { auditFromReq } = require('../lib/audit');

const router = express.Router();
const SELECT_TICKET = `
  SELECT t.*, r.name AS requester_name, a.name AS assignee_name,
         d.name AS department_name, tm.name AS team_name, cu.name AS customer_name
    FROM tickets t
    LEFT JOIN users r ON r.id = t.requester_id
    LEFT JOIN users a ON a.id = t.assignee_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN teams tm ON tm.id = t.team_id
    LEFT JOIN customers cu ON cu.id = t.customer_id`;

const decorate = (row) => ({ ...row, sla: evaluateSla(row) });

/** Requesters only ever see their own tickets; staff see the whole org. */
function scopeWhere(req, where, params) {
  if (req.user.role === 'requester') {
    params.push(req.user.id);
    where.push('t.requester_id = $' + params.length);
  }
}

router.get('/', requireAuth, requirePermission('tickets:read'), asyncHandler(async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const where = ['t.org_id = $1'];
  const params = [req.user.org_id];
  scopeWhere(req, where, params);
  const filters = { status: 't.status', priority: 't.priority', category: 't.category', assignee_id: 't.assignee_id', department_id: 't.department_id', team_id: 't.team_id' };
  for (const [param, column] of Object.entries(filters)) {
    if (req.query[param]) { params.push(req.query[param]); where.push(column + ' = $' + params.length); }
  }
  if (req.query.unassigned === 'true') where.push('t.assignee_id IS NULL');
  if (req.query.q) {
    params.push('%' + String(req.query.q).slice(0, 100) + '%');
    where.push('(t.title ILIKE $' + params.length + ' OR t.description ILIKE $' + params.length + ')');
  }
  const whereSql = where.join(' AND ');
  const total = await query(`SELECT count(*)::int AS count FROM tickets t WHERE ${whereSql}`, params);
  const rows = await query(
    `${SELECT_TICKET} WHERE ${whereSql} ORDER BY t.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return res.json({ data: rows.rows.map(decorate), pagination: { limit, offset, total: total.rows[0].count } });
}));

router.post('/', requireAuth, requirePermission('tickets:write'), asyncHandler(async (req, res) => {
  const { valid, errors, value } = validateTicketInput(req.body || {});
  if (!valid) throw new HttpError(400, 'Validation failed.', errors);
  const body = req.body || {};
  // Requesters raise tickets for themselves; staff may raise for a customer/user.
  const requesterId = req.user.role === 'requester' ? req.user.id
    : (isUuid(body.requester_id) ? body.requester_id : (body.customer_id ? null : req.user.id));
  const customerId = isUuid(body.customer_id) ? body.customer_id : null;
  const deadlines = slaDeadlines(new Date(), value.priority);
  const result = await query(
    `INSERT INTO tickets
       (org_id, conversation_id, customer_id, title, description, category, priority,
        requester_id, assignee_id, department_id, team_id, asset_id, tags,
        first_response_due_at, resolution_due_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [req.user.org_id, isUuid(body.conversation_id) ? body.conversation_id : null, customerId,
     value.title, value.description, value.category, value.priority, requesterId,
     isUuid(body.assignee_id) ? body.assignee_id : null,
     isUuid(value.department_id) ? value.department_id : null,
     isUuid(body.team_id) ? body.team_id : null,
     isUuid(value.asset_id) ? value.asset_id : null,
     Array.isArray(body.tags) ? body.tags.filter((t) => typeof t === 'string').slice(0, 20) : [],
     deadlines.firstResponseDueAt, deadlines.resolutionDueAt]
  );
  const ticket = result.rows[0];
  const deps = { query, queue: req.app.locals.queue, realtime: req.app.locals.realtime };
  await runAutomations(deps, { orgId: req.user.org_id, triggerType: 'ticket_created', context: ticket });
  req.app.locals.realtime?.broadcast(req.user.org_id, 'ticket.created', { ticket: decorate(ticket) });
  await auditFromReq(query, req, 'ticket.create', 'ticket', ticket.id, { priority: ticket.priority });
  return res.status(201).json({ data: decorate(ticket) });
}));

async function loadTicket(req) {
  const where = ['t.org_id = $1', 't.id = $2'];
  const params = [req.user.org_id, req.params.id];
  scopeWhere(req, where, params);
  const result = await query(`${SELECT_TICKET} WHERE ${where.join(' AND ')}`, params);
  if (!result.rows[0]) throw new HttpError(404, 'Ticket not found.');
  return result.rows[0];
}

router.get('/:id', requireAuth, requirePermission('tickets:read'), requireUuidParam(), asyncHandler(async (req, res) => {
  const ticket = await loadTicket(req);
  const comments = await query(
    `SELECT c.*, u.name AS author_name FROM ticket_comments c
       LEFT JOIN users u ON u.id = c.author_id
      WHERE c.org_id = $1 AND c.ticket_id = $2
        AND ($3 OR NOT c.is_internal)
      ORDER BY c.created_at ASC`,
    [req.user.org_id, req.params.id, req.user.role !== 'requester']
  );
  return res.json({ data: { ...decorate(ticket), comments: comments.rows } });
}));

router.patch('/:id', requireAuth, requirePermission('tickets:write'), requireUuidParam(), asyncHandler(async (req, res) => {
  const existing = await loadTicket(req);
  const body = req.body || {};
  const allowed = {};
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.trim().length < 3) throw new HttpError(400, 'Title must be at least 3 characters.');
    allowed.title = body.title.trim().slice(0, 200);
  }
  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.trim().length < 10) throw new HttpError(400, 'Description must be at least 10 characters.');
    allowed.description = body.description.trim().slice(0, 5000);
  }
  if (body.category !== undefined) {
    if (!CATEGORIES.includes(body.category)) throw new HttpError(400, 'Unknown category.');
    allowed.category = body.category;
  }
  if (body.priority !== undefined) {
    if (!PRIORITIES.includes(body.priority)) throw new HttpError(400, 'Unknown priority.');
    allowed.priority = body.priority;
  }
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Unknown status.');
    if (!canTransition(existing.status, body.status)) {
      throw new HttpError(409, `Cannot move a ticket from ${existing.status} to ${body.status}.`);
    }
    allowed.status = body.status;
  }
  // Assignment/department changes are staff-only.
  if (req.user.role !== 'requester') {
    for (const field of ['assignee_id', 'department_id', 'team_id', 'asset_id']) {
      if (body[field] !== undefined) {
        if (body[field] !== null && !isUuid(body[field])) throw new HttpError(400, field + ' must be a valid id.');
        allowed[field] = body[field];
      }
    }
    if (body.tags !== undefined) {
      if (!Array.isArray(body.tags)) throw new HttpError(400, 'tags must be an array.');
      allowed.tags = body.tags.filter((t) => typeof t === 'string').slice(0, 20);
    }
  }
  const names = Object.keys(allowed);
  if (!names.length) throw new HttpError(400, 'No updatable fields supplied.');
  const sets = names.map((n, i) => n + ' = $' + (i + 3));
  if (allowed.status === 'resolved' || allowed.status === 'closed') sets.push('resolved_at = COALESCE(resolved_at, now())');
  if (allowed.status === 'open') sets.push('resolved_at = NULL');
  const result = await query(
    `UPDATE tickets SET ${sets.join(', ')} WHERE org_id = $1 AND id = $2 RETURNING *`,
    [req.user.org_id, req.params.id, ...names.map((n) => allowed[n])]
  );
  const deps = { query, queue: req.app.locals.queue, realtime: req.app.locals.realtime };
  await runAutomations(deps, { orgId: req.user.org_id, triggerType: 'ticket_updated', context: result.rows[0] });
  req.app.locals.realtime?.broadcast(req.user.org_id, 'ticket.updated', { ticket: decorate(result.rows[0]) });
  await auditFromReq(query, req, 'ticket.update', 'ticket', req.params.id, { fields: names });
  return res.json({ data: decorate(result.rows[0]) });
}));

router.post('/:id/assign-auto', requireAuth, requirePermission('tickets:assign'), requireUuidParam(), asyncHandler(async (req, res) => {
  const ticket = await loadTicket(req);
  const agent = await assignNext(query, {
    orgId: req.user.org_id,
    teamId: isUuid(req.body?.team_id) ? req.body.team_id : ticket.team_id,
    strategy: req.body?.strategy,
    skills: Array.isArray(req.body?.skills) ? req.body.skills : undefined,
  });
  if (!agent) throw new HttpError(409, 'No eligible agent is available for assignment.');
  const result = await query(
    'UPDATE tickets SET assignee_id = $3 WHERE org_id = $1 AND id = $2 RETURNING *',
    [req.user.org_id, req.params.id, agent.id]
  );
  req.app.locals.realtime?.broadcast(req.user.org_id, 'ticket.updated', { ticket: decorate(result.rows[0]) });
  await auditFromReq(query, req, 'ticket.assign', 'ticket', req.params.id, { assignee_id: agent.id, strategy: 'auto' });
  return res.json({ data: decorate(result.rows[0]), assignee: { id: agent.id, name: agent.name } });
}));

router.delete('/:id', requireAuth, requirePermission('tickets:delete'), requireUuidParam(), asyncHandler(async (req, res) => {
  const result = await query('DELETE FROM tickets WHERE org_id = $1 AND id = $2 RETURNING id', [req.user.org_id, req.params.id]);
  if (!result.rows[0]) throw new HttpError(404, 'Ticket not found.');
  await auditFromReq(query, req, 'ticket.delete', 'ticket', req.params.id);
  return res.status(204).send();
}));

router.post('/:id/comments', requireAuth, requirePermission('tickets:write'), requireUuidParam(), asyncHandler(async (req, res) => {
  await loadTicket(req); // existence + requester scoping
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!body || body.length > 10000) throw new HttpError(400, 'Comment body must be 1-10000 characters.');
  const isInternal = req.user.role !== 'requester' && req.body.is_internal === true;
  const result = await query(
    `INSERT INTO ticket_comments (org_id, ticket_id, author_id, body, is_internal)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [req.user.org_id, req.params.id, req.user.id, body, isInternal]
  );
  if (req.user.role !== 'requester') {
    await query(
      'UPDATE tickets SET first_responded_at = COALESCE(first_responded_at, now()) WHERE org_id = $1 AND id = $2',
      [req.user.org_id, req.params.id]
    );
  }
  req.app.locals.realtime?.broadcast(req.user.org_id, 'ticket.comment', { ticket_id: req.params.id, comment: result.rows[0] });
  return res.status(201).json({ data: result.rows[0] });
}));

module.exports = router;
