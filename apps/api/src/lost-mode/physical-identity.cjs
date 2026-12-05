'use strict';
/**
 * Canonical physical-device identity (policy 3.1). One handset can have several iSaveCloud registrations; Lost Mode
 * must still refuse to target the device that is asking. Two registrations are the SAME physical device when they
 * share any strong signal:
 *
 *   device      the iSaveCloud device record id
 *   ident       a keyed hash of a hardware identifier (IMEI, serial number, EID) from device_identifier_registry
 *   install     the app installation id bound to the record
 *   fingerprint the registration's device fingerprint
 *   r6key       the fingerprint of a hardware-backed device key (r6_device_keys)
 *
 * IMEI or serial alone is not relied on: any one shared signal is enough to block, so a registration that hides
 * one identifier is still caught by another. Raw identifiers never leave the database here; only hashes do.
 */

const MISSING = new Set(['42P01', '42703', '3F000']);

function keysOf(row) {
  const keys = new Set();
  const add = (kind, value) => {
    const text = value == null ? '' : String(value).trim();
    if (text) keys.add(`${kind}:${text}`);
  };
  add('device', row.deviceId);
  for (const ident of row.identifierHashes || []) add('ident', ident);
  add('install', row.installationId);
  add('fingerprint', row.deviceFingerprint);
  for (const key of row.keyFingerprints || []) add('r6key', key);
  return keys;
}

/** Pure. @returns {{same:boolean, sharedSignals:string[]}} sharedSignals names the KINDS only, never the values. */
function samePhysicalDevice(a, b) {
  if (!a || !b) return {same: false, sharedSignals: []};
  const left = keysOf(a);
  const shared = new Set();
  for (const key of keysOf(b)) if (left.has(key)) shared.add(key.split(':')[0]);
  return {same: shared.size > 0, sharedSignals: [...shared].sort()};
}

async function optionalRows(db, sql, params) {
  try {
    return (await db.query(sql, params)).rows;
  } catch (error) {
    if (MISSING.has(error?.code)) return [];
    throw error;
  }
}

/** Loads the identity signals of one device record, or null when it does not exist. */
async function loadPhysicalIdentity(db, deviceId) {
  const device = (
    await optionalRows(
      db,
      `SELECT d.id, d."userId" AS "ownerId",
              COALESCE(to_jsonb(d)->>'installation_id', d.registration_metadata->>'installationId') AS "installationId",
              d.registration_metadata->>'deviceFingerprint' AS "deviceFingerprint"
         FROM devices d WHERE d.id = $1 LIMIT 1`,
      [String(deviceId)],
    )
  )[0];
  if (!device) return null;
  const identifiers = await optionalRows(
    db,
    'SELECT identifier_type, value_hash FROM device_identifier_registry WHERE "deviceId" = $1',
    [device.id],
  );
  const keys = await optionalRows(
    db,
    `SELECT key_fingerprint FROM r6_device_keys WHERE device_id = $1 AND key_fingerprint IS NOT NULL`,
    [device.id],
  );
  return {
    deviceId: device.id,
    ownerId: device.ownerId == null ? null : String(device.ownerId),
    installationId: device.installationId,
    deviceFingerprint: device.deviceFingerprint,
    identifierHashes: identifiers.map((row) => `${row.identifier_type}:${row.value_hash}`),
    keyFingerprints: keys.map((row) => row.key_fingerprint),
  };
}

module.exports = {loadPhysicalIdentity, samePhysicalDevice};
