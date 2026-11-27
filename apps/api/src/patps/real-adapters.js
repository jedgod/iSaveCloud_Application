'use strict';
/**
 * The PATPS adapters connected to this repository's real controls. Every adapter fails closed (throws) rather than answering "yes" on missing evidence.
 *
 *   verifyRecentStepUp          MFA or passkey verified on THIS session in the last 5 minutes (auth_sessions.mfa_verified_at), and not from the target device.
 *                               Limit: the existing session field is recent, not bound to the exact action.
 *   verifyR7AuditAppend         appends to the R7 hash chain on the SAME transaction client, so an audit failure rolls the whole action back
 *   verifyRecoveryReview        an open MISSING/STOLEN recovery case for this device, with its cloud evidence already preserved (PATPS evidence snapshot).
 *                               Limit: there is no independent second reviewer in this repository yet.
 *   verifyBackupReadiness       a COMPLETED, encrypted, checksummed backup of this device from the last 24 hours.
 *                               Limit: a restore is not test-run; "recoverable" is not proven.
 *   verifyManagementAttestation NOT CONNECTED: nothing here can verify Android Device Owner or Apple supervised MDM. Always refuses, so no wipe can be queued.
 *   verifyDeviceReceipt         the receipt's ECDSA P-256 signature, made with the device's active R6 hardware key, over the exact command binding.
 */
const {appendAudit} = require('../r7/audit.cjs');
const {verifyP256} = require('../r6/crypto.cjs');
const {getCurrentDeviceId} = require('../lib/same-device');
const {canonical} = require('./crypto');

const fail = (status, code, message) => Object.assign(new Error(message), {status, code});
const FIVE_MINUTES = 5 * 60 * 1000;
const DAY = 24 * 3600 * 1000;

function createRealAdapters({pool}) {
  return {
    async verifyRecentStepUp(req, userId, deviceId /* , purpose */) {
      const sessionId = String(req?.auth?.sessionId || '');
      if (!sessionId) throw fail(401, 'AUTH_REQUIRED', 'An authenticated session is required');
      const row = (await pool.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`, [sessionId, String(userId)])).rows[0];
      const at = new Date(row?.mfa_verified_at || 0).getTime();
      if (!Number.isFinite(at) || at > Date.now() || Date.now() - at > FIVE_MINUTES) throw fail(403, 'MFA_STEP_UP_REQUIRED', 'Verify using MFA or a registered passkey before continuing.');
      const current = getCurrentDeviceId(req);
      if (current && current === deviceId) throw fail(403, 'SAME_DEVICE_RESTRICTED', 'Run this from a different device, not the one it affects.');
    },

    async verifyR7AuditAppend(client, event) {
      const {action, userId, deviceId, ...details} = event;
      await appendAudit(client, {ownerId: userId ? String(userId) : null, type: String(action), objectId: deviceId || null, details});
    },

    async verifyRecoveryReview(client, userId, deviceId, recoveryCaseId) {
      if (!recoveryCaseId) throw fail(400, 'RECOVERY_CASE_REQUIRED', 'A recovery case for this device is required.');
      const row = (await client.query(`SELECT to_jsonb(c) AS c FROM recovery_cases c WHERE id::text = $1 AND COALESCE(to_jsonb(c)->>'userId', to_jsonb(c)->>'user_id') = $2 AND COALESCE(to_jsonb(c)->>'deviceId', to_jsonb(c)->>'device_id') = $3`, [String(recoveryCaseId), String(userId), deviceId])).rows[0];
      if (!row) throw fail(409, 'RECOVERY_REVIEW_REQUIRED', 'No recovery case for this device was found.');
      const status = String(row.c.status || '').toUpperCase(); const type = String(row.c.type || '').toUpperCase();
      if (['CLOSED', 'RECOVERED', 'CANCELLED'].includes(status) || !['MISSING', 'STOLEN'].includes(type)) throw fail(409, 'RECOVERY_REVIEW_REQUIRED', 'The recovery case must be open and reported missing or stolen.');
      const sealed = await client.query(`SELECT 1 FROM patps_evidence_snapshots WHERE device_id = $1 AND recovery_case_id = $2 LIMIT 1`, [deviceId, String(recoveryCaseId)]).catch(() => ({rowCount: 0}));
      if (!sealed.rowCount) throw fail(409, 'EVIDENCE_NOT_PRESERVED', 'Preserve the case evidence before wiping the device.');
      return {reviewed: true, caseId: String(recoveryCaseId)};
    },

    async verifyBackupReadiness(client, userId, deviceId) {
      const row = (await client.query(
        `SELECT id, status, encrypted, checksum, "sizeBytes", "createdAt" FROM device_backups WHERE "deviceId" = $1 AND "userId" = $2 ORDER BY "createdAt" DESC LIMIT 1`, [deviceId, String(userId)]).catch(() => ({rows: []}))).rows[0];
      const ready = Boolean(row && String(row.status).toUpperCase() === 'COMPLETED' && row.encrypted === true && row.checksum && Number(row.sizeBytes) > 0 && Date.now() - new Date(row.createdAt).getTime() < DAY);
      return {ready, backupId: ready ? String(row.id) : null};
    },

    async verifyManagementAttestation() {
      throw fail(503, 'MANAGEMENT_ATTESTATION_UNAVAILABLE', 'This server has no verifier for Android Device Owner or Apple supervised MDM enrollment, so no device can be confirmed as managed.');
    },

    async verifyDeviceReceipt(deviceId, command, body) {
      const key = (await pool.query(`SELECT public_key_pem FROM r6_device_keys WHERE device_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [deviceId])).rows[0];
      if (!key) throw fail(401, 'RECEIPT_SIGNATURE', 'The device has no active hardware key.');
      const executed = new Date(body.executedAt).getTime();
      if (!Number.isFinite(executed) || Math.abs(Date.now() - executed) > 10 * 60 * 1000) throw fail(401, 'RECEIPT_SIGNATURE', 'Receipt time is outside the permitted window.');
      const message = canonical({commandId: command.id, deviceId, nonce: command.nonce, payloadDigest: command.payload_digest, success: body.success === true, osResult: String(body.osResult || ''), executedAt: new Date(executed).toISOString()});
      if (!verifyP256(key.public_key_pem, message, String(body.signature || ''))) throw fail(401, 'RECEIPT_SIGNATURE', 'Device receipt signature is invalid.');
    },
  };
}

module.exports = {createRealAdapters};
