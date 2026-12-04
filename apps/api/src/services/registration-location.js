'use strict';
/**
 * R8.3 Device Registration Location and Origin Tracking (DRLOT).
 *
 * The position a device reported when it was registered, kept apart from routine location history (device_locations) so that history
 * retention never removes it. Design rules (docs/r8.3-registration-location-evidence.md):
 *  - consent first: no consent, no record. Registration itself never depends on location permission
 *  - validated by the shared location service (validateLocationReport): the same coordinate, range and capture-time rules as every report
 *  - nothing is invented: no geocoding, no default coordinates, accuracy stays NULL when the device gave none
 *  - written once and immutable (database trigger); a later GPS report never fills or replaces it
 *  - R6: a verified device signature marks it SIGNED (key id kept); a device with no key yet is UNATTESTED, labelled as such everywhere
 *  - R7: the device's trust state and risk at that moment are stored with it
 *  - ownership, audit and legal hold are enforced here, in the route and in the database
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const locations = require('./location-records');

const CONSENT_VERSION = 'drlot-2026-11';
const pairedNote = (method) => `Registration ${method === 'NFC' ? 'NFC' : 'QR'} scan location \u2014 reported by the scanning phone; not confirmed as the registered device\u2019s location.`;
const SOURCES = new Set(['DEVICE_GPS', 'DEVICE_USB', 'BROWSER_GEOLOCATION']);
const METHODS = new Set(['AUTO_DETECT', 'USB', 'QR', 'NFC', 'MANUAL']);
const MAX_CAPTURE_AGE_MS = 10 * 60 * 1000; // a registration fix must be taken around the time of registration
const MAX_FUTURE_MS = 60 * 1000;

class RegistrationLocationError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}
const fail = (status, code, message) => new RegistrationLocationError(status, code, message);

let schemaReady;
/** The table is defined once, in the migration; the same file creates it lazily on a database that has not had the migration applied. */
function ensureRegistrationLocationSchema(db) {
  if (!schemaReady) {
    const sql = ['20261125_registration_location.sql', '20261126_registration_pairing.sql', '20261128_registration_pairing_transport.sql'].map((file) => fs.readFileSync(path.join(__dirname, '../../db/migrations', file), 'utf8')).join('\n');
    schemaReady = db.query(sql).catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}
const resetSchemaCacheForTests = () => { schemaReady = null; };

/** Public shape of a stored row. Never includes the owner id or key material. */
function present(row) {
  if (!row) return null;
  const paired = row.paired_scan === true;
  return {
    deviceId: row.deviceId,
    // A paired scan is the scanning phone's position, not the registered device's: it never carries the plain "Registration Location" label.
    label: paired ? (row.method === 'NFC' ? 'Registration NFC Scan Location' : 'Registration QR Scan Location') : 'Registration Location',
    note: paired ? pairedNote(row.method) : undefined,
    lat: row.lat,
    lng: row.lng,
    accuracy: row.accuracy_m ?? null,
    capturedAt: new Date(row.capturedAt).toISOString(),
    recordedAt: new Date(row.recordedAt).toISOString(),
    source: row.source,
    method: row.method,
    attestation: row.attestation,
    trust: row.trust_state ? { state: row.trust_state, risk: row.trust_risk ?? null } : null,
    consentVersion: row.consent_version,
    pairedScan: row.paired_scan === true,
    legalHold: row.legal_hold === true,
  };
}

/**
 * Validates and stores the registration location. `trust` is the R7 record (or null), `r6Device` is req.r6Device when the request carried a
 * verified R6 signature. Throws RegistrationLocationError.
 */
async function recordRegistrationLocation(db, { userId, deviceId, body = {}, r6Device = null, trust = null, now = new Date(), createId = () => crypto.randomUUID() }) {
  const consent = body.consent;
  if (!consent || consent.granted !== true) throw fail(400, 'CONSENT_REQUIRED', 'Consent is required to record a registration location. Registration does not need it.');
  if (consent.version !== CONSENT_VERSION) throw fail(400, 'CONSENT_VERSION_MISMATCH', 'The consent text has changed; ask again.');
  const source = String(body.source || '');
  const method = String(body.method || '');
  if (!SOURCES.has(source)) throw fail(400, 'SOURCE_INVALID', 'source must be DEVICE_GPS, DEVICE_USB or BROWSER_GEOLOCATION');
  if (!METHODS.has(method)) throw fail(400, 'METHOD_INVALID', 'method must be AUTO_DETECT, USB, QR, NFC or MANUAL');
  if (method === 'MANUAL' && source !== 'DEVICE_GPS') throw fail(400, 'METHOD_SOURCE_MISMATCH', 'A manually registered device can only add a location from its own GPS');
  const pairingCode = typeof body.pairingCode === 'string' && body.pairingCode ? body.pairingCode : null;
  if (pairingCode && ((method !== 'QR' && method !== 'NFC') || source !== 'DEVICE_GPS')) throw fail(400, 'METHOD_SOURCE_MISMATCH', 'A paired scan is a QR or NFC registration reported by the phone\'s own GPS');
  // A QR or NFC claim must be backed by the one-time code shown on the registration screen (or by the device's own verified signature).
  if ((method === 'QR' || method === 'NFC') && !pairingCode && !r6Device) throw fail(400, 'PAIRING_REQUIRED', 'Scan the QR code or tap the NFC tag from the registration screen to record the location this way.');

  // The shared location service decides what a valid position is (numbers, ranges, capture time). 0,0 is a real place and is accepted.
  const checked = locations.validateLocationReport({ latitude: body.latitude, longitude: body.longitude, accuracy: body.accuracy, capturedAt: body.capturedAt }, now);
  if (!checked.ok) throw fail(400, checked.code, checked.error);
  const { report } = checked;
  if (!body.capturedAt) throw fail(400, 'CAPTURE_TIME_REQUIRED', 'capturedAt is required: the time the device took the fix');
  const age = now.getTime() - report.recordedAt.getTime();
  if (checked.report.clockSkew || age < -MAX_FUTURE_MS) throw fail(400, 'CAPTURE_TIME_IN_FUTURE', 'capturedAt is in the future');
  if (age > MAX_CAPTURE_AGE_MS) throw fail(400, 'LOCATION_STALE', 'The fix is too old to be the registration location. Take a new one.');

  await ensureRegistrationLocationSchema(db);
  const device = (await db.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, userId])).rows[0];
  if (!device) throw fail(404, 'DEVICE_NOT_FOUND', 'Device not found');

  if (pairingCode) await consumePairing(db, { userId, deviceId, code: pairingCode, transport: method }); // same transaction as the insert: a failed insert un-spends the code
  try {
    const row = (await db.query(
      `INSERT INTO device_registration_locations
         (id, "deviceId", "userId", lat, lng, accuracy_m, "capturedAt", source, method, consent_version, consent_at, attestation, r6_key_id, trust_state, trust_risk, paired_scan)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),$11,$12,$13,$14,$15) RETURNING *`,
      [createId(), deviceId, String(userId), report.lat, report.lng, report.accuracy, report.recordedAt, source, method, CONSENT_VERSION,
        r6Device ? 'SIGNED' : 'UNATTESTED', r6Device?.keyId ?? null, trust?.state ?? null, Number.isFinite(Number(trust?.risk_score)) ? Number(trust.risk_score) : null, Boolean(pairingCode)],
    )).rows[0];
    return row;
  } catch (error) {
    if (error.code === '23505') throw fail(409, 'REGISTRATION_LOCATION_EXISTS', 'This device already has a registration location. It is never replaced.');
    throw error;
  }
}

const PAIRING_TTL_MS = { QR: 10 * 60 * 1000, NFC: 5 * 60 * 1000 };
const hashCode = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');

/** A one-time code for the QR on the registration screen. Stored only as a hash; a newer code replaces any unused older one for the device. */
async function createPairing(db, { userId, deviceId, transport = 'QR', createId = () => crypto.randomUUID() }) {
  if (transport !== 'QR' && transport !== 'NFC') throw fail(400, 'TRANSPORT_INVALID', 'transport must be QR or NFC');
  await ensureRegistrationLocationSchema(db);
  const device = (await db.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, userId])).rows[0];
  if (!device) throw fail(404, 'DEVICE_NOT_FOUND', 'Device not found');
  const existing = await db.query('SELECT 1 FROM device_registration_locations WHERE "deviceId" = $1', [deviceId]);
  if (existing.rowCount) throw fail(409, 'REGISTRATION_LOCATION_EXISTS', 'This device already has a registration location. It is never replaced.');
  await db.query('DELETE FROM device_registration_pairings WHERE "deviceId" = $1 AND used_at IS NULL', [deviceId]);
  const code = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS[transport]);
  await db.query('INSERT INTO device_registration_pairings (id, "deviceId", "userId", code_hash, expires_at, transport) VALUES ($1,$2,$3,$4,$5,$6)', [createId(), deviceId, String(userId), hashCode(code), expiresAt, transport]);
  return { code, expiresAt: expiresAt.toISOString(), transport };
}

/** Spends a code for this account and device. Wrong, expired, used and someone else's codes are all the same refusal. */
async function consumePairing(db, { userId, deviceId, code, transport = 'QR' }) {
  const spent = await db.query(
    `UPDATE device_registration_pairings SET used_at = NOW()
      WHERE "deviceId" = $1 AND "userId" = $2 AND code_hash = $3 AND transport = $4 AND used_at IS NULL AND expires_at > NOW() RETURNING id`,
    [deviceId, String(userId), hashCode(code), transport]);
  if (!spent.rowCount) throw fail(403, 'PAIRING_INVALID', 'This code is not valid any more. Show a new one on the registration screen.');
}

/** An NFC tag carries only the opaque code (no device id). The scanning account's own live NFC code tells which of its devices is being paired; anything else is the same refusal. */
async function resolvePairingDevice(db, { userId, code, transport = 'NFC' }) {
  await ensureRegistrationLocationSchema(db);
  const row = (await db.query(
    `SELECT "deviceId" FROM device_registration_pairings WHERE "userId" = $1 AND code_hash = $2 AND transport = $3 AND used_at IS NULL AND expires_at > NOW() LIMIT 1`,
    [String(userId), hashCode(code), transport])).rows[0];
  if (!row) throw fail(403, 'PAIRING_INVALID', 'This code is not valid any more. Show a new one on the registration screen.');
  return row.deviceId;
}

/** The earliest ROUTINE report for a device, shown only as "First Known Location" when there is no registration location. Never stored. */
async function firstKnownLocation(db, { userId, deviceId }) {
  const row = (await db.query(
    `SELECT lat::double precision AS lat, lng::double precision AS lng, accuracy, source, "recordedAt" FROM device_locations
      WHERE "deviceId" = $1 AND "userId" = $2 ORDER BY "recordedAt" ASC LIMIT 1`, [deviceId, userId])).rows[0];
  if (!row) return null;
  return { deviceId, label: 'First Known Location', lat: row.lat, lng: row.lng, accuracy: row.accuracy ?? null, recordedAt: new Date(row.recordedAt).toISOString(), source: row.source };
}

/** Every device of the owner with its registration marker, or (when it has none) its first known location. Same payload for all three maps. */
async function markersForUser(db, userId) {
  await ensureRegistrationLocationSchema(db);
  await locations.ensureLocationSchema(db);
  const devices = (await db.query('SELECT id, name FROM devices WHERE "userId" = $1 ORDER BY name ASC', [userId])).rows;
  const stored = new Map((await db.query('SELECT * FROM device_registration_locations WHERE "userId" = $1', [userId])).rows.map((row) => [row.deviceId, row]));
  const out = [];
  for (const device of devices) {
    const registration = present(stored.get(device.id));
    out.push({ deviceId: device.id, deviceName: device.name, registration, firstKnown: registration ? null : await firstKnownLocation(db, { userId, deviceId: device.id }) });
  }
  return out;
}

async function deleteRegistrationLocation(db, { userId, deviceId }) {
  await ensureRegistrationLocationSchema(db);
  try {
    const result = await db.query('DELETE FROM device_registration_locations WHERE "deviceId" = $1 AND "userId" = $2 RETURNING id', [deviceId, userId]);
    return result.rowCount > 0;
  } catch (error) {
    if (error.code === 'LH001') throw fail(423, 'LEGAL_HOLD', 'This registration location is under legal hold and cannot be deleted.');
    throw error;
  }
}

/** Placing or releasing a hold is an operations action; callers must have authorised and audited it. */
async function setLegalHold(db, { deviceId, hold, reason = null }) {
  await ensureRegistrationLocationSchema(db);
  const result = await db.query(
    `UPDATE device_registration_locations SET legal_hold = $2, legal_hold_reason = $3, legal_hold_at = CASE WHEN $2 THEN NOW() ELSE NULL END WHERE "deviceId" = $1 RETURNING id`,
    [deviceId, hold === true, hold === true ? reason : null]);
  return result.rowCount > 0;
}

/** Privacy erase for one account: removes every registration location that is not under legal hold; held ones stay and are counted. */
async function eraseForUser(db, userId) {
  const exists = (await db.query("SELECT to_regclass('device_registration_locations') AS t")).rows[0]?.t;
  if (!exists) return { erased: 0, held: 0 };
  const erased = await db.query('DELETE FROM device_registration_locations WHERE "userId" = $1 AND legal_hold = FALSE', [userId]);
  const held = await db.query('SELECT count(*)::int AS n FROM device_registration_locations WHERE "userId" = $1 AND legal_hold = TRUE', [userId]);
  return { erased: erased.rowCount, held: held.rows[0].n };
}

/** True when any of these devices has a held registration location (used before removing a device). */
async function hasHeldRegistration(db, deviceIds) {
  const exists = (await db.query("SELECT to_regclass('device_registration_locations') AS t")).rows[0]?.t;
  if (!exists) return false;
  const ids = Array.isArray(deviceIds) ? deviceIds : [deviceIds];
  return (await db.query('SELECT 1 FROM device_registration_locations WHERE "deviceId" = ANY($1::text[]) AND legal_hold LIMIT 1', [ids])).rowCount > 0;
}

module.exports = {
  CONSENT_VERSION, SOURCES, METHODS, MAX_CAPTURE_AGE_MS, RegistrationLocationError,
  ensureRegistrationLocationSchema, resetSchemaCacheForTests, recordRegistrationLocation, createPairing, consumePairing, resolvePairingDevice, markersForUser, firstKnownLocation,
  deleteRegistrationLocation, setLegalHold, hasHeldRegistration, eraseForUser, present,
};
