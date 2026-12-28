'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateTicketInput,
  canTransition,
  computeStats,
} = require('../src/lib/tickets');

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-12-28T12:00:00.000Z');

test('validateTicketInput accepts a well formed ticket and trims text', () => {
  const result = validateTicketInput({
    title: '  Laptop will not boot  ',
    description: 'The laptop shows a black screen after the logo.',
    category: 'hardware',
    priority: 'high',
    department_id: '2',
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.title, 'Laptop will not boot');
  assert.equal(result.value.department_id, 2);
  assert.equal(result.value.asset_id, null);
});

test('validateTicketInput applies defaults for category and priority', () => {
  const result = validateTicketInput({
    title: 'Need help with email',
    description: 'Outlook keeps asking for my password every hour.',
  });
  assert.equal(result.valid, true);
  assert.equal(result.value.category, 'hardware');
  assert.equal(result.value.priority, 'medium');
});

test('validateTicketInput rejects short text and unknown values', () => {
  const result = validateTicketInput({
    title: 'Hi',
    description: 'Broken',
    category: 'teleport',
    priority: 'blocker',
    department_id: -3,
  });
  assert.equal(result.valid, false);
  assert.equal(result.errors.length, 5);
});

test('validateTicketInput handles missing input', () => {
  assert.equal(validateTicketInput(null).valid, false);
  assert.equal(validateTicketInput(undefined).valid, false);
});

test('canTransition follows the status workflow', () => {
  assert.equal(canTransition('open', 'in_progress'), true);
  assert.equal(canTransition('in_progress', 'resolved'), true);
  assert.equal(canTransition('resolved', 'closed'), true);
  assert.equal(canTransition('resolved', 'open'), true);
  assert.equal(canTransition('closed', 'open'), true);
  assert.equal(canTransition('on_hold', 'in_progress'), true);
});

test('canTransition blocks jumps that skip the workflow', () => {
  assert.equal(canTransition('closed', 'in_progress'), false);
  assert.equal(canTransition('closed', 'resolved'), false);
  assert.equal(canTransition('on_hold', 'resolved'), false);
  assert.equal(canTransition('unknown', 'open'), false);
  assert.equal(canTransition('open', 'unknown'), false);
});

test('canTransition allows staying in the same status', () => {
  assert.equal(canTransition('open', 'open'), true);
  assert.equal(canTransition('in_progress', 'in_progress'), true);
});

test('computeStats counts statuses, breaches and unassigned tickets', () => {
  const tickets = [
    {
      status: 'open', priority: 'critical', category: 'network',
      assignee_id: null,
      created_at: new Date(NOW.getTime() - 10 * HOUR),
    },
    {
      status: 'in_progress', priority: 'medium', category: 'hardware',
      assignee_id: 2,
      created_at: new Date(NOW.getTime() - 2 * HOUR),
    },
    {
      status: 'resolved', priority: 'low', category: 'email',
      assignee_id: 2,
      created_at: new Date(NOW.getTime() - 30 * HOUR),
      resolved_at: new Date(NOW.getTime() - 26 * HOUR),
    },
    {
      status: 'closed', priority: 'high', category: 'hardware',
      assignee_id: null,
      created_at: new Date(NOW.getTime() - 50 * HOUR),
      resolved_at: new Date(NOW.getTime() - 46 * HOUR),
    },
  ];
  const stats = computeStats(tickets, NOW);
  assert.equal(stats.total, 4);
  assert.equal(stats.active, 2);
  assert.equal(stats.open, 1);
  assert.equal(stats.inProgress, 1);
  assert.equal(stats.resolved, 1);
  assert.equal(stats.closed, 1);
  // Only the critical open ticket is past its 4 hour target.
  assert.equal(stats.breached, 1);
  // The closed ticket has no assignee but is not active work.
  assert.equal(stats.unassigned, 1);
  assert.equal(stats.avgResolutionHours, 4);
  assert.equal(stats.byPriority.critical, 1);
  assert.equal(stats.byCategory.network, 1);
  assert.equal(stats.byStatus.on_hold, 0);
});

test('computeStats handles an empty list', () => {
  const stats = computeStats([], NOW);
  assert.equal(stats.total, 0);
  assert.equal(stats.active, 0);
  assert.equal(stats.breached, 0);
  assert.equal(stats.avgResolutionHours, 0);
});
