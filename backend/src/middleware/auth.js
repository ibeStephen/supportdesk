'use strict';

const jwt = require('jsonwebtoken');
const { config } = require('../config');
const { hasPermission, hasAnyPermission } = require('../lib/rbac');

/**
 * Verify a Bearer access token and attach { id, org_id, email, name, role }
 * to req.user. Tenant scoping in every query uses req.user.org_id; a client
 * can never nominate another org.
 */
function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Authentication token is required.' });
  }
  if (!config.jwtSecret) {
    return res.status(500).json({ error: 'Server authentication is not configured.' });
  }
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    if (payload.type && payload.type !== 'access') throw new Error('wrong token type');
    req.user = {
      id: payload.sub || payload.id,
      org_id: payload.org_id,
      email: payload.email,
      name: payload.name,
      role: payload.role,
    };
    if (!req.user.id || !req.user.org_id || !req.user.role) throw new Error('incomplete token');
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

/** Restrict a route to the named roles. Runs after requireAuth. */
function requireRole(...roles) {
  return function roleGuard(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Authentication token is required.' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to do this.' });
    }
    return next();
  };
}

/** Restrict a route to roles holding a permission, e.g. 'tickets:write'. */
function requirePermission(...permissions) {
  return function permissionGuard(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Authentication token is required.' });
    const ok = permissions.length === 1
      ? hasPermission(req.user.role, permissions[0])
      : hasAnyPermission(req.user.role, permissions);
    if (!ok) return res.status(403).json({ error: 'You do not have permission to do this.' });
    return next();
  };
}

module.exports = { requireAuth, requireRole, requirePermission };
