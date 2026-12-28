'use strict';

const { evaluateSla } = require('../lib/sla');

/**
 * Periodic SLA sweep: finds open conversations/tickets that are at risk or
 * breached, broadcasts an alert to the org's sockets and enqueues a
 * notification job. Read-only against domain tables, so it is safe to run
 * on every instance (alerts may duplicate; run it on one instance or accept
 * that, see SLA_SWEEP_INTERVAL_MS).
 */
async function runSlaSweep({ query, queue, realtime }, now = new Date()) {
  const summary = { checked: 0, atRisk: 0, breached: 0 };
  for (const table of ['conversations', 'tickets']) {
    const result = await query(
      `SELECT id, org_id, priority, status, assignee_id, created_at,
              first_response_due_at, resolution_due_at, first_responded_at, resolved_at
         FROM ${table}
        WHERE status NOT IN ('resolved', 'closed')
          AND resolution_due_at IS NOT NULL
          AND resolution_due_at < $1::timestamptz + interval '2 hours'
        ORDER BY resolution_due_at ASC LIMIT 500`,
      [now.toISOString()]
    );
    for (const row of result.rows) {
      summary.checked += 1;
      const sla = evaluateSla(row, now);
      if (!sla.breached && !sla.atRisk) continue;
      if (sla.breached) summary.breached += 1; else summary.atRisk += 1;
      const event = sla.breached ? 'sla.breached' : 'sla.at_risk';
      if (realtime) realtime.broadcast(row.org_id, event, { entity: table, id: row.id, priority: row.priority, assignee_id: row.assignee_id });
      if (queue) await queue.enqueue('notify', { orgId: row.org_id, message: `${table} ${row.id} SLA ${sla.breached ? 'breached' : 'at risk'}`, entityId: row.id });
    }
  }
  return summary;
}

function startSlaSweep(deps, intervalMs) {
  if (!intervalMs || intervalMs <= 0) return null;
  const timer = setInterval(() => {
    runSlaSweep(deps).catch((err) => console.error('[sla-sweep]', err.message));
  }, intervalMs);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { runSlaSweep, startSlaSweep };
