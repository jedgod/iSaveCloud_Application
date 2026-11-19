'use strict';
/**
 * Security audit trail for sensitive recovery/authorization actions, written to the existing
 * device_audit_logs table (no new storage).
 *
 *  - Success paths pass the open transaction client with {strict:true}: the audit row commits or rolls back
 *    together with the action, so an action can never succeed without its record.
 *  - Denials are recorded OUTSIDE the (rolled-back) request transaction with record(pool, ...), best-effort,
 *    because a rolled-back transaction would otherwise erase the evidence of the denied attempt.
 *
 * Metadata must never contain secrets, tokens, signed URLs or raw identifiers beyond ids.
 */
const crypto = require('crypto');

async function recordSecurityEvent(db, {userId, deviceId = null, commandId = null, action, severity = 'INFO', metadata = {}}, {strict = false} = {}) {
  try {
    await db.query(
      `INSERT INTO device_audit_logs (id, "userId", "deviceId", "commandId", action, severity, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [crypto.randomUUID(), String(userId), deviceId, commandId, String(action).slice(0, 120), severity, JSON.stringify(metadata || {})],
    );
  } catch (error) {
    if (strict) throw error;
    console.error('Security audit write failed:', error?.message || error);
  }
}

module.exports = {recordSecurityEvent};
