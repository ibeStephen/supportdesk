'use strict';

/**
 * Role-based access control. Pure logic, no I/O, so it is unit-testable
 * without a database or any installed package.
 *
 * Roles, most to least privileged: owner > admin > agent > requester.
 * `requester` is an internal end user (the original helpdesk role); external
 * customers never hold a login, they are rows in `customers`.
 */

const ROLES = Object.freeze(['owner', 'admin', 'agent', 'requester']);

const PERMISSIONS = Object.freeze({
  owner: Object.freeze(['*']),
  admin: Object.freeze([
    'org:read', 'org:update',
    'users:read', 'users:write',
    'teams:read', 'teams:write',
    'departments:read', 'departments:write',
    'channels:read', 'channels:write',
    'customers:read', 'customers:write',
    'conversations:read', 'conversations:write', 'conversations:assign', 'conversations:delete',
    'messages:read', 'messages:write',
    'tickets:read', 'tickets:write', 'tickets:assign', 'tickets:delete',
    'kb:read', 'kb:write', 'kb:delete',
    'automations:read', 'automations:write', 'automations:delete',
    'assets:read', 'assets:write',
    'reports:read', 'audit:read', 'chatbot:use',
  ]),
  agent: Object.freeze([
    'org:read',
    'users:read', 'teams:read', 'departments:read', 'channels:read',
    'customers:read', 'customers:write',
    'conversations:read', 'conversations:write', 'conversations:assign',
    'messages:read', 'messages:write',
    'tickets:read', 'tickets:write', 'tickets:assign',
    'kb:read', 'kb:write',
    'automations:read',
    'assets:read', 'assets:write',
    'reports:read', 'chatbot:use',
  ]),
  requester: Object.freeze([
    'tickets:read', 'tickets:write',
    'kb:read', 'chatbot:use',
  ]),
});

function isRole(role) {
  return ROLES.includes(role);
}

/** True when `role` holds `permission` (exact, `resource:*`, or `*`). */
function hasPermission(role, permission) {
  const granted = PERMISSIONS[role];
  if (!granted || !permission) return false;
  if (granted.includes('*') || granted.includes(permission)) return true;
  const resource = String(permission).split(':')[0];
  return granted.includes(resource + ':*');
}

function hasAnyPermission(role, permissions) {
  return (permissions || []).some((p) => hasPermission(role, p));
}

/** Role hierarchy check: roleAtLeast('admin', 'agent') === true. */
function roleAtLeast(role, minimum) {
  const a = ROLES.indexOf(role);
  const b = ROLES.indexOf(minimum);
  if (a === -1 || b === -1) return false;
  return a <= b;
}

/**
 * Tenant isolation guard. A user may only touch rows in their own org,
 * regardless of role. Both ids are compared as strings (UUIDs in the DB).
 */
function canAccessOrg(user, orgId) {
  if (!user || !orgId) return false;
  const own = user.org_id !== undefined ? user.org_id : user.orgId;
  return own !== undefined && own !== null && String(own) === String(orgId);
}

/**
 * May `user` act on a ticket/conversation? Staff with the permission may act
 * on anything in their org; a requester only on their own tickets.
 */
function canAccessOwned(user, row, permission, ownerField = 'requester_id') {
  if (!user || !row) return false;
  if (!canAccessOrg(user, row.org_id)) return false;
  if (user.role === 'requester') return String(row[ownerField]) === String(user.id);
  return hasPermission(user.role, permission);
}

module.exports = {
  ROLES, PERMISSIONS, isRole, hasPermission, hasAnyPermission,
  roleAtLeast, canAccessOrg, canAccessOwned,
};
