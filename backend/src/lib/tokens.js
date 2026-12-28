'use strict';

const crypto = require('crypto');

/**
 * Refresh-token primitives. The raw token is only ever sent to the client;
 * the database stores its SHA-256 hash. Rotation: every refresh issues a
 * new token in the same family and revokes the old one. Presenting an
 * already-revoked token means it was replayed, so the whole family is
 * revoked (see decideRotation).
 */

function generateRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function newFamilyId() {
  return crypto.randomUUID();
}

function refreshExpiry(now = new Date(), ttlDays = 30) {
  return new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);
}

/**
 * Decide what to do with a presented refresh token row.
 * row: { revoked_at, expires_at } | null. Returns one of:
 *  'rotate' (ok), 'unknown', 'expired', 'reuse_detected'.
 */
function decideRotation(row, now = new Date()) {
  if (!row) return 'unknown';
  if (row.revoked_at) return 'reuse_detected';
  const expires = row.expires_at instanceof Date ? row.expires_at : new Date(row.expires_at);
  if (Number.isNaN(expires.getTime()) || expires.getTime() <= now.getTime()) return 'expired';
  return 'rotate';
}

module.exports = { generateRefreshToken, hashToken, newFamilyId, refreshExpiry, decideRotation };
