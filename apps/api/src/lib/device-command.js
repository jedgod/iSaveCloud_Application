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

module.exports = { mapCommand };
