'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateSla, slaDeadlines, slaCompliancePct } = require('../src/lib/sla');
const { evalCondition, evaluateAutomations, validateAutomation } = require('../src/lib/automations');
const { InMemoryQueue, RedisQueue } = require('../src/lib/queue');
const { hashToken, generateRefreshToken, decideRotation } = require('../src/lib/tokens');
const { validateRegister, pagination, isUuid } = require('../src/lib/validation');
const { summarise, volumeByDay } = require('../src/lib/reports');

const HOUR = 3600 * 1000;
const T0 = new Date('2026-12-28T08:00:00.000Z');

test('SLA deadlines cover first response and resolution', () => {
  const d = slaDeadlines(T0, 'critical');
  assert.equal(d.firstResponseDueAt.getTime(), T0.getTime() + 0.5 * HOUR);
  assert.equal(d.resolutionDueAt.getTime(), T0.getTime() + 4 * HOUR);
});

test('evaluateSla classifies ok, at_risk, breached and met', () => {
  const base = { priority: 'high', status: 'open', created_at: T0 };
  assert.equal(evaluateSla(base, new Date(T0.getTime() + 0.5 * HOUR)).resolution, 'ok');
  assert.equal(evaluateSla(base, new Date(T0.getTime() + 7 * HOUR)).resolution, 'at_risk');
  assert.equal(evaluateSla(base, new Date(T0.getTime() + 9 * HOUR)).breached, true);
  const done = { ...base, status: 'resolved', first_responded_at: new Date(T0.getTime() + 0.5 * HOUR), resolved_at: new Date(T0.getTime() + 3 * HOUR) };
  const result = evaluateSla(done, new Date(T0.getTime() + 100 * HOUR));
  assert.equal(result.firstResponse, 'met');
  assert.equal(result.resolution, 'met');
  assert.equal(result.breached, false);
});

test('slaCompliancePct only counts resolved items', () => {
  const tickets = [
    { priority: 'low', status: 'resolved', created_at: T0, resolved_at: new Date(T0.getTime() + HOUR) },
    { priority: 'critical', status: 'resolved', created_at: T0, resolved_at: new Date(T0.getTime() + 9 * HOUR) },
    { priority: 'low', status: 'open', created_at: T0 },
  ];
  assert.equal(slaCompliancePct(tickets), 50);
  assert.equal(slaCompliancePct([]), null);
});

test('automation conditions: eq, in, contains, all/any/not', () => {
  const ctx = { priority: 'critical', channel_type: 'whatsapp', tags: ['vip'], body: 'refund please' };
  assert.equal(evalCondition({ field: 'priority', op: 'eq', value: 'critical' }, ctx), true);
  assert.equal(evalCondition({ field: 'channel_type', op: 'in', value: ['email', 'whatsapp'] }, ctx), true);
  assert.equal(evalCondition({ field: 'tags', op: 'contains', value: 'vip' }, ctx), true);
  assert.equal(evalCondition({ field: 'body', op: 'contains', value: 'REFUND' }, ctx), true);
  assert.equal(evalCondition({ all: [{ field: 'priority', op: 'eq', value: 'critical' }, { not: { field: 'channel_type', op: 'eq', value: 'email' } }] }, ctx), true);
  assert.equal(evalCondition({ any: [{ field: 'priority', op: 'eq', value: 'low' }, { field: 'priority', op: 'eq', value: 'critical' }] }, ctx), true);
  assert.equal(evalCondition({ field: 'missing', op: 'exists' }, ctx), false);
});

test('evaluateAutomations filters by trigger/enabled and orders by priority', () => {
  const rules = [
    { id: '2', name: 'later', trigger_type: 'ticket_created', enabled: true, priority: 50, conditions: {}, actions: [{ type: 'add_tag', tag: 'x' }] },
    { id: '1', name: 'first', trigger_type: 'ticket_created', enabled: true, priority: 10, conditions: { field: 'priority', op: 'eq', value: 'critical' }, actions: [{ type: 'assign_round_robin' }] },
    { id: '3', name: 'off', trigger_type: 'ticket_created', enabled: false, priority: 1, conditions: {}, actions: [{ type: 'notify' }] },
    { id: '4', name: 'other', trigger_type: 'message_received', enabled: true, priority: 1, conditions: {}, actions: [{ type: 'notify' }] },
  ];
  const actions = evaluateAutomations(rules, 'ticket_created', { priority: 'critical' });
  assert.deepEqual(actions.map((a) => a.type), ['assign_round_robin', 'add_tag']);
  assert.equal(validateAutomation({ name: 'ok rule', trigger_type: 'ticket_created', actions: [{ type: 'notify' }] }).valid, true);
  assert.equal(validateAutomation({ name: 'x', trigger_type: 'nope', actions: [{ type: 'explode' }] }).valid, false);
});

test('in-memory queue processes, retries and dead-letters', async () => {
  const queue = new InMemoryQueue({ concurrency: 2, maxAttempts: 3, backoffMs: 1, sleep: async () => {} });
  const seen = [];
  let flakyCalls = 0;
  queue.process('ok', async (payload) => { seen.push(payload.n); });
  queue.process('flaky', async () => { flakyCalls += 1; if (flakyCalls < 3) throw new Error('boom'); });
  queue.process('bad', async () => { throw new Error('always'); });
  await queue.enqueue('ok', { n: 1 });
  await queue.enqueue('flaky', {});
  await queue.enqueue('bad', {});
  await queue.onIdle();
  assert.deepEqual(seen, [1]);
  assert.equal(flakyCalls, 3);
  assert.equal(queue.stats().completed, 2);
  assert.equal(queue.deadLetter.length, 1);
  assert.equal(queue.deadLetter[0].type, 'bad');
});

test('redis queue stub fails loudly instead of dropping jobs', async () => {
  const queue = new RedisQueue({ redisUrl: 'redis://localhost:6379' });
  await assert.rejects(() => queue.enqueue('x', {}), /interface stub/);
});

test('refresh tokens are hashed and rotation decisions are safe', () => {
  const token = generateRefreshToken();
  assert.ok(token.length >= 40);
  assert.notEqual(hashToken(token), token);
  assert.equal(hashToken(token), hashToken(token));
  const now = new Date();
  assert.equal(decideRotation(null, now), 'unknown');
  assert.equal(decideRotation({ revoked_at: now, expires_at: new Date(now.getTime() + HOUR) }, now), 'reuse_detected');
  assert.equal(decideRotation({ revoked_at: null, expires_at: new Date(now.getTime() - HOUR) }, now), 'expired');
  assert.equal(decideRotation({ revoked_at: null, expires_at: new Date(now.getTime() + HOUR) }, now), 'rotate');
});

test('registration validation derives a slug and enforces password length', () => {
  const ok = validateRegister({ org_name: 'Savanna Logistics Ltd', name: 'Wanjiru', email: 'W@Example.com', password: 'long-enough-1' });
  assert.equal(ok.valid, true);
  assert.equal(ok.value.org_slug, 'savanna-logistics-ltd');
  assert.equal(ok.value.email, 'w@example.com');
  assert.equal(validateRegister({ org_name: 'X', name: 'Y', email: 'nope', password: 'short' }).valid, false);
});

test('pagination is bounded and uuid checks are strict', () => {
  assert.deepEqual(pagination({ limit: '500', offset: '-3' }), { limit: 100, offset: 0 });
  assert.deepEqual(pagination({}), { limit: 25, offset: 0 });
  assert.equal(isUuid('11111111-1111-4111-8111-111111111111'), true);
  assert.equal(isUuid('not-a-uuid'), false);
});

test('report summary aggregates status, channel and SLA', () => {
  const rows = [
    { status: 'open', priority: 'critical', channel_type: 'whatsapp', assignee_id: null, created_at: new Date(T0.getTime() - 10 * HOUR) },
    { status: 'resolved', priority: 'low', channel_type: 'email', assignee_id: 'a', created_at: T0, resolved_at: new Date(T0.getTime() + 2 * HOUR) },
  ];
  const summary = summarise(rows, T0);
  assert.equal(summary.total, 2);
  assert.equal(summary.breached, 1);
  assert.equal(summary.unassigned, 1);
  assert.equal(summary.byChannel.whatsapp, 1);
  assert.deepEqual(volumeByDay(rows), [{ date: '2026-12-27', count: 1 }, { date: '2026-12-28', count: 1 }]);
});
