'use strict';

/**
 * Automation rules engine. A rule is { trigger_type, conditions, actions,
 * enabled, priority }. Conditions are a small JSON DSL evaluated against an
 * event context; matching rules return their actions for the caller to run
 * (assign, set priority/status, tag, reply, notify). Pure logic.
 *
 * Condition shapes:
 *   { field: 'priority', op: 'eq', value: 'critical' }
 *   { all: [cond, ...] }  { any: [cond, ...] }  { not: cond }
 * Ops: eq, neq, in, contains, gt, gte, lt, lte, exists.
 */

function getField(context, field) {
  return String(field || '').split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), context);
}

function evalCondition(condition, context) {
  if (!condition || typeof condition !== 'object') return false;
  if (Array.isArray(condition.all)) return condition.all.every((c) => evalCondition(c, context));
  if (Array.isArray(condition.any)) return condition.any.some((c) => evalCondition(c, context));
  if (condition.not) return !evalCondition(condition.not, context);
  const actual = getField(context, condition.field);
  const { op = 'eq', value } = condition;
  switch (op) {
    case 'eq': return String(actual) === String(value);
    case 'neq': return String(actual) !== String(value);
    case 'in': return Array.isArray(value) && value.map(String).includes(String(actual));
    case 'contains':
      if (Array.isArray(actual)) return actual.map(String).includes(String(value));
      return String(actual ?? '').toLowerCase().includes(String(value ?? '').toLowerCase());
    case 'gt': return Number(actual) > Number(value);
    case 'gte': return Number(actual) >= Number(value);
    case 'lt': return Number(actual) < Number(value);
    case 'lte': return Number(actual) <= Number(value);
    case 'exists': return actual !== undefined && actual !== null && actual !== '';
    default: return false;
  }
}

const KNOWN_ACTIONS = Object.freeze([
  'assign_round_robin', 'assign_user', 'assign_team', 'set_priority',
  'set_status', 'add_tag', 'send_reply', 'notify', 'create_ticket', 'handoff',
]);

function validateAutomation(input = {}) {
  const errors = [];
  const triggers = ['conversation_created', 'message_received', 'ticket_created', 'ticket_updated', 'sla_at_risk', 'sla_breached', 'keyword'];
  if (typeof input.name !== 'string' || input.name.trim().length < 3) errors.push('Name must be at least 3 characters.');
  if (!triggers.includes(input.trigger_type)) errors.push('Trigger type must be one of: ' + triggers.join(', ') + '.');
  if (input.conditions !== undefined && (typeof input.conditions !== 'object' || input.conditions === null)) {
    errors.push('Conditions must be an object.');
  }
  if (!Array.isArray(input.actions) || input.actions.length === 0) {
    errors.push('At least one action is required.');
  } else {
    for (const action of input.actions) {
      if (!action || !KNOWN_ACTIONS.includes(action.type)) errors.push('Unknown action type: ' + (action && action.type) + '.');
    }
  }
  return { valid: errors.length === 0, errors, triggers };
}

/**
 * Return the actions to run for an event, in rule priority order.
 * Rules for other triggers, disabled rules and non-matching rules are skipped.
 */
function evaluateAutomations(rules, triggerType, context = {}) {
  return (Array.isArray(rules) ? rules : [])
    .filter((r) => r && r.enabled !== false && r.trigger_type === triggerType)
    .filter((r) => !r.conditions || Object.keys(r.conditions).length === 0 || evalCondition(r.conditions, context))
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100))
    .flatMap((r) => (Array.isArray(r.actions) ? r.actions : []).map((action) => ({ rule_id: r.id || null, rule_name: r.name || null, ...action })));
}

module.exports = { evalCondition, validateAutomation, evaluateAutomations, KNOWN_ACTIONS };
