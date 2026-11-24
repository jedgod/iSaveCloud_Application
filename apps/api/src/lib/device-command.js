'use strict';
/** Shared device_commands row -> API shape. Previously defined only in routes/devices.js; recovery.js called it without defining it. */
function mapCommand(row) {
  return {
    id: row.id,
    deviceId: row.deviceId,
    command: row.command,
    status: row.status,
    reason: row.reason || undefined,
    payload: row.payload || undefined,
    issuedAt: row.issuedAt.toISOString(),
    sentAt: row.sentAt ? row.sentAt.toISOString() : undefined,
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : undefined,
    completedAt: row.completedAt ? row.completedAt.toISOString() : undefined,
    failedAt: row.failedAt ? row.failedAt.toISOString() : undefined,
    failureReason: row.failureReason || undefined,
    result: row.result || undefined,
  };
}

function mapAttestedCommand(row) {
  const expired = ['pending','leased'].includes(row.state) && new Date(row.expires_at).getTime() <= Date.now();
  return {id:row.id,deviceId:row.device_id,type:row.action,status:expired?'EXPIRED':({pending:'QUEUED',leased:'DELIVERED',acknowledged:'EXECUTED',failed:'FAILED',expired:'EXPIRED'})[row.state] || 'FAILED',
    expiresAt:row.expires_at?.toISOString?.(),updatedAt:(row.acknowledged_at||row.created_at)?.toISOString?.(),failureReason:row.state==='failed'?row.result_code:null,
    verificationBasis:'attested-agent-receipt',osEnforcementVerified:false};
}
module.exports = { mapCommand, mapAttestedCommand };
