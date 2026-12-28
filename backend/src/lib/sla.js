'use strict';

/**
 * SLA engine. Pure logic: given a priority and timestamps it computes
 * first-response and resolution deadlines and classifies an item as
 * met / ok / at_risk / breached. No I/O, so it runs in unit tests with
 * no database and no installed packages.
 *
 * Resolution targets (hours) are the original SupportDesk policy and are
 * mirrored in the README SLA table. First-response targets are stricter.
 */
const SLA_HOURS = Object.freeze({ critical: 4, high: 8, medium: 24, low: 72 });
const FIRST_RESPONSE_HOURS = Object.freeze({ critical: 0.5, high: 1, medium: 4, low: 8 });
const PRIORITIES = Object.freeze(Object.keys(SLA_HOURS));
const HOUR_MS = 60 * 60 * 1000;
/** Fraction of the window left at which an open item counts as at risk. */
const AT_RISK_FRACTION = 0.2;

function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function deadlineFrom(createdAt, hours) {
  const created = toDate(createdAt);
  if (!created || typeof hours !== 'number') return null;
  return new Date(created.getTime() + hours * HOUR_MS);
}

/** Resolution deadline for a ticket/conversation created at `createdAt`. */
function slaDeadline(createdAt, priority) {
  return deadlineFrom(createdAt, SLA_HOURS[priority]);
}

function firstResponseDeadline(createdAt, priority) {
  return deadlineFrom(createdAt, FIRST_RESPONSE_HOURS[priority]);
}

/** Both deadlines at once, as stored on tickets/conversations rows. */
function slaDeadlines(createdAt, priority) {
  return {
    firstResponseDueAt: firstResponseDeadline(createdAt, priority),
    resolutionDueAt: slaDeadline(createdAt, priority),
  };
}

const createdOf = (t) => (t ? t.created_at || t.createdAt : null);
const resolvedOf = (t) => (t ? t.resolved_at || t.resolvedAt : null);
const firstResponseOf = (t) => (t ? t.first_responded_at || t.firstResponseAt : null);
const isResolved = (t) => Boolean(t) && (t.status === 'resolved' || t.status === 'closed');

/**
 * Classify one deadline. `doneAt` is when the obligation was met (or null).
 * Returns 'met' | 'breached' | 'at_risk' | 'ok' | 'unknown'.
 */
function classifyDeadline(createdAt, dueAt, doneAt, now = new Date()) {
  const created = toDate(createdAt);
  const due = toDate(dueAt);
  if (!created || !due) return 'unknown';
  const done = toDate(doneAt);
  if (done) return done.getTime() <= due.getTime() ? 'met' : 'breached';
  const ref = toDate(now);
  if (!ref) return 'unknown';
  if (ref.getTime() > due.getTime()) return 'breached';
  const windowMs = due.getTime() - created.getTime();
  if (windowMs > 0 && due.getTime() - ref.getTime() <= windowMs * AT_RISK_FRACTION) return 'at_risk';
  return 'ok';
}

/**
 * Full SLA picture for a ticket or conversation row. Explicit *_due_at
 * columns win; otherwise deadlines are derived from priority + created_at.
 */
function evaluateSla(item, now = new Date()) {
  if (!item) return { firstResponse: 'unknown', resolution: 'unknown', breached: false, atRisk: false };
  const created = createdOf(item);
  const frDue = item.first_response_due_at || firstResponseDeadline(created, item.priority);
  const resDue = item.resolution_due_at || item.sla_due_at || slaDeadline(created, item.priority);
  const firstResponse = classifyDeadline(created, frDue, firstResponseOf(item), now);
  const resolution = classifyDeadline(created, resDue, isResolved(item) ? resolvedOf(item) : null, now);
  return {
    firstResponse,
    resolution,
    firstResponseDueAt: toDate(frDue),
    resolutionDueAt: toDate(resDue),
    breached: firstResponse === 'breached' || resolution === 'breached',
    atRisk: firstResponse === 'at_risk' || resolution === 'at_risk',
  };
}

/** Backwards-compatible boolean used by stats and older callers. */
function isBreached(ticket, now = new Date()) {
  if (!ticket) return false;
  const deadline = slaDeadline(createdOf(ticket), ticket.priority);
  if (!deadline) return false;
  if (isResolved(ticket)) {
    const resolvedAt = toDate(resolvedOf(ticket));
    return resolvedAt ? resolvedAt.getTime() > deadline.getTime() : false;
  }
  const ref = toDate(now);
  return ref ? ref.getTime() > deadline.getTime() : false;
}

function timeRemainingMs(ticket, now = new Date()) {
  if (!ticket) return null;
  const deadline = slaDeadline(createdOf(ticket), ticket.priority);
  const ref = toDate(now);
  if (!deadline || !ref) return null;
  return deadline.getTime() - ref.getTime();
}

function avgResolutionHours(tickets) {
  if (!Array.isArray(tickets)) return 0;
  const durations = [];
  for (const ticket of tickets) {
    const created = toDate(createdOf(ticket));
    const resolved = toDate(resolvedOf(ticket));
    if (created && resolved && resolved >= created) durations.push((resolved.getTime() - created.getTime()) / HOUR_MS);
  }
  if (!durations.length) return 0;
  return durations.reduce((a, b) => a + b, 0) / durations.length;
}

/** Percentage (0-100) of resolved items that met their resolution SLA. */
function slaCompliancePct(tickets, now = new Date()) {
  const resolved = (Array.isArray(tickets) ? tickets : []).filter((t) => isResolved(t) && resolvedOf(t));
  if (!resolved.length) return null;
  const met = resolved.filter((t) => !isBreached(t, now)).length;
  return Math.round((met / resolved.length) * 1000) / 10;
}

module.exports = {
  SLA_HOURS, FIRST_RESPONSE_HOURS, PRIORITIES, AT_RISK_FRACTION,
  slaDeadline, firstResponseDeadline, slaDeadlines,
  classifyDeadline, evaluateSla, isBreached, timeRemainingMs,
  avgResolutionHours, slaCompliancePct,
};
