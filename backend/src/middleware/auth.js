'use strict';

const jwt = require('jsonwebtoken');

/**
 * Verify a Bearer JWT and attach the decoded user to req.user.
 * The token payload carries id, email, name and role.
 */
function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
    return res.status(401).json({ error: 'Authentication token is required.' });
  }
  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ error: 'Server authentication is not configured.' });
  }
  try {
    req.user = jwt.verify(parts[1], process.env.JWT_SECRET);
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

/**
 * Restrict a route to the named roles, for example requireRole('admin').
 * Must run after requireAuth.
 */
function requireRole(...roles) {
  return function roleGuard(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication token is required.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to do this.' });
    }
    return next();
  };
}

module.exports = { requireAuth, requireRole };
