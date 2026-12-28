'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pickRoundRobin, pickLeastLoaded, createRoundRobin, isEligible } = require('../src/lib/assignment');

const agents = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

test('round-robin cycles through agents in order', () => {
  assert.equal(pickRoundRobin(agents, null).agent.id, 'a');
  assert.equal(pickRoundRobin(agents, 'a').agent.id, 'b');
  assert.equal(pickRoundRobin(agents, 'c').agent.id, 'a');
});

test('round-robin falls back to first agent for an unknown cursor', () => {
  assert.equal(pickRoundRobin(agents, 'gone').agent.id, 'a');
});

test('round-robin skips inactive, offline and at-capacity agents', () => {
  const pool = [
    { id: 'a', active: false },
    { id: 'b', online: false },
    { id: 'c', open_count: 20, capacity: 20 },
    { id: 'd', open_count: 3, capacity: 20 },
  ];
  assert.equal(pickRoundRobin(pool, null, { requireOnline: true }).agent.id, 'd');
});

test('round-robin honours skill and team filters', () => {
  const pool = [
    { id: 'a', team_id: 't1', skills: ['network'] },
    { id: 'b', team_id: 't2', skills: ['network', 'security'] },
  ];
  assert.equal(pickRoundRobin(pool, null, { skills: ['security'] }).agent.id, 'b');
  assert.equal(pickRoundRobin(pool, null, { teamId: 't1' }).agent.id, 'a');
});

test('nobody eligible returns a null agent', () => {
  assert.equal(pickRoundRobin([], null).agent, null);
  assert.equal(pickRoundRobin([{ id: 'a', active: false }], null).agent, null);
  assert.equal(pickLeastLoaded([]).agent, null);
});

test('least-loaded picks the agent with fewest open items', () => {
  const pool = [{ id: 'a', open_count: 9 }, { id: 'b', open_count: 2 }, { id: 'c', open_count: 5 }];
  assert.equal(pickLeastLoaded(pool).agent.id, 'b');
});

test('stateful round-robin remembers its cursor', () => {
  const rr = createRoundRobin();
  assert.equal(rr.next(agents).id, 'a');
  assert.equal(rr.next(agents).id, 'b');
  assert.equal(rr.cursor, 'b');
  rr.reset();
  assert.equal(rr.next(agents).id, 'a');
});

test('isEligible rejects missing ids and excluded agents', () => {
  assert.equal(isEligible(null), false);
  assert.equal(isEligible({}), false);
  assert.equal(isEligible({ id: 'a' }, { excludeIds: ['a'] }), false);
  assert.equal(isEligible({ id: 'a' }), true);
});
