'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SLA_HOURS,
  slaDeadline,
  isBreached,
  timeRemainingMs,
  avgResolutionHours,
} = require('../src/lib/sla');

const HOUR = 60 * 60 * 1000;
const CREATED = new Date('2026-12-28T08:00:00.000Z');

test('SLA_HOURS defines a target for every priority', () => {
  assert.equal(SLA_HOURS.critical, 4);
  assert.equal(SLA_HOURS.high, 8);
  assert.equal(SLA_HOURS.medium, 24);
  assert.equal(SLA_HOURS.low, 72);
});

test('slaDeadline adds the priority hours to the creation time', () => {
  assert.equal(
    slaDeadline(CREATED, 'critical').getTime(),
    CREATED.getTime() + 4 * HOUR
  );
  assert.equal(
    slaDeadline(CREATED.toISOString(), 'low').getTime(),
    CREATED.getTime() + 72 * HOUR
  );
});

test('slaDeadline returns null for unknown priority or bad date', () => {
  assert.equal(slaDeadline(CREATED, 'blocker'), null);
  assert.equal(slaDeadline('not a date', 'high'), null);
});

test('isBreached is false before the deadline and true after it', () => {
  const ticket = { priority: 'high', status: 'open', created_at: CREATED };
  assert.equal(isBreached(ticket, new Date(CREATED.getTime() + 7 * HOUR)), false);
  assert.equal(isBreached(ticket, new Date(CREATED.getTime() + 9 * HOUR)), true);
});

test('isBreached judges resolved tickets by resolution time', () => {
  const onTime = {
    priority: 'critical',
    status: 'resolved',
    created_at: CREATED,
    resolved_at: new Date(CREATED.getTime() + 2 * HOUR),
  };
  const late = {
    priority: 'critical',
    status: 'closed',
    created_at: CREATED,
    resolved_at: new Date(CREATED.getTime() + 6 * HOUR),
  };
  const muchLater = new Date(CREATED.getTime() + 100 * HOUR);
  assert.equal(isBreached(onTime, muchLater), false);
  assert.equal(isBreached(late, muchLater), true);
});

test('timeRemainingMs counts down and goes negative when overdue', () => {
  const ticket = { priority: 'medium', status: 'open', created_at: CREATED };
  assert.equal(
    timeRemainingMs(ticket, new Date(CREATED.getTime() + 4 * HOUR)),
    20 * HOUR
  );
  assert.equal(
    timeRemainingMs(ticket, new Date(CREATED.getTime() + 26 * HOUR)),
    -2 * HOUR
  );
  assert.equal(timeRemainingMs({ priority: 'nope', created_at: CREATED }), null);
});

test('avgResolutionHours averages resolved tickets and ignores the rest', () => {
  const tickets = [
    { created_at: CREATED, resolved_at: new Date(CREATED.getTime() + 2 * HOUR) },
    { created_at: CREATED, resolved_at: new Date(CREATED.getTime() + 6 * HOUR) },
    { created_at: CREATED, resolved_at: null },
    { status: 'open' },
  ];
  assert.equal(avgResolutionHours(tickets), 4);
  assert.equal(avgResolutionHours([]), 0);
  assert.equal(avgResolutionHours(null), 0);
});
