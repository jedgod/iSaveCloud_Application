'use strict';
/**
 * One physical device, one account.
 *
 * device_identifier_registry holds the keyed (HMAC) hash of each hardware identifier of every registered device, with a UNIQUE index
 * on (identifier_type, value_hash). A second account that presents an identifier already claimed gets a neutral refusal, an audit event
 * and an OPEN row in device_ownership_disputes for staff review. The refused account is never told who owns the device.
 * The same account presenting its own identifier again is treated as a retry (replay), not a conflict.
 * ICCID is not claimed (a SIM moves between phones). Rows disappear with the device (ON DELETE CASCADE), so removing a device frees its identifiers.
 */
const crypto = require('crypto');
const {ensureOnce} = require('./schema-once');

async function ensureDeviceConflictSchemaDdl(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS device_identifier_registry (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      identifier_type TEXT NOT NULL,
      value_hash TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      UNIQUE (identifier_type, value_hash)
    )`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_device_identifier_registry_device ON device_identifier_registry("deviceId")');
  await client.query('CREATE INDEX IF NOT EXISTS idx_device_identifier_registry_user ON device_identifier_registry("userId")');
  await client.query(`
    CREATE TABLE IF NOT EXISTS device_ownership_disputes (
      id TEXT PRIMARY KEY,
      "claimantUserId" TEXT NOT NULL,
      "existingDeviceId" TEXT REFERENCES devices(id) ON DELETE SET NULL,
      identifier_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      reviewed_by TEXT,
      reviewed_at TIMESTAMP,
      resolution TEXT
    )`);
  await client.query('CREATE INDEX IF NOT EXISTS idx_device_ownership_disputes_status ON device_ownership_disputes(status, created_at DESC)');
  // Lookup indexes for cross-account duplicate checks (these used to be full table scans).
  await client.query('CREATE INDEX IF NOT EXISTS idx_devices_imei_hash ON devices(imei_hash) WHERE imei_hash IS NOT NULL');
}

function ensureDeviceConflictSchema() {
  return ensureOnce('device-conflicts', ensureDeviceConflictSchemaDdl);
}

/**
 * Inside the registration transaction, AFTER the device row exists (foreign key). `claims` = [{type, hash}].
 * @returns {{ok:true}|{ok:false, sameUser:boolean, existingDeviceId:string|null, identifierType:string}}
 */
async function claimIdentifiers(client, {userId, deviceId, claims}) {
  for (const claim of claims) {
    if (!claim.hash) continue;
    const inserted = await client.query(
      `INSERT INTO device_identifier_registry (id, "userId", "deviceId", identifier_type, value_hash)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (identifier_type, value_hash) DO NOTHING RETURNING id`,
      [crypto.randomUUID(), String(userId), deviceId, claim.type, claim.hash],
    );
    if (inserted.rowCount) continue;
    const owner = await client.query(
      'SELECT "userId", "deviceId" FROM device_identifier_registry WHERE identifier_type = $1 AND value_hash = $2',
      [claim.type, claim.hash],
    );
    const row = owner.rows[0];
    // The row can vanish between the two statements (the owning device was just deleted): treat as a transient retry.
    if (!row) return {ok: false, sameUser: true, existingDeviceId: null, identifierType: claim.type};
    return {ok: false, sameUser: String(row.userId) === String(userId), existingDeviceId: row.deviceId, identifierType: claim.type};
  }
  return {ok: true};
}

/** Call AFTER the registration transaction was rolled back, on its own connection, so the record survives the rollback. */
async function recordOwnershipDispute(pool, {claimantUserId, existingDeviceId, identifierType, req, source}) {
  try {
    const id = crypto.randomUUID();
    const details = {source, ip: String(req?.ip || ''), requestId: String(req?.id || '')};
    await pool.query(
      `INSERT INTO device_ownership_disputes (id, "claimantUserId", "existingDeviceId", identifier_type, details) VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [id, String(claimantUserId), existingDeviceId, identifierType, JSON.stringify(details)],
    );
    await pool.query(
      `INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES ($1,$2,NULL,'DEVICE_REGISTRATION_CONFLICT','WARNING',$3::jsonb)`,
      [crypto.randomUUID(), String(claimantUserId), JSON.stringify({disputeId: id, identifierType, source})],
    );
    return id;
  } catch {
    return null; // best effort: the refusal must not depend on bookkeeping
  }
}

const CONFLICT_RESPONSE = Object.freeze({
  error: 'This device cannot be registered with the details provided. Our team has been notified and may contact you.',
  code: 'DEVICE_REGISTRATION_CONFLICT',
});

module.exports = {CONFLICT_RESPONSE, claimIdentifiers, ensureDeviceConflictSchema, recordOwnershipDispute};
