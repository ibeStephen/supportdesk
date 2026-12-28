'use strict';

const { isBreached, avgResolutionHours } = require('./sla');

const STATUSES = Object.freeze(['open', 'in_progress', 'on_hold', 'resolved', 'closed']);
const PRIORITIES = Object.freeze(['low', 'medium', 'high', 'critical']);
const CATEGORIES = Object.freeze([
  'hardware',
  'network',
  'software',
  'email',
  'telephony',
  'security',
  'facilities',
  'general',
  'billing',
  'account',
  'technical',
]);

/**
 * Allowed status workflow. A ticket can be reopened from resolved or
 * closed back to open, which matches everyday helpdesk practice.
 */
const TRANSITIONS = Object.freeze({
  open: Object.freeze(['in_progress', 'on_hold', 'resolved', 'closed']),
  in_progress: Object.freeze(['on_hold', 'resolved', 'closed', 'open']),
  on_hold: Object.freeze(['open', 'in_progress', 'closed']),
  resolved: Object.freeze(['closed', 'open']),
  closed: Object.freeze(['open']),
});

function canTransition(from, to) {
  if (from === to) return true;
  const allowed = TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate input for creating a ticket.
 * Returns an object with valid flag, a list of error strings,
 * and a cleaned value object when valid.
 */
function validateTicketInput(input) {
  const errors = [];
  const data = input && typeof input === 'object' ? input : {};

  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (title.length < 3) errors.push('Title must be at least 3 characters long.');
  if (title.length > 200) errors.push('Title must be 200 characters or fewer.');

  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (description.length < 10) {
    errors.push('Description must be at least 10 characters long.');
  }
  if (description.length > 5000) {
    errors.push('Description must be 5000 characters or fewer.');
  }

  const category = data.category === undefined ? 'hardware' : data.category;
  if (!CATEGORIES.includes(category)) {
    errors.push('Category must be one of: ' + CATEGORIES.join(', ') + '.');
  }

  const priority = data.priority === undefined ? 'medium' : data.priority;
  if (!PRIORITIES.includes(priority)) {
    errors.push('Priority must be one of: ' + PRIORITIES.join(', ') + '.');
  }

  let departmentId = null;
  if (data.department_id !== undefined && data.department_id !== null && data.department_id !== '') {
    departmentId = /^\d+$/.test(String(data.department_id)) ? Number(data.department_id) : data.department_id;
    if ((typeof departmentId === 'number' && departmentId <= 0) || (typeof departmentId === 'string' && !departmentId) || (typeof departmentId !== 'number' && typeof departmentId !== 'string')) {
      errors.push('Department id must be a valid id.');
      departmentId = null;
    }
  }

  let assetId = null;
  if (data.asset_id !== undefined && data.asset_id !== null && data.asset_id !== '') {
    assetId = /^\d+$/.test(String(data.asset_id)) ? Number(data.asset_id) : data.asset_id;
    if ((typeof assetId === 'number' && assetId <= 0) || (typeof assetId === 'string' && !assetId) || (typeof assetId !== 'number' && typeof assetId !== 'string')) {
      errors.push('Asset id must be a valid id.');
      assetId = null;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    value: {
      title,
      description,
      category,
      priority,
      department_id: departmentId,
      asset_id: assetId,
    },
  };
}

/**
 * Summary numbers for a dashboard, computed from a plain ticket list.
 */
function computeStats(tickets, now = new Date()) {
  const list = Array.isArray(tickets) ? tickets : [];
  const byStatus = {};
  const byPriority = {};
  const byCategory = {};
  for (const status of STATUSES) byStatus[status] = 0;
  for (const priority of PRIORITIES) byPriority[priority] = 0;
  for (const category of CATEGORIES) byCategory[category] = 0;

  let breached = 0;
  let unassigned = 0;

  for (const ticket of list) {
    if (ticket.status in byStatus) byStatus[ticket.status] += 1;
    if (ticket.priority in byPriority) byPriority[ticket.priority] += 1;
    if (ticket.category in byCategory) byCategory[ticket.category] += 1;
    if (isBreached(ticket, now)) breached += 1;
    const assignee = ticket.assignee_id !== undefined ? ticket.assignee_id : ticket.assigneeId;
    const isActive = ticket.status !== 'resolved' && ticket.status !== 'closed';
    if (isActive && (assignee === null || assignee === undefined)) unassigned += 1;
  }

  const active = byStatus.open + byStatus.in_progress + byStatus.on_hold;

  return {
    total: list.length,
    active,
    open: byStatus.open,
    inProgress: byStatus.in_progress,
    onHold: byStatus.on_hold,
    resolved: byStatus.resolved,
    closed: byStatus.closed,
    breached,
    unassigned,
    avgResolutionHours: avgResolutionHours(list),
    byStatus,
    byPriority,
    byCategory,
  };
}

module.exports = {
  STATUSES,
  PRIORITIES,
  CATEGORIES,
  TRANSITIONS,
  validateTicketInput,
  canTransition,
  computeStats,
};
