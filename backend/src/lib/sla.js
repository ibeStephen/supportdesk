'use strict';

/**
 * SLA policy, expressed as target resolution hours per priority.
 * These values are mirrored in the README SLA policy table.
 */
const SLA_HOURS = Object.freeze({
  critical: 4,
  high: 8,
  medium: 24,
  low: 72,
});

const HOUR_MS = 60 * 60 * 1000;

function toDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Return the SLA deadline for a ticket created at createdAt.
 * Returns null when the priority or date is not recognised.
 */
function slaDeadline(createdAt, priority) {
  const hours = SLA_HOURS[priority];
  const created = toDate(createdAt);
  if (hours === undefined || !created) return null;
  return new Date(created.getTime() + hours * HOUR_MS);
}

function ticketCreatedAt(ticket) {
  if (!ticket) return null;
  return ticket.created_at || ticket.createdAt || null;
}

function ticketResolvedAt(ticket) {
  if (!ticket) return null;
  return ticket.resolved_at || ticket.resolvedAt || null;
}

function isResolved(ticket) {
  return Boolean(ticket) && (ticket.status === 'resolved' || ticket.status === 'closed');
}

/**
 * A ticket breaches its SLA when the deadline passes before resolution.
 * For resolved tickets the resolution time is compared with the deadline.
 * For open tickets the supplied now value is compared with the deadline.
 */
function isBreached(ticket, now = new Date()) {
  if (!ticket) return false;
  const deadline = slaDeadline(ticketCreatedAt(ticket), ticket.priority);
  if (!deadline) return false;

  if (isResolved(ticket)) {
    const resolvedAt = toDate(ticketResolvedAt(ticket));
    if (!resolvedAt) return false;
    return resolvedAt.getTime() > deadline.getTime();
  }

  const reference = toDate(now);
  if (!reference) return false;
  return reference.getTime() > deadline.getTime();
}

/**
 * Milliseconds left before the SLA deadline. Negative when overdue.
 * Returns null when the deadline cannot be worked out.
 */
function timeRemainingMs(ticket, now = new Date()) {
  if (!ticket) return null;
  const deadline = slaDeadline(ticketCreatedAt(ticket), ticket.priority);
  const reference = toDate(now);
  if (!deadline || !reference) return null;
  return deadline.getTime() - reference.getTime();
}

/**
 * Average resolution time in hours across resolved tickets.
 * Tickets without both timestamps are ignored.
 * Returns 0 when there is nothing to average.
 */
function avgResolutionHours(tickets) {
  if (!Array.isArray(tickets)) return 0;
  const durations = [];
  for (const ticket of tickets) {
    const created = toDate(ticketCreatedAt(ticket));
    const resolved = toDate(ticketResolvedAt(ticket));
    if (created && resolved && resolved >= created) {
      durations.push((resolved.getTime() - created.getTime()) / HOUR_MS);
    }
  }
  if (durations.length === 0) return 0;
  const total = durations.reduce((sum, value) => sum + value, 0);
  return total / durations.length;
}

module.exports = {
  SLA_HOURS,
  slaDeadline,
  isBreached,
  timeRemainingMs,
  avgResolutionHours,
};
