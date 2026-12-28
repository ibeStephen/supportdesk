'use strict';

const { evaluateSla, avgResolutionHours, slaCompliancePct } = require('./sla');

/** Pure report aggregation over ticket/conversation rows (SQL does the same
 *  at scale in routes/reports.js; this is the testable reference logic). */

function countBy(rows, field) {
  const out = {};
  for (const row of rows || []) {
    const key = row[field] ?? 'unknown';
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

function summarise(rows, now = new Date()) {
  const list = Array.isArray(rows) ? rows : [];
  let breached = 0;
  let atRisk = 0;
  let unassigned = 0;
  for (const row of list) {
    const sla = evaluateSla(row, now);
    if (sla.breached) breached += 1;
    else if (sla.atRisk) atRisk += 1;
    const active = !['resolved', 'closed'].includes(row.status);
    if (active && !row.assignee_id) unassigned += 1;
  }
  return {
    total: list.length,
    byStatus: countBy(list, 'status'),
    byPriority: countBy(list, 'priority'),
    byChannel: countBy(list, 'channel_type'),
    breached,
    atRisk,
    unassigned,
    avgResolutionHours: Math.round(avgResolutionHours(list) * 100) / 100,
    slaCompliancePct: slaCompliancePct(list, now),
  };
}

/** Group rows into per-day buckets (UTC date) for volume charts. */
function volumeByDay(rows, field = 'created_at') {
  const out = {};
  for (const row of rows || []) {
    const d = row[field] instanceof Date ? row[field] : new Date(row[field]);
    if (Number.isNaN(d.getTime())) continue;
    const day = d.toISOString().slice(0, 10);
    out[day] = (out[day] || 0) + 1;
  }
  return Object.entries(out).sort().map(([date, count]) => ({ date, count }));
}

module.exports = { countBy, summarise, volumeByDay };
