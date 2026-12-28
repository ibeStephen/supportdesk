'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError } = require('../middleware/http');
const { pagination } = require('../lib/validation');

const router = express.Router();
router.use(requireAuth, requirePermission('reports:read'));

function dateRange(req) {
  const to = req.query.to ? new Date(req.query.to) : new Date();
  const from = req.query.from ? new Date(req.query.from) : new Date(to.getTime() - 30 * 24 * 3600 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    throw new HttpError(400, 'from/to must be valid dates with from before to.');
  }
  return { from: from.toISOString(), to: to.toISOString() };
}

// GET /api/reports/overview?from=&to=
router.get('/overview', asyncHandler(async (req, res) => {
  const { from, to } = dateRange(req);
  const org = req.user.org_id;
  const [conversations, tickets, messages, customers] = await Promise.all([
    query(`SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE status NOT IN ('resolved','closed'))::int AS open,
                  count(*) FILTER (WHERE assignee_id IS NULL AND status NOT IN ('resolved','closed'))::int AS unassigned,
                  count(*) FILTER (WHERE resolved_at BETWEEN $2 AND $3)::int AS resolved_in_range
             FROM conversations WHERE org_id = $1 AND created_at <= $3`, [org, from, to]),
    query(`SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE status NOT IN ('resolved','closed'))::int AS open,
                  count(*) FILTER (WHERE assignee_id IS NULL AND status NOT IN ('resolved','closed'))::int AS unassigned,
                  count(*) FILTER (WHERE created_at BETWEEN $2 AND $3)::int AS created_in_range,
                  count(*) FILTER (WHERE resolved_at BETWEEN $2 AND $3)::int AS resolved_in_range
             FROM tickets WHERE org_id = $1 AND created_at <= $3`, [org, from, to]),
    query(`SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE direction = 'inbound')::int AS inbound,
                  count(*) FILTER (WHERE direction = 'outbound')::int AS outbound,
                  count(*) FILTER (WHERE sender_type = 'bot')::int AS bot
             FROM messages WHERE org_id = $1 AND created_at BETWEEN $2 AND $3`, [org, from, to]),
    query('SELECT count(*)::int AS total FROM customers WHERE org_id = $1', [org]),
  ]);
  return res.json({
    data: {
      range: { from, to },
      conversations: conversations.rows[0],
      tickets: tickets.rows[0],
      messages: messages.rows[0],
      customers: customers.rows[0].total,
    },
  });
}));

// GET /api/reports/sla -- compliance, breaches, response/resolution averages.
router.get('/sla', asyncHandler(async (req, res) => {
  const { from, to } = dateRange(req);
  const org = req.user.org_id;
  const sql = (table) => `
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE first_responded_at IS NOT NULL AND first_responded_at <= first_response_due_at)::int AS first_response_met,
      count(*) FILTER (WHERE first_responded_at IS NOT NULL)::int AS first_response_measured,
      count(*) FILTER (WHERE resolved_at IS NOT NULL AND resolved_at <= resolution_due_at)::int AS resolution_met,
      count(*) FILTER (WHERE resolved_at IS NOT NULL)::int AS resolution_measured,
      count(*) FILTER (WHERE status NOT IN ('resolved','closed') AND resolution_due_at < now())::int AS currently_breached,
      round(avg(extract(epoch FROM (first_responded_at - created_at)) / 3600)
        FILTER (WHERE first_responded_at IS NOT NULL)::numeric, 2) AS avg_first_response_hours,
      round(avg(extract(epoch FROM (resolved_at - created_at)) / 3600)
        FILTER (WHERE resolved_at IS NOT NULL)::numeric, 2) AS avg_resolution_hours
    FROM ${table} WHERE org_id = $1 AND created_at BETWEEN $2 AND $3`;
  const [conversations, tickets] = await Promise.all([
    query(sql('conversations'), [org, from, to]),
    query(sql('tickets'), [org, from, to]),
  ]);
  const pct = (met, measured) => (measured ? Math.round((met / measured) * 1000) / 10 : null);
  const shape = (row) => ({
    ...row,
    first_response_compliance_pct: pct(row.first_response_met, row.first_response_measured),
    resolution_compliance_pct: pct(row.resolution_met, row.resolution_measured),
  });
  return res.json({ data: { range: { from, to }, conversations: shape(conversations.rows[0]), tickets: shape(tickets.rows[0]) } });
}));

// GET /api/reports/agents -- workload and throughput per agent.
router.get('/agents', asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT u.id, u.name, u.role, u.is_online,
            (SELECT count(*)::int FROM conversations c WHERE c.assignee_id = u.id AND c.status NOT IN ('resolved','closed')) AS open_conversations,
            (SELECT count(*)::int FROM tickets t WHERE t.assignee_id = u.id AND t.status NOT IN ('resolved','closed')) AS open_tickets,
            (SELECT count(*)::int FROM tickets t WHERE t.assignee_id = u.id AND t.resolved_at > now() - interval '30 days') AS tickets_resolved_30d,
            (SELECT count(*)::int FROM messages m WHERE m.sender_user_id = u.id AND m.created_at > now() - interval '30 days') AS messages_sent_30d
       FROM users u
      WHERE u.org_id = $1 AND u.is_active AND u.role IN ('owner','admin','agent')
      ORDER BY ((SELECT count(*) FROM conversations c WHERE c.assignee_id = u.id AND c.status NOT IN ('resolved','closed'))
                    + (SELECT count(*) FROM tickets t WHERE t.assignee_id = u.id AND t.status NOT IN ('resolved','closed'))) DESC,
                   u.name ASC`,
    [req.user.org_id]
  );
  return res.json({ data: rows.rows });
}));

// GET /api/reports/channels -- volume per channel type.
router.get('/channels', asyncHandler(async (req, res) => {
  const { from, to } = dateRange(req);
  const rows = await query(
    `SELECT channel_type, count(*)::int AS conversations,
            count(*) FILTER (WHERE status NOT IN ('resolved','closed'))::int AS open
       FROM conversations
      WHERE org_id = $1 AND created_at BETWEEN $2 AND $3
      GROUP BY channel_type ORDER BY conversations DESC`,
    [req.user.org_id, from, to]
  );
  return res.json({ data: rows.rows });
}));

// GET /api/reports/volume?days=30 -- daily conversation/ticket volume.
router.get('/volume', asyncHandler(async (req, res) => {
  let days = Number.parseInt(req.query.days, 10);
  if (!Number.isFinite(days) || days < 1) days = 30;
  days = Math.min(days, 365);
  const rows = await query(
    `SELECT day::date AS date,
            (SELECT count(*)::int FROM conversations c WHERE c.org_id = $1 AND c.created_at::date = day::date) AS conversations,
            (SELECT count(*)::int FROM tickets t WHERE t.org_id = $1 AND t.created_at::date = day::date) AS tickets
       FROM generate_series(current_date - ($2::int - 1), current_date, interval '1 day') AS day
      ORDER BY day ASC`,
    [req.user.org_id, days]
  );
  return res.json({ data: rows.rows });
}));

// GET /api/reports/audit -- recent audit trail (admin/owner via audit:read).
router.get('/audit', requirePermission('audit:read'), asyncHandler(async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const rows = await query(
    `SELECT a.*, u.name AS actor_name FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.org_id = $1 ORDER BY a.created_at DESC LIMIT $2 OFFSET $3`,
    [req.user.org_id, limit, offset]
  );
  return res.json({ data: rows.rows, pagination: { limit, offset } });
}));

module.exports = router;
