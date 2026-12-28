'use strict';

/** Append-only audit trail. Fire-and-forget: auditing must never break the
 *  request it describes, so failures are logged, not thrown. */
async function writeAudit(query, { orgId, actorId, actorType = 'user', action, entityType, entityId, metadata = {}, ip }) {
  try {
    await query(
      `INSERT INTO audit_logs (org_id, actor_id, actor_type, action, entity_type, entity_id, metadata, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::inet)`,
      [orgId || null, actorId || null, actorType, action, entityType || null,
       entityId || null, JSON.stringify(metadata), sanitizeIp(ip)]
    );
  } catch (err) {
    console.error('[audit] failed to write', action, err.message);
  }
}

function sanitizeIp(ip) {
  if (!ip || typeof ip !== 'string') return null;
  const cleaned = ip.replace(/^::ffff:/, '').split(',')[0].trim();
  return /^[0-9a-fA-F:.]+$/.test(cleaned) ? cleaned : null;
}

/** Convenience wrapper bound to a request. */
function auditFromReq(query, req, action, entityType, entityId, metadata) {
  return writeAudit(query, {
    orgId: req.user?.org_id, actorId: req.user?.id, action,
    entityType, entityId, metadata, ip: req.ip,
  });
}

module.exports = { writeAudit, auditFromReq, sanitizeIp };
