'use strict';
/**
 * R8.5 Secure ownership transfer. Reuses the device registry, authentication (fresh MFA), R6 enrollment (proof of possession), R7 trust, the audit trail,
 * the IDRIMS photo cleanup and the registration-location hold. See db/migrations/20261127_device_transfers.sql for the states.
 *
 * Rules enforced here (and by the routes):
 *  - only the verified current owner can start one; the recipient is bound to an e-mail address, so the invitation works for that account only
 *  - the invitation is single-use, expires, and only its hash is stored; the same answer is given whether or not the recipient has an account
 *  - nothing moves at acceptance. Ownership changes only when the recipient has enrolled the device's own key, in the SAME transaction (completeOnEnrollment)
 *  - blocked while a recovery case, an ownership dispute or a legal hold applies, at invitation, at acceptance and again at completion
 *  - the previous owner's private data is not carried over: registration location, pairing codes, owner photos, pending commands, keys and R7 trust are
 *    removed or revoked; location history, backups, files, reports and trusted contacts stay with the previous owner (their queries are scoped by account)
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { hasHold, onDeviceOwnerChanged } = require('../idrims/photo-policy');
const { recordSecurityEvent } = require('../lib/security-audit');

const INVITATION_TTL_MS = Number(process.env.DEVICE_TRANSFER_INVITATION_HOURS || 24) * 3600 * 1000;
const ENROLLMENT_WINDOW_MS = Number(process.env.DEVICE_TRANSFER_ENROLLMENT_HOURS || 24) * 3600 * 1000;
const MAX_INITIATIONS_PER_HOUR = 5;
const OPEN = ['PENDING', 'ACCEPTED', 'BLOCKED'];

class TransferError extends Error { constructor(status, code, message) { super(message || code); this.status = status; this.code = code; } }
const fail = (status, code, message) => new TransferError(status, code, message);

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const emailHash = (email) => sha256(String(email || '').trim().toLowerCase());
const lock = (client, deviceId) => client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`device-transfer:${deviceId}`]);

let schemaReady;
function ensureTransferSchema(db) {
  if (!schemaReady) {
    const sql = fs.readFileSync(path.join(__dirname, '../../db/migrations/20261127_device_transfers.sql'), 'utf8');
    schemaReady = db.query(sql).catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}
const resetSchemaCacheForTests = () => { schemaReady = null; };

const tableExists = async (client, name) => Boolean((await client.query('SELECT to_regclass($1) AS t', [name])).rows[0]?.t);

/** Why this device cannot be transferred right now, or null. Checked at invitation, acceptance and completion. */
async function blocker(client, deviceId) {
  if (await hasHold(client, deviceId)) return 'ACTIVE_RECOVERY_OR_DISPUTE';
  if (await tableExists(client, 'device_registration_locations')) {
    const held = await client.query('SELECT 1 FROM device_registration_locations WHERE "deviceId" = $1 AND legal_hold LIMIT 1', [deviceId]);
    if (held.rowCount) return 'LEGAL_HOLD';
  }
  return null;
}
const BLOCK_MESSAGE = {
  ACTIVE_RECOVERY_OR_DISPUTE: 'A device with an open lost/stolen case or an ownership dispute cannot be transferred. Resolve it through the normal process first.',
  LEGAL_HOLD: 'A device under legal hold cannot be transferred until the hold is released.',
};

function present(row) {
  if (!row) return null;
  return {
    id: row.id, deviceId: row.device_id, state: row.state, reason: row.state_reason || undefined,
    invitationExpiresAt: new Date(row.invitation_expires_at).toISOString(), createdAt: new Date(row.created_at).toISOString(),
    acceptedAt: row.accepted_at ? new Date(row.accepted_at).toISOString() : undefined,
    enrollmentExpiresAt: row.enrollment_expires_at ? new Date(row.enrollment_expires_at).toISOString() : undefined,
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : undefined,
  };
}

const EventEmitter = require('events');
/** In-process signal for live streams; the durable record is device_transfer_notifications. Other replicas converge through deliverPending/their next read, and
 *  every read path is also gated on current ownership, so a missed signal never exposes data. */
const emitter = new EventEmitter();
emitter.setMaxListeners(0);

async function notify(client, { transferId, userId, kind, deviceId }) {
  const label = (await client.query('SELECT name FROM devices WHERE id = $1', [deviceId])).rows[0]?.name || null;
  await client.query('INSERT INTO device_transfer_notifications (id, transfer_id, user_id, kind, device_label) VALUES ($1,$2,$3,$4,$5)', [crypto.randomUUID(), transferId, String(userId), kind, label]);
}

/** Deliver queued notifications (SSE event now; the row stays as the in-app notification). Retryable; a failure is recorded and never touches ownership. */
async function deliverPending(db, publish, limit = 50) {
  await ensureTransferSchema(db);
  const rows = (await db.query('SELECT * FROM device_transfer_notifications WHERE delivered_at IS NULL AND attempts < 5 ORDER BY created_at LIMIT $1', [limit])).rows;
  let delivered = 0;
  for (const row of rows) {
    try {
      await publish(row.user_id, 'device.transfer', { kind: row.kind, transferId: row.transfer_id, device: row.device_label || undefined });
      await db.query('UPDATE device_transfer_notifications SET delivered_at = NOW(), attempts = attempts + 1 WHERE id = $1', [row.id]);
      delivered += 1;
    } catch (error) {
      await db.query('UPDATE device_transfer_notifications SET attempts = attempts + 1, last_error = $2 WHERE id = $1', [row.id, String(error?.message || error).slice(0, 200)]).catch(() => undefined);
    }
  }
  return delivered;
}

async function listNotifications(db, { userId }) {
  await ensureTransferSchema(db);
  return (await db.query('SELECT id, transfer_id, kind, device_label, created_at FROM device_transfer_notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [String(userId)])).rows
    .map((r) => ({ id: r.id, transferId: r.transfer_id, kind: r.kind, device: r.device_label || undefined, createdAt: new Date(r.created_at).toISOString() }));
}

async function audit(client, userId, deviceId, action, metadata = {}) {
  await recordSecurityEvent(client, { userId, deviceId, action, severity: 'INFO', metadata }, { strict: true });
}

/** Marks stale open transfers expired. Safe to run at any time. */
async function expireStale(db) {
  await ensureTransferSchema(db);
  const result = await db.query(
    `UPDATE device_transfers SET state = 'EXPIRED', state_reason = 'expired', updated_at = NOW()
      WHERE (state = 'PENDING' AND invitation_expires_at <= NOW()) OR (state IN ('ACCEPTED','BLOCKED') AND COALESCE(enrollment_expires_at, invitation_expires_at) <= NOW())`);
  return result.rowCount;
}

/** The owner starts a transfer. Returns the secret ONCE: the owner hands the link to the recipient. */
async function initiate(pool, { ownerId, deviceId, recipientEmail, createId = () => crypto.randomUUID() }) {
  const email = String(recipientEmail || '').trim().toLowerCase();
  if (!/^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{2,}$/.test(email) || email.length > 254) throw fail(400, 'RECIPIENT_INVALID', 'Enter the recipient\'s e-mail address.');
  await ensureTransferSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lock(client, deviceId);
    await expireStale(client);
    const device = (await client.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2 FOR UPDATE', [deviceId, ownerId])).rows[0];
    if (!device) throw fail(404, 'DEVICE_NOT_FOUND', 'Device not found');
    const owner = (await client.query('SELECT email FROM users WHERE id::text = $1', [ownerId])).rows[0];
    if (owner && String(owner.email).trim().toLowerCase() === email) throw fail(400, 'RECIPIENT_INVALID', 'Choose a different account than your own.');
    const blocked = await blocker(client, deviceId);
    if (blocked) throw fail(409, 'TRANSFER_BLOCKED', BLOCK_MESSAGE[blocked]);
    const recent = await client.query(`SELECT count(*)::int AS n FROM device_transfers WHERE from_user_id = $1 AND created_at > NOW() - interval '1 hour'`, [ownerId]);
    if (recent.rows[0].n >= MAX_INITIATIONS_PER_HOUR) throw fail(429, 'TRANSFER_RATE_LIMITED', 'Too many transfer invitations. Try again later.');
    const open = await client.query(`SELECT 1 FROM device_transfers WHERE device_id = $1 AND state = ANY($2::text[])`, [deviceId, OPEN]);
    if (open.rowCount) throw fail(409, 'TRANSFER_ALREADY_OPEN', 'This device already has a transfer in progress. Cancel it first.');
    const secret = crypto.randomBytes(32).toString('base64url');
    const recipient = (await client.query(`SELECT id FROM users WHERE lower(email) = $1 AND COALESCE(email_verified, false) AND id::text <> $2 LIMIT 1`, [email, ownerId])).rows[0];
    const row = (await client.query(
      `INSERT INTO device_transfers (id, device_id, from_user_id, to_user_id, recipient_email_hash, token_hash, state, invitation_expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,'PENDING',$7) RETURNING *`,
      [createId(), deviceId, ownerId, recipient ? String(recipient.id) : null, emailHash(email), sha256(secret), new Date(Date.now() + INVITATION_TTL_MS)])).rows[0];
    await audit(client, ownerId, deviceId, 'DEVICE_TRANSFER_INITIATED', { transferId: row.id, expiresAt: row.invitation_expires_at });
    await client.query('COMMIT');
    // The same shape whether or not the recipient has an account: the caller learns nothing about who holds one.
    return { transfer: present(row), secret };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') throw fail(409, 'TRANSFER_ALREADY_OPEN', 'This device already has a transfer in progress. Cancel it first.');
    throw error;
  } finally { client.release(); }
}

/** The recipient accepts with the secret. Nothing moves yet: the recipient must now enroll the device's own key. */
async function accept(pool, { userId, userEmail, secret }) {
  await ensureTransferSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = (await client.query('SELECT * FROM device_transfers WHERE token_hash = $1', [sha256(secret)])).rows[0];
    // Wrong, spent, expired and someone else's invitations all look the same.
    const notFound = () => fail(404, 'TRANSFER_NOT_FOUND', 'This invitation is not valid.');
    if (!found) throw notFound();
    await lock(client, found.device_id);
    const row = (await client.query('SELECT * FROM device_transfers WHERE id = $1 FOR UPDATE', [found.id])).rows[0];
    if (!['PENDING', 'BLOCKED'].includes(row.state) || new Date(row.invitation_expires_at).getTime() <= Date.now()) throw notFound();
    const me = (await client.query(`SELECT COALESCE(u.email_verified, false) AS verified, (to_jsonb(u)->>'account_deleted_at') IS NOT NULL AS deleted_flag FROM users u WHERE u.id::text = $1`, [String(userId)])).rows[0];
    if (!me || me.deleted_flag) throw notFound();
    if (!me.verified) throw fail(403, 'EMAIL_NOT_VERIFIED', 'Verify your e-mail address before accepting a transfer.');
    const bound = row.to_user_id ? row.to_user_id === String(userId) : row.recipient_email_hash === emailHash(userEmail);
    if (!bound || row.from_user_id === String(userId)) throw notFound();
    const device = (await client.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2 FOR UPDATE', [row.device_id, row.from_user_id])).rows[0];
    if (!device) throw fail(409, 'TRANSFER_STALE', 'The device is no longer with the person who offered it.');
    const blocked = await blocker(client, row.device_id);
    if (blocked) {
      await client.query(`UPDATE device_transfers SET state = 'BLOCKED', state_reason = $2, updated_at = NOW() WHERE id = $1`, [row.id, blocked]);
      await audit(client, userId, row.device_id, 'DEVICE_TRANSFER_BLOCKED', { transferId: row.id, reason: blocked });
      await client.query('COMMIT');
      throw fail(409, 'TRANSFER_BLOCKED', BLOCK_MESSAGE[blocked]);
    }
    await assertQuota(client, userId);
    const updated = (await client.query(
      `UPDATE device_transfers SET state = 'ACCEPTED', state_reason = NULL, to_user_id = $2, accepted_at = NOW(), enrollment_expires_at = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [row.id, String(userId), new Date(Date.now() + ENROLLMENT_WINDOW_MS)])).rows[0];
    await audit(client, userId, row.device_id, 'DEVICE_TRANSFER_ACCEPTED', { transferId: row.id });
    await audit(client, row.from_user_id, row.device_id, 'DEVICE_TRANSFER_ACCEPTED_BY_RECIPIENT', { transferId: row.id });
    await notify(client, { transferId: row.id, userId: row.from_user_id, kind: 'TRANSFER_ACCEPTED', deviceId: row.device_id });
    await client.query('COMMIT');
    return present(updated);
  } catch (error) {
    if (!(error instanceof TransferError && error.code === 'TRANSFER_BLOCKED')) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

async function assertQuota(client, userId) {
  const user = (await client.query('SELECT max_devices FROM users WHERE id::text = $1', [String(userId)])).rows[0];
  const limit = Number(user?.max_devices);
  if (!Number.isFinite(limit) || limit <= 0) return;
  const owned = (await client.query('SELECT count(*)::int AS n FROM devices WHERE "userId" = $1', [String(userId)])).rows[0].n;
  if (owned >= limit) throw fail(409, 'RECIPIENT_QUOTA_EXCEEDED', 'The recipient has reached the device limit of their plan.');
}

async function transition(pool, { id, actorId, role, to }) {
  await ensureTransferSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = (await client.query('SELECT device_id FROM device_transfers WHERE id = $1', [id])).rows[0];
    if (!found) throw fail(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
    await lock(client, found.device_id);
    const row = (await client.query('SELECT * FROM device_transfers WHERE id = $1 FOR UPDATE', [id])).rows[0];
    const party = role === 'owner' ? row.from_user_id === String(actorId) : row.to_user_id === String(actorId);
    if (!party) throw fail(404, 'TRANSFER_NOT_FOUND', 'Transfer not found');
    if (!OPEN.includes(row.state)) throw fail(409, 'TRANSFER_CLOSED', 'This transfer is already finished.');
    const updated = (await client.query(`UPDATE device_transfers SET state = $2, state_reason = $3, updated_at = NOW() WHERE id = $1 RETURNING *`, [id, to, to.toLowerCase()])).rows[0];
    await audit(client, actorId, row.device_id, `DEVICE_TRANSFER_${to}`, { transferId: id });
    // tell the other party (the owner learns of a decline; an accepted recipient learns of a cancellation)
    const other = role === 'owner' ? row.to_user_id : row.from_user_id;
    if (other) await notify(client, { transferId: id, userId: other, kind: `TRANSFER_${to}`, deviceId: row.device_id });
    await client.query('COMMIT');
    return present(updated);
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
}
const cancel = (pool, { id, ownerId }) => transition(pool, { id, actorId: ownerId, role: 'owner', to: 'CANCELLED' });
// A recipient who has not accepted yet is not on the row (the invitation is bound by e-mail), so declining needs the secret, not an id.
async function decline(pool, { userId, userEmail, secret }) {
  await ensureTransferSchema(pool);
  const row = (await pool.query('SELECT id, to_user_id, recipient_email_hash FROM device_transfers WHERE token_hash = $1', [sha256(secret)])).rows[0];
  const bound = row && (row.to_user_id ? row.to_user_id === String(userId) : row.recipient_email_hash === emailHash(userEmail));
  if (!bound) throw fail(404, 'TRANSFER_NOT_FOUND', 'This invitation is not valid.');
  await pool.query('UPDATE device_transfers SET to_user_id = COALESCE(to_user_id, $2) WHERE id = $1 AND state IN (\'PENDING\',\'BLOCKED\')', [row.id, String(userId)]);
  return transition(pool, { id: row.id, actorId: userId, role: 'recipient', to: 'DECLINED' });
}

async function listForDevice(pool, { ownerId, deviceId }) {
  await ensureTransferSchema(pool);
  await expireStale(pool);
  return (await pool.query('SELECT * FROM device_transfers WHERE device_id = $1 AND from_user_id = $2 ORDER BY created_at DESC LIMIT 20', [deviceId, ownerId])).rows.map(present);
}

/** R6 hook: may this account start a device enrollment for a device it does not own yet? Only the accepted recipient, inside the window. */
async function authorizeEnrollee(db, { userId, deviceId }) {
  if (!(await tableExists(db, 'device_transfers'))) return false;
  const row = await db.query(
    `SELECT 1 FROM device_transfers WHERE device_id = $1 AND to_user_id = $2 AND state = 'ACCEPTED' AND enrollment_expires_at > NOW() LIMIT 1`, [deviceId, String(userId)]);
  return row.rowCount > 0;
}

/**
 * R6 hook, called INSIDE the enrollment transaction after the proof of possession (the verified key) and before the key is stored: if the enrolling account is
 * the accepted recipient of this device, ownership moves now, atomically with the key. A failure anywhere rolls back the key and the ownership change together.
 * Returns true when a transfer was completed.
 */
async function completeOnEnrollment(client, { userId, deviceId, keyId = null }) {
  if (!(await tableExists(client, 'device_transfers'))) return false;
  await lock(client, deviceId);
  const row = (await client.query(
    `SELECT * FROM device_transfers WHERE device_id = $1 AND to_user_id = $2 AND state = 'ACCEPTED' AND enrollment_expires_at > NOW() FOR UPDATE`, [deviceId, String(userId)])).rows[0];
  if (!row) return false;
  const device = (await client.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2 FOR UPDATE', [deviceId, row.from_user_id])).rows[0];
  if (!device) throw fail(409, 'TRANSFER_STALE', 'The device is no longer with the person who offered it.');
  const blocked = await blocker(client, deviceId);
  if (blocked) throw fail(409, 'TRANSFER_BLOCKED', BLOCK_MESSAGE[blocked]);
  await assertQuota(client, userId);

  // ownership and a fresh trust lifecycle for the new owner
  await client.query(
    `UPDATE devices SET "userId" = $2, trust_status = 'pending', "updatedAt" = NOW(),
            registration_metadata = jsonb_build_object('registrationStatus', 'PENDING_OWNERSHIP_VERIFICATION', 'transferId', $3::text, 'transferredAt', NOW()::text)
      WHERE id = $1`, [deviceId, String(userId), row.id]);
  // the previous owner's device credentials and bound work
  await client.query(`UPDATE r6_device_keys SET status = 'revoked', revoked_at = now(), revoked_reason = 'transferred' WHERE device_id = $1 AND status = 'active'`, [deviceId]);
  if (await tableExists(client, 'r7.device_trust')) await client.query('DELETE FROM r7.device_trust WHERE device_id = $1', [deviceId]); // the new owner starts from a clean trust record
  if (await tableExists(client, 'r7.commands')) await client.query(`UPDATE r7.commands SET state = 'cancelled' WHERE device_id = $1 AND state IN ('pending','leased')`, [deviceId]);
  await client.query(
    `UPDATE device_commands SET status = 'FAILED', "failureReason" = 'The device changed owner', "failedAt" = NOW() WHERE "deviceId" = $1 AND status IN ('QUEUED','SENT','ACKNOWLEDGED','RUNNING')`, [deviceId]).catch(() => undefined);
  // the previous owner's private data about this device is not inherited
  if (await tableExists(client, 'device_protection_settings')) await client.query('DELETE FROM device_protection_settings WHERE device_id = $1', [deviceId]); // the new owner chooses their own protection settings
  if (await tableExists(client, 'device_registration_pairings')) await client.query('DELETE FROM device_registration_pairings WHERE "deviceId" = $1', [deviceId]);
  if (await tableExists(client, 'device_registration_locations')) await client.query('DELETE FROM device_registration_locations WHERE "deviceId" = $1', [deviceId]); // a legal hold blocked us above
  await onDeviceOwnerChanged(client, deviceId, row.from_user_id);
  await client.query(`UPDATE device_transfers SET state = 'COMPLETED', state_reason = NULL, completed_at = NOW(), new_key_id = $2, updated_at = NOW() WHERE id = $1`, [row.id, keyId ? String(keyId) : null]);
  await audit(client, row.from_user_id, deviceId, 'DEVICE_TRANSFER_COMPLETED_FROM', { transferId: row.id });
  await audit(client, userId, deviceId, 'DEVICE_TRANSFER_COMPLETED_TO', { transferId: row.id });
  await notify(client, { transferId: row.id, userId: row.from_user_id, kind: 'TRANSFER_COMPLETED_OUT', deviceId });
  await notify(client, { transferId: row.id, userId, kind: 'TRANSFER_COMPLETED_IN', deviceId });
  // live streams: the previous owner's connections stop carrying this device from this moment (signal fires after the surrounding transaction commits)
  setImmediate(() => emitter.emit('revoked', { deviceId, userId: String(row.from_user_id) }));
  return true;
}

module.exports = {
  TransferError, INVITATION_TTL_MS, ENROLLMENT_WINDOW_MS, ensureTransferSchema, resetSchemaCacheForTests, blocker, initiate, accept, cancel, decline, listForDevice,
  authorizeEnrollee, completeOnEnrollment, expireStale, present, emitter, deliverPending, listNotifications,
};
