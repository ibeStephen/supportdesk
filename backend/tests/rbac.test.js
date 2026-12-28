'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hasPermission, roleAtLeast, canAccessOrg, canAccessOwned, isRole } = require('../src/lib/rbac');

test('owner holds every permission', () => {
  assert.equal(hasPermission('owner', 'anything:at-all'), true);
});

test('admin manages the workspace but agent cannot delete or audit', () => {
  assert.equal(hasPermission('admin', 'users:write'), true);
  assert.equal(hasPermission('admin', 'audit:read'), true);
  assert.equal(hasPermission('agent', 'conversations:write'), true);
  assert.equal(hasPermission('agent', 'conversations:delete'), false);
  assert.equal(hasPermission('agent', 'users:write'), false);
  assert.equal(hasPermission('agent', 'audit:read'), false);
});

test('requester is limited to own tickets and the knowledge base', () => {
  assert.equal(hasPermission('requester', 'tickets:write'), true);
  assert.equal(hasPermission('requester', 'kb:read'), true);
  assert.equal(hasPermission('requester', 'conversations:read'), false);
  assert.equal(hasPermission('requester', 'reports:read'), false);
});

test('unknown roles hold nothing', () => {
  assert.equal(hasPermission('superuser', 'tickets:read'), false);
  assert.equal(hasPermission(null, 'tickets:read'), false);
  assert.equal(isRole('agent'), true);
  assert.equal(isRole('superuser'), false);
});

test('role hierarchy ordering', () => {
  assert.equal(roleAtLeast('owner', 'admin'), true);
  assert.equal(roleAtLeast('admin', 'agent'), true);
  assert.equal(roleAtLeast('agent', 'admin'), false);
  assert.equal(roleAtLeast('requester', 'requester'), true);
});

test('tenant isolation: users only access their own org', () => {
  const user = { id: 'u1', org_id: 'org-a', role: 'admin' };
  assert.equal(canAccessOrg(user, 'org-a'), true);
  assert.equal(canAccessOrg(user, 'org-b'), false);
  assert.equal(canAccessOrg(null, 'org-a'), false);
});

test('requesters only access their own tickets, staff access org tickets', () => {
  const ticket = { org_id: 'org-a', requester_id: 'u1' };
  assert.equal(canAccessOwned({ id: 'u1', org_id: 'org-a', role: 'requester' }, ticket, 'tickets:read'), true);
  assert.equal(canAccessOwned({ id: 'u2', org_id: 'org-a', role: 'requester' }, ticket, 'tickets:read'), false);
  assert.equal(canAccessOwned({ id: 'u9', org_id: 'org-a', role: 'agent' }, ticket, 'tickets:read'), true);
  assert.equal(canAccessOwned({ id: 'u9', org_id: 'org-b', role: 'owner' }, ticket, 'tickets:read'), false);
});
