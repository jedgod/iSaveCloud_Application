'use strict';
/**
 * PATPS managed theft protection: Prevent Wipe and Remote Wipe. Adapted from PATPS-v1-v10-managed-theft-protection.
 *
 * Invariants (every one is enforced here or by an adapter that fails closed):
 *   - the owner comes from the authenticated server session; the device must belong to that owner and have verified ownership
 *   - a fresh MFA / passkey step-up, and never from the device being acted on
 *   - the device must have a VERIFIED management enrollment (Android Device Owner or Apple supervised MDM), re-attested at the time of a wipe
 *   - a wipe needs the exact typed confirmation, an open recovery case with preserved evidence, and a fresh completed encrypted backup
 *   - one active wipe per device; idempotency keys; commands expire; PostgreSQL is the authority
 *   - the R7 audit append is on the same transaction, so an audit failure undoes the action
 *   - a wipe is COMPLETED only by a device receipt signed with its hardware key that carries the matching nonce and payload digest and says the OS erased it.
 *     Queued, delivered, acknowledged or running are never success.
 *   - PATPS_REMOTE_WIPE_ENABLED must be exactly "true" to queue a wipe; it is off by default.
 */
const crypto = require('crypto');
const adaptersDefault = require('./adapters');
const {canonical, sha256, token} = require('./crypto');
const management = require('../patps-engines/arpe-management');

class PatpsError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const ACTIVE = ['QUEUED', 'LEASED', 'DELIVERED', 'ACKNOWLEDGED', 'RUNNING'];

function createPatpsService({pool, adapters = adaptersDefault, env = process.env}) {
  async function txrun(fn) {
    const c = await pool.connect();
    try { await c.query('BEGIN'); const v = await fn(c); await c.query('COMMIT'); return v; }
    catch (e) { try { await c.query('ROLLBACK'); } catch (_) { /* already rolled back */ } throw e; }
    finally { c.release(); }
  }
  async function owner(c, userId, deviceId) {
    const r = await c.query(`SELECT id, "userId", name, trust_status FROM devices WHERE id = $1 AND "userId" = $2 FOR UPDATE`, [deviceId, String(userId)]);
    if (!r.rows[0]) throw new PatpsError(404, 'DEVICE_NOT_FOUND', 'Device not found');
    if (String(r.rows[0].trust_status || '').toLowerCase() !== 'verified') throw new PatpsError(403, 'DEVICE_NOT_VERIFIED', 'Verified ownership is required');
    return r.rows[0];
  }
  async function managed(c, userId, deviceId) {
    await management.reconcileEnrollment(c, userId, deviceId); // expired or withdrawn provider evidence revokes the record before it is read
    const r = await c.query(`SELECT * FROM patps_management_enrollments WHERE user_id = $1 AND device_id = $2 AND status = 'VERIFIED' ORDER BY verified_at DESC LIMIT 1 FOR UPDATE`, [String(userId), deviceId]);
    if (!r.rows[0]) throw new PatpsError(409, 'MANAGEMENT_REQUIRED', 'Verified managed enrollment is required');
    return r.rows[0];
  }
  const audit = (c, event) => adapters.verifyR7AuditAppend(c, event);
  const replay = async (c, userId, key) => (await c.query(`SELECT response FROM patps_idempotency WHERE user_id = $1 AND key = $2 AND expires_at > NOW()`, [String(userId), key])).rows[0]?.response;
  const remember = (c, userId, key, response) => c.query(`INSERT INTO patps_idempotency (user_id, key, response, expires_at) VALUES ($1,$2,$3::jsonb,NOW() + INTERVAL '24 hours')`, [String(userId), key, JSON.stringify(response)]);
  const needKey = (key) => { if (!key || key.length < 16 || key.length > 128) throw new PatpsError(400, 'IDEMPOTENCY_REQUIRED', 'A valid Idempotency-Key header is required'); };

  async function preventWipe({userId, deviceId, key, session}) {
    needKey(key);
    await adapters.verifyRecentStepUp(session, userId, deviceId, 'PREVENT_WIPE');
    return txrun(async (c) => {
      const d = await owner(c, userId, deviceId); const m = await managed(c, userId, deviceId);
      const old = await replay(c, userId, key); if (old) return old;
      const id = crypto.randomUUID(); const nonce = token();
      const payload = {commandId: id, deviceId, command: 'PREVENT_WIPE', enrollmentId: m.enrollment_id, nonce};
      const digest = sha256(canonical(payload));
      await c.query(`INSERT INTO patps_commands (id, user_id, device_id, enrollment_id, command, state, nonce, payload, payload_digest, expires_at) VALUES ($1,$2,$3,$4,'PREVENT_WIPE','QUEUED',$5,$6::jsonb,$7,NOW() + INTERVAL '15 minutes')`,
        [id, String(userId), d.id, m.enrollment_id, nonce, JSON.stringify(payload), digest]);
      const response = {commandId: id, state: 'QUEUED', command: 'PREVENT_WIPE', completion: 'WAITING_FOR_SIGNED_DEVICE_RECEIPT'};
      await remember(c, userId, key, response);
      await audit(c, {action: 'PATPS_PREVENT_WIPE_REQUESTED', userId, deviceId, commandId: id, enrollmentId: m.enrollment_id, digest});
      return response;
    });
  }

  async function remoteWipe({userId, deviceId, key, typedConfirmation, session, recoveryCaseId}) {
    if (env.PATPS_REMOTE_WIPE_ENABLED !== 'true') throw new PatpsError(503, 'WIPE_DISABLED', 'Remote Wipe is disabled pending certification');
    needKey(key);
    if (!recoveryCaseId) throw new PatpsError(400, 'RECOVERY_CASE_REQUIRED', 'A recovery case for this device is required');
    await adapters.verifyRecentStepUp(session, userId, deviceId, 'REMOTE_WIPE');
    return txrun(async (c) => {
      const d = await owner(c, userId, deviceId);
      if (typedConfirmation !== `WIPE ${d.name}`) throw new PatpsError(400, 'CONFIRMATION_MISMATCH', 'Typed confirmation does not match');
      const m = await managed(c, userId, deviceId);
      await adapters.verifyManagementAttestation(d, m);
      await adapters.verifyRecoveryReview(c, userId, deviceId, recoveryCaseId);
      const backup = await adapters.verifyBackupReadiness(c, userId, deviceId);
      if (!backup || backup.ready !== true) throw new PatpsError(409, 'BACKUP_NOT_READY', 'A verified, recent, encrypted backup is required');
      const old = await replay(c, userId, key); if (old) return old;
      const active = await c.query(`SELECT id FROM patps_commands WHERE device_id = $1 AND command = 'REMOTE_WIPE' AND state = ANY($2) FOR UPDATE`, [deviceId, ACTIVE]);
      if (active.rows.length) throw new PatpsError(409, 'WIPE_PENDING', 'An active wipe request already exists');
      const id = crypto.randomUUID(); const nonce = token();
      const payload = {commandId: id, deviceId, command: 'REMOTE_WIPE', enrollmentId: m.enrollment_id, backupId: backup.backupId, nonce};
      const digest = sha256(canonical(payload));
      await c.query(`INSERT INTO patps_commands (id, user_id, device_id, enrollment_id, command, state, nonce, payload, payload_digest, expires_at, recovery_case_id) VALUES ($1,$2,$3,$4,'REMOTE_WIPE','QUEUED',$5,$6::jsonb,$7,NOW() + INTERVAL '10 minutes',$8)`,
        [id, String(userId), deviceId, m.enrollment_id, nonce, JSON.stringify(payload), digest, String(recoveryCaseId)]);
      const response = {commandId: id, state: 'QUEUED', command: 'REMOTE_WIPE', backupId: backup.backupId, completion: 'WAITING_FOR_SIGNED_DEVICE_RECEIPT'};
      await remember(c, userId, key, response);
      await audit(c, {action: 'PATPS_REMOTE_WIPE_QUEUED', userId, deviceId, commandId: id, enrollmentId: m.enrollment_id, recoveryCaseId: String(recoveryCaseId), backupId: backup.backupId, digest});
      return response;
    });
  }

  async function status({userId, deviceId}) {
    if (!(await pool.query(`SELECT 1 FROM devices WHERE id = $1 AND "userId" = $2`, [deviceId, String(userId)])).rowCount) throw new PatpsError(404, 'DEVICE_NOT_FOUND', 'Device not found');
    await management.reconcileEnrollment(pool, userId, deviceId);
    const e = (await pool.query(`SELECT management_mode, status AS enrollment_status, verified_at FROM patps_management_enrollments WHERE user_id = $1 AND device_id = $2 ORDER BY created_at DESC LIMIT 1`, [String(userId), deviceId])).rows[0];
    const wipe = (await pool.query(`SELECT id, command, state, created_at, completed_at FROM patps_commands WHERE user_id = $1 AND device_id = $2 ORDER BY created_at DESC LIMIT 5`, [String(userId), deviceId])).rows;
    return {...(e || {management_mode: null, enrollment_status: 'ENROLLMENT_REQUIRED'}), remoteWipeEnabled: env.PATPS_REMOTE_WIPE_ENABLED === 'true', commands: wipe};
  }

  /** The device collects what is waiting for it. Handing a command over is "delivered", never "done". Expired ones are closed first. */
  async function pull({deviceId}) {
    return txrun(async (c) => {
      await c.query(`UPDATE patps_commands SET state = 'EXPIRED' WHERE device_id = $1 AND state IN ('QUEUED','LEASED') AND expires_at <= NOW()`, [deviceId]);
      const rows = (await c.query(
        `UPDATE patps_commands SET state = 'DELIVERED', attempts = attempts + 1 WHERE id IN (SELECT id FROM patps_commands WHERE device_id = $1 AND state = 'QUEUED' AND expires_at > NOW() ORDER BY created_at LIMIT 5 FOR UPDATE SKIP LOCKED) RETURNING id, command, nonce, payload, payload_digest, expires_at`, [deviceId])).rows;
      for (const row of rows) await audit(c, {action: 'PATPS_COMMAND_DELIVERED', deviceId, commandId: row.id, command: row.command});
      return rows.map((r) => ({commandId: r.id, command: r.command, nonce: r.nonce, payload: r.payload, payloadDigest: r.payload_digest, expiresAt: r.expires_at}));
    });
  }

  async function receipt({deviceId, commandId, body}) {
    if (!body || typeof body !== 'object') throw new PatpsError(400, 'BAD_RECEIPT', 'A receipt is required');
    return txrun(async (c) => {
      const cmd = (await c.query(`SELECT * FROM patps_commands WHERE id = $1 AND device_id = $2 FOR UPDATE`, [commandId, deviceId])).rows[0];
      if (!cmd || !['DELIVERED', 'ACKNOWLEDGED', 'RUNNING'].includes(cmd.state)) throw new PatpsError(409, 'COMMAND_STATE', 'Command is not awaiting a result');
      if (body.nonce !== cmd.nonce || body.payloadDigest !== cmd.payload_digest) throw new PatpsError(401, 'RECEIPT_BINDING', 'Receipt binding is invalid');
      await adapters.verifyDeviceReceipt(deviceId, cmd, body);
      const wanted = cmd.command === 'REMOTE_WIPE' ? 'ERASE_COMPLETED' : 'POLICY_APPLIED';
      const ok = body.success === true && body.osResult === wanted;
      await c.query(`UPDATE patps_commands SET state = $2, result = $3::jsonb, completed_at = NOW() WHERE id = $1`, [commandId, ok ? 'COMPLETED' : 'FAILED', JSON.stringify({success: body.success === true, osResult: String(body.osResult || '').slice(0, 64), executedAt: body.executedAt})]);
      const digest = sha256(canonical({success: body.success === true, osResult: String(body.osResult || ''), executedAt: body.executedAt}));
      if (ok && cmd.command === 'PREVENT_WIPE') {
        await c.query(`INSERT INTO patps_prevent_wipe_policies (id, enrollment_id, state, requested_by, requested_policy, verified_policy, receipt_digest, verified_at) VALUES ($1,$2,'VERIFIED',$3,$4::jsonb,$4::jsonb,$5,NOW())`,
          [crypto.randomUUID(), cmd.enrollment_id, cmd.user_id, JSON.stringify({command: 'PREVENT_WIPE'}), digest]);
      }
      await audit(c, {action: ok ? (cmd.command === 'REMOTE_WIPE' ? 'PATPS_WIPE_OS_CONFIRMED' : 'PATPS_PREVENT_WIPE_CONFIRMED') : 'PATPS_COMMAND_FAILED', userId: cmd.user_id, deviceId, commandId, receiptDigest: digest});
      return {commandId, state: ok ? 'COMPLETED' : 'FAILED'};
    });
  }

  return {preventWipe, remoteWipe, status, pull, receipt};
}

module.exports = {createPatpsService, PatpsError};
