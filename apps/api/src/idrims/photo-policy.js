'use strict';
// IDRIMS R8.4: ownership-photo policy. Runs INSIDE the route's transaction, so the quota check and the insert are one atomic step per device
// and per owner (advisory locks, always taken in the same order, released at COMMIT/ROLLBACK).
//
//   upload  device must still belong to the caller, the account must be usable, and the per-device and per-owner quotas must hold
//   delete  refused (423) while the device has an open recovery case or an open ownership dispute: the photos may be evidence there
//
// Ownership photos are sanitized derivatives, not original forensic evidence; the originals (if any) stay in the registration-upload pipeline.
const LIMITS = Object.freeze({
  perDevice: Number(process.env.IDRIMS_PHOTOS_PER_DEVICE || 5),
  bytesPerDevice: Number(process.env.IDRIMS_PHOTO_BYTES_PER_DEVICE || 10 * 1024 * 1024),
  perOwner: Number(process.env.IDRIMS_PHOTOS_PER_OWNER || 25),
});
const CLOSED_CASE = ['RECOVERED', 'CLOSED', 'RESOLVED', 'CANCELLED'];
const fail = (status, code) => Object.assign(new Error(code), { status, code });
const lock = (client, key) => client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);

// A statement that fails inside the caller's transaction poisons it, so existence is checked first (to_regclass never errors) instead of catching 42P01.
const tableExists = async (client, name) => Boolean((await client.query('SELECT to_regclass($1) AS t', [name])).rows[0]?.t);

async function hasHold(client, deviceId) {
  if (await tableExists(client, 'recovery_cases')) {
    const cases = await client.query(
      `SELECT 1 FROM recovery_cases c WHERE COALESCE(to_jsonb(c)->>'deviceId', to_jsonb(c)->>'device_id') = $1 AND UPPER(COALESCE(to_jsonb(c)->>'status', '')) <> ALL($2::text[]) LIMIT 1`,
      [deviceId, CLOSED_CASE]);
    if (cases.rowCount) return true;
  }
  if (await tableExists(client, 'device_ownership_disputes')) {
    const disputes = await client.query(`SELECT 1 FROM device_ownership_disputes WHERE "existingDeviceId" = $1 AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`, [deviceId]);
    if (disputes.rowCount) return true;
  }
  return false;
}

function createPhotoPolicy({ principal }) {
  return async function photoPolicy(client, req, deviceId, action, bytes = 0) {
    const owner = String(principal(req));
    await lock(client, `idrims-photos:device:${deviceId}`);
    await lock(client, `idrims-photos:owner:${owner}`);
    // Ownership lifecycle, re-checked under the lock: the device may have been removed or reassigned since the route looked it up.
    const device = (await client.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, owner])).rows[0];
    if (!device) throw fail(404, 'DEVICE_NOT_FOUND');
    const account = (await client.query(
      `SELECT (to_jsonb(u)->>'account_deleted_at') IS NOT NULL AS deleted, COALESCE((to_jsonb(u)->>'operations_suspended')::boolean, false) AS suspended FROM users u WHERE u.id::text = $1`, [owner])).rows[0];
    if (!account || account.deleted || account.suspended) throw fail(403, 'ACCOUNT_RESTRICTED');

    if (action === 'upload') {
      const onDevice = (await client.query(`SELECT count(*)::int AS n, COALESCE(sum(octet_length(bytes)), 0)::bigint AS size FROM idrims.media WHERE kind = 'ownership' AND device_id = $1`, [deviceId])).rows[0];
      const forOwner = (await client.query(`SELECT count(*)::int AS n FROM idrims.media WHERE kind = 'ownership' AND owner_id = $1`, [owner])).rows[0];
      if (onDevice.n >= LIMITS.perDevice || Number(onDevice.size) + bytes > LIMITS.bytesPerDevice || forOwner.n >= LIMITS.perOwner) throw fail(409, 'PHOTO_QUOTA_EXCEEDED');
      return;
    }
    if (action === 'delete') {
      if (await hasHold(client, deviceId)) throw fail(423, 'EVIDENCE_HOLD');
      return;
    }
    throw fail(400, 'UNKNOWN_PHOTO_ACTION');
  };
}

/**
 * Removes ownership photos for a device, except while a hold applies (they stay until the hold ends and reconcileOwnershipPhotos clears them).
 * Call on device removal, account deletion and an ownership change. Returns { removed, kept }.
 */
async function cleanupDevicePhotos(client, deviceId, { ignoreHold = false } = {}) {
  const exists = (await client.query("SELECT to_regclass('idrims.media') AS t")).rows[0]?.t;
  if (!exists) return { removed: 0, kept: 0 };
  if (!ignoreHold && await hasHold(client, deviceId)) {
    const kept = await client.query(`SELECT count(*)::int AS n FROM idrims.media WHERE kind = 'ownership' AND device_id = $1`, [deviceId]);
    return { removed: 0, kept: kept.rows[0].n };
  }
  const removed = await client.query(`DELETE FROM idrims.media WHERE kind = 'ownership' AND device_id = $1`, [deviceId]);
  return { removed: removed.rowCount, kept: 0 };
}

/** Account erase: every ownership photo of every device the account owned (held devices keep theirs until the hold ends). */
async function cleanupOwnerPhotos(client, ownerId) {
  const exists = (await client.query("SELECT to_regclass('idrims.media') AS t")).rows[0]?.t;
  if (!exists) return { removed: 0, kept: 0 };
  const devices = (await client.query(`SELECT DISTINCT device_id FROM idrims.media WHERE kind = 'ownership' AND owner_id = $1`, [String(ownerId)])).rows;
  let removed = 0; let kept = 0;
  for (const { device_id: deviceId } of devices) {
    const result = await cleanupDevicePhotos(client, deviceId);
    removed += result.removed; kept += result.kept;
  }
  return { removed, kept };
}

/** A device changed owner: the previous owner's photos are removed and never shown to the new owner (reads also require owner_id = caller). */
async function onDeviceOwnerChanged(client, deviceId, previousOwnerId) {
  const exists = (await client.query("SELECT to_regclass('idrims.media') AS t")).rows[0]?.t;
  if (!exists) return { removed: 0 };
  const removed = await client.query(`DELETE FROM idrims.media WHERE kind = 'ownership' AND device_id = $1 AND owner_id = $2`, [deviceId, String(previousOwnerId)]);
  return { removed: removed.rowCount };
}

/** Maintenance: photos whose device no longer exists and that are not held. Run from the retention job. */
async function reconcileOwnershipPhotos(db) {
  if (!(await tableExists(db, 'idrims.media'))) return 0;
  const heldClause = (await tableExists(db, 'recovery_cases'))
    ? `AND NOT EXISTS (SELECT 1 FROM recovery_cases c WHERE COALESCE(to_jsonb(c)->>'deviceId', to_jsonb(c)->>'device_id') = m.device_id AND UPPER(COALESCE(to_jsonb(c)->>'status', '')) <> ALL($1::text[]))` : '';
  const result = await db.query(
    `DELETE FROM idrims.media m WHERE m.kind = 'ownership' AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.id = m.device_id) ${heldClause}`, heldClause ? [CLOSED_CASE] : []);
  return result.rowCount;
}

module.exports = { LIMITS, createPhotoPolicy, hasHold, cleanupDevicePhotos, cleanupOwnerPhotos, onDeviceOwnerChanged, reconcileOwnershipPhotos };
