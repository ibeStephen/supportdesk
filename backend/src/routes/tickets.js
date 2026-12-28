'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth } = require('../middleware/auth');
const {
  STATUSES,
  PRIORITIES,
  CATEGORIES,
  validateTicketInput,
  canTransition,
} = require('../lib/tickets');
const { slaDeadline, isBreached } = require('../lib/sla');

const router = express.Router();

const SELECT_TICKET = `
  SELECT t.id, t.title, t.description, t.category, t.priority, t.status,
         t.requester_id, t.assignee_id, t.department_id, t.asset_id,
         t.created_at, t.updated_at, t.resolved_at,
         r.name AS requester_name,
         a.name AS assignee_name,
         d.name AS department_name,
         ast.asset_tag AS asset_tag
    FROM tickets t
    LEFT JOIN users r ON r.id = t.requester_id
    LEFT JOIN users a ON a.id = t.assignee_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN assets ast ON ast.id = t.asset_id`;

function withSla(ticket) {
  const deadline = slaDeadline(ticket.created_at, ticket.priority);
  return {
    ...ticket,
    sla_deadline: deadline ? deadline.toISOString() : null,
    sla_breached: isBreached(ticket),
  };
}

async function logActivity(ticketId, userId, action, detail) {
  await query(
    'INSERT INTO activity_log (ticket_id, user_id, action, detail) VALUES ($1, $2, $3, $4)',
    [ticketId, userId, action, detail || null]
  );
}

function parseId(raw) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// GET /api/tickets
// Filters: status, priority, category, assignee, search.
// Requesters only ever see their own tickets.
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const conditions = [];
    const params = [];

    if (req.user.role === 'requester') {
      params.push(req.user.id);
      conditions.push('t.requester_id = $' + params.length);
    }
    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      if (!STATUSES.includes(req.query.status)) {
        return res.status(400).json({ error: 'Status must be one of: ' + STATUSES.join(', ') + '.' });
      }
      params.push(req.query.status);
      conditions.push('t.status = $' + params.length);
    }
    if (typeof req.query.priority === 'string' && req.query.priority.trim()) {
      if (!PRIORITIES.includes(req.query.priority)) {
        return res.status(400).json({ error: 'Priority must be one of: ' + PRIORITIES.join(', ') + '.' });
      }
      params.push(req.query.priority);
      conditions.push('t.priority = $' + params.length);
    }
    if (typeof req.query.category === 'string' && req.query.category.trim()) {
      if (!CATEGORIES.includes(req.query.category)) {
        return res.status(400).json({ error: 'Category must be one of: ' + CATEGORIES.join(', ') + '.' });
      }
      params.push(req.query.category);
      conditions.push('t.category = $' + params.length);
    }
    if (req.query.assignee !== undefined && req.query.assignee !== '') {
      if (req.query.assignee === 'unassigned') {
        conditions.push('t.assignee_id IS NULL');
      } else {
        const assigneeId = parseId(req.query.assignee);
        if (!assigneeId) {
          return res.status(400).json({ error: 'Assignee must be a user id or the word unassigned.' });
        }
        params.push(assigneeId);
        conditions.push('t.assignee_id = $' + params.length);
      }
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      params.push('%' + req.query.search.trim() + '%');
      const ref = '$' + params.length;
      conditions.push('(t.title ILIKE ' + ref + ' OR t.description ILIKE ' + ref + ')');
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const result = await query(
      SELECT_TICKET + ' ' + where + ' ORDER BY t.created_at DESC LIMIT 200',
      params
    );
    return res.json({ tickets: result.rows.map(withSla) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/tickets
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const check = validateTicketInput(req.body || {});
    if (!check.valid) {
      return res.status(400).json({ error: check.errors.join(' '), errors: check.errors });
    }
    const value = check.value;
    const result = await query(
      `INSERT INTO tickets
         (title, description, category, priority, status, requester_id,
          department_id, asset_id)
       VALUES ($1, $2, $3, $4, 'open', $5, $6, $7)
       RETURNING id`,
      [
        value.title,
        value.description,
        value.category,
        value.priority,
        req.user.id,
        value.department_id || req.user.department_id || null,
        value.asset_id,
      ]
    );
    const id = result.rows[0].id;
    await logActivity(id, req.user.id, 'created', 'Ticket created with priority ' + value.priority);
    const created = await query(SELECT_TICKET + ' WHERE t.id = $1', [id]);
    return res.status(201).json({ ticket: withSla(created.rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// GET /api/tickets/:id  including comments and activity
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Ticket id must be a positive whole number.' });

    const result = await query(SELECT_TICKET + ' WHERE t.id = $1', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }
    const ticket = result.rows[0];
    if (req.user.role === 'requester' && ticket.requester_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only view your own tickets.' });
    }

    const comments = await query(
      `SELECT c.id, c.ticket_id, c.body, c.is_internal, c.created_at,
              u.id AS author_id, u.name AS author_name, u.role AS author_role
         FROM ticket_comments c
         JOIN users u ON u.id = c.author_id
        WHERE c.ticket_id = $1
        ORDER BY c.created_at ASC`,
      [id]
    );
    const visibleComments = req.user.role === 'requester'
      ? comments.rows.filter((comment) => !comment.is_internal)
      : comments.rows;

    const activity = await query(
      `SELECT l.id, l.action, l.detail, l.created_at, u.name AS user_name
         FROM activity_log l
         LEFT JOIN users u ON u.id = l.user_id
        WHERE l.ticket_id = $1
        ORDER BY l.created_at ASC`,
      [id]
    );

    return res.json({
      ticket: withSla(ticket),
      comments: visibleComments,
      activity: activity.rows,
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/tickets/:id  status, priority and assignee changes
router.patch('/:id', requireAuth, async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Ticket id must be a positive whole number.' });

    const current = await query('SELECT * FROM tickets WHERE id = $1', [id]);
    if (current.rows.length === 0) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }
    const ticket = current.rows[0];

    if (req.user.role === 'requester') {
      return res.status(403).json({ error: 'Only support staff can update ticket fields.' });
    }

    const updates = [];
    const params = [];
    const notes = [];

    if (req.body.status !== undefined) {
      if (!STATUSES.includes(req.body.status)) {
        return res.status(400).json({ error: 'Status must be one of: ' + STATUSES.join(', ') + '.' });
      }
      if (!canTransition(ticket.status, req.body.status)) {
        return res.status(400).json({
          error: 'A ticket cannot move from ' + ticket.status + ' to ' + req.body.status + '.',
        });
      }
      params.push(req.body.status);
      updates.push('status = $' + params.length);
      notes.push('Status changed from ' + ticket.status + ' to ' + req.body.status);
      if (req.body.status === 'resolved' || req.body.status === 'closed') {
        updates.push('resolved_at = COALESCE(resolved_at, now())');
      }
      if (req.body.status === 'open') {
        updates.push('resolved_at = NULL');
      }
    }

    if (req.body.priority !== undefined) {
      if (!PRIORITIES.includes(req.body.priority)) {
        return res.status(400).json({ error: 'Priority must be one of: ' + PRIORITIES.join(', ') + '.' });
      }
      params.push(req.body.priority);
      updates.push('priority = $' + params.length);
      notes.push('Priority changed from ' + ticket.priority + ' to ' + req.body.priority);
    }

    if (req.body.assignee_id !== undefined) {
      const assigneeId = req.body.assignee_id === null || req.body.assignee_id === ''
        ? null
        : parseId(req.body.assignee_id);
      if (req.body.assignee_id !== null && req.body.assignee_id !== '' && !assigneeId) {
        return res.status(400).json({ error: 'Assignee id must be a positive whole number or null.' });
      }
      params.push(assigneeId);
      updates.push('assignee_id = $' + params.length);
      notes.push(assigneeId ? 'Assigned to user ' + assigneeId : 'Assignment removed');
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'Provide status, priority or assignee_id to update.' });
    }

    params.push(id);
    await query(
      'UPDATE tickets SET ' + updates.join(', ') +
        ', updated_at = now() WHERE id = $' + params.length,
      params
    );
    for (const note of notes) {
      await logActivity(id, req.user.id, 'updated', note);
    }

    const updated = await query(SELECT_TICKET + ' WHERE t.id = $1', [id]);
    return res.json({ ticket: withSla(updated.rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/tickets/:id/comments
router.post('/:id/comments', requireAuth, async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Ticket id must be a positive whole number.' });

    const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
    if (body.length < 1) {
      return res.status(400).json({ error: 'Comment body is required.' });
    }
    if (body.length > 5000) {
      return res.status(400).json({ error: 'Comment must be 5000 characters or fewer.' });
    }

    const ticketResult = await query('SELECT id, requester_id FROM tickets WHERE id = $1', [id]);
    if (ticketResult.rows.length === 0) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }
    if (req.user.role === 'requester' && ticketResult.rows[0].requester_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only comment on your own tickets.' });
    }

    // Internal notes are for support staff only.
    const isInternal = req.body.is_internal === true && req.user.role !== 'requester';

    const result = await query(
      `INSERT INTO ticket_comments (ticket_id, author_id, body, is_internal)
       VALUES ($1, $2, $3, $4)
       RETURNING id, ticket_id, body, is_internal, created_at`,
      [id, req.user.id, body, isInternal]
    );
    await logActivity(id, req.user.id, 'commented', isInternal ? 'Internal note added' : 'Comment added');
    await query('UPDATE tickets SET updated_at = now() WHERE id = $1', [id]);

    return res.status(201).json({
      comment: {
        ...result.rows[0],
        author_id: req.user.id,
        author_name: req.user.name,
        author_role: req.user.role,
      },
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
