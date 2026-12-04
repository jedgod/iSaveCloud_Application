'use strict';
/**
 * PATPS (integrated): the parts of the theft-protection specification that the existing R6/R7 and recovery code do not already provide.
 *
 *   - ownership state machine: follows the real recovery case (reconcile); it never closes or opens a case itself, and never replaces R6/R7 authorization
 *   - capability evidence: what the device agent CLAIMS vs what the server can VERIFY (derived from the R7 trust record on read, never stored from the device)
 *   - evidence snapshot: a sealed (sha256) manifest of cloud-side evidence, written when the owner asks to preserve it
 *   - revoke device access: revokes the device's R6 key and R7 trust and cancels its waiting R7 commands, using the existing tables
 *
 * Commands still go through POST /devices/:id/commands (R7 queue, one authorization policy); the hash-chained audit is the existing R7 chain.
 */
const crypto = require('crypto');
const {appendAudit} = require('../r7/audit.cjs');

class PatpsError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

const STATES = ['PENDING_VERIFICATION', 'ACTIVE', 'MISSING_REPORTED', 'STOLEN_REPORTED', 'RECOVERY_PENDING', 'RECOVERED', 'TRANSFER_PENDING', 'REVOKED', 'DISPUTED'];
const TRANSITIONS = {
  PENDING_VERIFICATION: ['ACTIVE', 'DISPUTED', 'REVOKED'],
  ACTIVE: ['MISSING_REPORTED', 'STOLEN_REPORTED', 'REVOKED', 'DISPUTED'],
  MISSING_REPORTED: ['RECOVERY_PENDING', 'RECOVERED', 'STOLEN_REPORTED', 'ACTIVE', 'REVOKED'],
  STOLEN_REPORTED: ['RECOVERY_PENDING', 'RECOVERED', 'REVOKED', 'DISPUTED'],
  RECOVERY_PENDING: ['RECOVERED', 'STOLEN_REPORTED', 'MISSING_REPORTED', 'REVOKED', 'DISPUTED'],
  RECOVERED: ['ACTIVE', 'TRANSFER_PENDING', 'REVOKED', 'DISPUTED'],
  TRANSFER_PENDING: ['ACTIVE', 'REVOKED', 'DISPUTED'],
  REVOKED: [],
  DISPUTED: ['RECOVERY_PENDING', 'REVOKED'],
};
/** States in which the device is reported lost or stolen: ownership transfer and similar changes must wait. */
const REPORTED = new Set(['MISSING_REPORTED', 'STOLEN_REPORTED', 'RECOVERY_PENDING', 'DISPUTED']);

const canonical = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
};
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const DAY = 24 * 3600 * 1000;

async function inTransaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

async function loadOwned(db, deviceId, userId, lock = false) {
  const row = (await db.query(`SELECT * FROM devices WHERE id = $1 AND "userId" = $2 ${lock ? 'FOR UPDATE' : ''}`, [deviceId, String(userId)])).rows[0];
  if (!row) throw new PatpsError(404, 'NOT_FOUND', 'Device not found');
  return row;
}
async function tryQuery(promise, fallback) {
  try { return await promise; } catch (error) { if (['42P01', '3F000', '42703'].includes(error.code)) return fallback; throw error; }
}

/** One validated step of the state machine, with the R7 audit entry in the same transaction. */
async function transition(client, {userId, deviceId, toState, actor, metadata = {}}) {
  if (!STATES.includes(toState)) throw new PatpsError(400, 'INVALID_STATE', 'Unknown ownership state');
  const current = (await client.query('SELECT state FROM patps_device_ownership WHERE device_id = $1 AND user_id = $2 FOR UPDATE', [deviceId, String(userId)])).rows[0];
  if (!current) {
    if (!['ACTIVE', 'PENDING_VERIFICATION'].includes(toState)) throw new PatpsError(409, 'NOT_INITIALIZED', 'Ownership state is not initialized');
    await client.query(
      `INSERT INTO patps_device_ownership (device_id, user_id, state, last_transition_by, metadata, verified_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
      [deviceId, String(userId), toState, actor, JSON.stringify(metadata), toState === 'ACTIVE' ? new Date() : null]);
  } else {
    if (!(TRANSITIONS[current.state] || []).includes(toState)) throw new PatpsError(409, 'INVALID_TRANSITION', `Ownership cannot change from ${current.state} to ${toState}`);
    await client.query(
      `UPDATE patps_device_ownership SET state = $3, version = version + 1, last_transition_at = now(), last_transition_by = $4, metadata = metadata || $5::jsonb,
              verified_at = CASE WHEN $3 = 'ACTIVE' THEN now() ELSE verified_at END, updated_at = now() WHERE device_id = $1 AND user_id = $2`,
      [deviceId, String(userId), toState, actor, JSON.stringify(metadata)]);
  }
  await appendAudit(client, {ownerId: String(userId), type: 'PATPS_OWNERSHIP_STATE_CHANGED', objectId: deviceId, details: {from: current?.state || null, to: toState, ...metadata}});
}

/** The shortest chain of allowed steps from one state to another (a closed stolen case is RECOVERED first, then ACTIVE), or null when there is none. */
function stepsTo(from, to) {
  if (from === to) return [];
  const seen = new Set([from]); const queue = [[from, []]];
  while (queue.length) {
    const [state, path] = queue.shift();
    for (const next of TRANSITIONS[state] || []) {
      if (seen.has(next) || ['REVOKED', 'DISPUTED', 'PENDING_VERIFICATION', 'TRANSFER_PENDING'].includes(next) && next !== to) continue;
      if (next === to) return [...path, next];
      seen.add(next); queue.push([next, [...path, next]]);
    }
  }
  return null;
}

/** What the real recovery case says about this device right now: {want: state|null, caseId, type, status}. */
async function recoveryView(db, deviceId, userId) {
  const row = (await tryQuery(db.query(
    `SELECT to_jsonb(c) AS c FROM recovery_cases c WHERE COALESCE(to_jsonb(c)->>'user_id', to_jsonb(c)->>'userId') = $1 AND COALESCE(to_jsonb(c)->>'device_id', to_jsonb(c)->>'deviceId') = $2
      ORDER BY COALESCE(to_jsonb(c)->>'opened_at', to_jsonb(c)->>'openedAt', to_jsonb(c)->>'created_at') DESC NULLS LAST LIMIT 1`, [String(userId), deviceId]), {rows: []})).rows[0];
  if (!row) return {want: null, caseId: null, type: null, status: null};
  const c = row.c; const status = String(c.status || '').toUpperCase(); const type = String(c.type || '').toUpperCase();
  const open = !['CLOSED', 'RECOVERED', 'CANCELLED'].includes(status);
  const want = open ? (type === 'STOLEN' ? 'STOLEN_REPORTED' : 'MISSING_REPORTED') : status === 'RECOVERED' ? 'RECOVERED' : 'ACTIVE';
  return {want, caseId: String(c.id), type, status};
}

/**
 * Brings the ownership record in line with the recovery case. Reading is enough to trigger it, so no recovery route has to change. A state that cannot be
 * reached by an allowed path (for example a dispute) is left alone rather than forced.
 */
async function reconcile(pool, {userId, deviceId}) {
  return inTransaction(pool, async (client) => {
    await loadOwned(client, deviceId, userId, true);
    const view = await recoveryView(client, deviceId, userId);
    let row = (await client.query('SELECT * FROM patps_device_ownership WHERE device_id = $1 AND user_id = $2', [deviceId, String(userId)])).rows[0];
    if (!row) {
      await transition(client, {userId, deviceId, toState: 'ACTIVE', actor: 'SYSTEM', metadata: {reason: 'initialized'}});
      row = {state: 'ACTIVE'};
    }
    const want = view.want || 'ACTIVE';
    // A dispute, a revocation or a pending transfer is decided elsewhere; a reported case never goes back to "missing" from "stolen".
    const locked = ['DISPUTED', 'REVOKED', 'PENDING_VERIFICATION', 'TRANSFER_PENDING'].includes(row.state);
    const downgrade = want === 'MISSING_REPORTED' && ['STOLEN_REPORTED', 'RECOVERY_PENDING'].includes(row.state);
    if (row.state !== want && !locked && !downgrade) {
      for (const step of stepsTo(row.state, want) || []) await transition(client, {userId, deviceId, toState: step, actor: 'SYSTEM', metadata: {recoveryCaseId: view.caseId, caseStatus: view.status}});
    }
    return (await client.query('SELECT * FROM patps_device_ownership WHERE device_id = $1', [deviceId])).rows[0];
  });
}

// ---- capability evidence -------------------------------------------------------------------------------------------------------------------------
const PLATFORMS = ['ANDROID', 'IOS', 'WINDOWS', 'MACOS', 'LINUX', 'OTHER'];
const MODES = ['NONE', 'ANDROID_DEVICE_OWNER', 'ANDROID_PROFILE_OWNER', 'APPLE_MDM', 'WINDOWS_MDM', 'OTHER'];
const CLAIMS = ['remoteLock', 'remoteLocate', 'backup', 'resetProtection', 'tamperDetection', 'secureBoot', 'hardwareKey'];

/** The enrolled agent reports what it claims. Nothing here is trusted as proof; unknown fields are refused, not ignored. */
async function reportCapabilities(db, {deviceId, input}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PatpsError(400, 'BAD_REPORT', 'A report object is required');
  const platform = String(input.platform || '').toUpperCase();
  if (!PLATFORMS.includes(platform)) throw new PatpsError(400, 'BAD_REPORT', 'Unsupported platform');
  const mode = String(input.managementMode || 'NONE').toUpperCase();
  if (!MODES.includes(mode)) throw new PatpsError(400, 'BAD_REPORT', 'Unsupported management mode');
  const text = (value, max) => (value == null ? null : String(value).slice(0, max));
  const claims = {};
  const given = input.claims == null ? {} : input.claims;
  if (typeof given !== 'object' || Array.isArray(given)) throw new PatpsError(400, 'BAD_REPORT', 'claims must be an object');
  for (const [key, value] of Object.entries(given)) {
    if (!CLAIMS.includes(key)) throw new PatpsError(400, 'BAD_REPORT', `Unknown capability: ${key.slice(0, 40)}`);
    if (typeof value !== 'boolean') throw new PatpsError(400, 'BAD_REPORT', `${key} must be true or false`);
    claims[key] = value;
  }
  const owner = (await db.query('SELECT "userId" FROM devices WHERE id = $1', [deviceId])).rows[0];
  if (!owner) throw new PatpsError(404, 'NOT_FOUND', 'Device not found');
  await db.query(
    `INSERT INTO patps_device_capabilities (device_id, user_id, platform, agent_version, os_version, management_mode, claims, observed_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,now(),now())
     ON CONFLICT (device_id) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, agent_version = EXCLUDED.agent_version, os_version = EXCLUDED.os_version,
       management_mode = EXCLUDED.management_mode, claims = EXCLUDED.claims, observed_at = now(), updated_at = now()`,
    [deviceId, String(owner.userId), platform, text(input.agentVersion, 40), text(input.osVersion, 40), mode, JSON.stringify(claims)]);
  return {accepted: true};
}

/** reported vs verified vs unsupported, per capability. Only the R7 trust record can make something "verified". */
function capabilityView({row, trust}) {
  const trustVerified = Boolean(trust && trust.state === 'verified' && trust.last_verified_at && Date.now() - new Date(trust.last_verified_at).getTime() < DAY);
  const claims = row?.claims || {};
  const entry = (key, verified, note) => {
    const claimed = typeof claims[key] === 'boolean' ? claims[key] : null;
    const status = verified ? 'verified' : claimed === true ? 'reported' : claimed === false ? 'unsupported' : 'unknown';
    return {status, reported: claimed, verified: Boolean(verified), note: note || null};
  };
  const managed = row ? ['ANDROID_DEVICE_OWNER', 'APPLE_MDM', 'WINDOWS_MDM'].includes(row.management_mode) : false;
  return {
    reportedAt: row?.observed_at ? new Date(row.observed_at).toISOString() : null,
    platform: row?.platform || null, agentVersion: row?.agent_version || null, osVersion: row?.os_version || null, managementMode: row?.management_mode || 'NONE',
    attestation: trustVerified ? 'verified' : trust ? 'stale_or_unverified' : 'not_enrolled',
    capabilities: {
      hardwareKey: entry('hardwareKey', trustVerified, trustVerified ? 'Proved by the enrolled hardware key.' : 'The device has not proved its hardware key recently.'),
      remoteLock: entry('remoteLock', trustVerified, 'Commands are delivered only to a verified, enrolled device.'),
      remoteLocate: entry('remoteLocate', trustVerified, 'Commands are delivered only to a verified, enrolled device.'),
      backup: entry('backup', false, 'Reported by the device; the server cannot verify it independently.'),
      resetProtection: entry('resetProtection', false, managed ? 'Reported by a managed device. Management enrolment is not verified by this server.' : 'Needs Android Device Owner or Apple MDM management, which this server cannot verify.'),
      tamperDetection: entry('tamperDetection', false, 'Reported by the device only.'),
      secureBoot: entry('secureBoot', false, 'Reported by the device only.'),
    },
  };
}

// ---- state + capabilities for the owner screen ---------------------------------------------------------------------------------------------------
async function overview(pool, {userId, deviceId}) {
  await loadOwned(pool, deviceId, userId);
  const ownership = await reconcile(pool, {userId, deviceId});
  const [capRow, trust, snaps, view] = await Promise.all([
    pool.query('SELECT * FROM patps_device_capabilities WHERE device_id = $1', [deviceId]).then((r) => r.rows[0] || null),
    tryQuery(pool.query('SELECT state, risk_score, attested_at, last_verified_at FROM r7.device_trust WHERE device_id = $1', [deviceId]).then((r) => r.rows[0] || null), null),
    pool.query('SELECT id, recovery_case_id, manifest_sha256, created_at, manifest->\'counts\' AS counts FROM patps_evidence_snapshots WHERE device_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 10', [deviceId, String(userId)]).then((r) => r.rows),
    recoveryView(pool, deviceId, userId),
  ]);
  return {
    deviceId,
    ownership: {state: ownership.state, version: Number(ownership.version), verifiedAt: ownership.verified_at ? new Date(ownership.verified_at).toISOString() : null, lastTransitionAt: new Date(ownership.last_transition_at).toISOString()},
    recoveryCase: view.caseId ? {id: view.caseId, type: view.type, status: view.status} : null,
    reported: REPORTED.has(ownership.state),
    capabilities: capabilityView({row: capRow, trust}),
    evidenceSnapshots: snaps.map((s) => ({id: s.id, recoveryCaseId: s.recovery_case_id, sha256: s.manifest_sha256, createdAt: new Date(s.created_at).toISOString(), counts: s.counts})),
    notes: ['A report or a command is a request. The device acts on it only when it is powered on, connected and running the iSaveCloud agent.', 'Reset protection cannot be guaranteed on an offline or unmanaged device.'],
  };
}

// ---- evidence snapshot ---------------------------------------------------------------------------------------------------------------------------
async function createEvidenceSnapshot(pool, {userId, deviceId, sessionId}) {
  return inTransaction(pool, async (client) => {
    const device = await loadOwned(client, deviceId, userId, true);
    const view = await recoveryView(client, deviceId, userId);
    const rows = async (sql, params) => (await tryQuery(client.query(sql, params), {rows: []})).rows;
    const locations = await rows(`SELECT lat, lng, accuracy, source, "recordedAt" FROM device_locations WHERE "deviceId" = $1 AND "userId" = $2 ORDER BY "recordedAt" DESC LIMIT 50`, [deviceId, String(userId)]);
    const commands = await rows(`SELECT command, status, "issuedAt", "completedAt", "failedAt" FROM device_commands WHERE "deviceId" = $1 AND "userId" = $2 ORDER BY "issuedAt" DESC LIMIT 50`, [deviceId, String(userId)]);
    const audit = await rows(`SELECT action, severity, "createdAt" FROM device_audit_logs WHERE "deviceId" = $1 AND "userId" = $2 ORDER BY "createdAt" DESC LIMIT 50`, [deviceId, String(userId)]);
    const backups = await rows(`SELECT id, "createdAt" FROM device_backups WHERE "deviceId" = $1 ORDER BY "createdAt" DESC LIMIT 10`, [deviceId]);
    const trust = (await rows('SELECT state, risk_score, attested_at, last_verified_at FROM r7.device_trust WHERE device_id = $1', [deviceId]))[0] || null;
    const manifest = {
      version: 1,
      takenAt: new Date().toISOString(),
      device: {id: device.id, name: device.name, type: device.type, model: device.model || null, secureDeviceId: `ISC-${String(device.id).replace(/-/g, '').slice(-8).toUpperCase()}`},
      recoveryCase: view.caseId ? {id: view.caseId, type: view.type, status: view.status} : null,
      trust, locations, commands, securityEvents: audit, backups,
      counts: {locations: locations.length, commands: commands.length, securityEvents: audit.length, backups: backups.length},
      note: 'Cloud-side records only. Nothing was read from the device.',
    };
    const digest = sha256(canonical(JSON.parse(JSON.stringify(manifest))));
    const saved = (await client.query(
      `INSERT INTO patps_evidence_snapshots (device_id, user_id, recovery_case_id, manifest, manifest_sha256, created_by_session) VALUES ($1,$2,$3,$4::jsonb,$5,$6) RETURNING id, created_at`,
      [deviceId, String(userId), view.caseId, JSON.stringify(manifest), digest, sessionId || null])).rows[0];
    await appendAudit(client, {ownerId: String(userId), type: 'PATPS_EVIDENCE_PRESERVED', objectId: deviceId, details: {snapshotId: saved.id, sha256: digest, counts: manifest.counts}});
    return {id: saved.id, sha256: digest, createdAt: new Date(saved.created_at).toISOString(), counts: manifest.counts};
  });
}

// ---- revoke device access ------------------------------------------------------------------------------------------------------------------------
/**
 * Cuts the device off from the account's remote commands: its R6 key is revoked, its R7 trust becomes 'revoked', and commands still waiting for it are cancelled.
 * The device stays registered; it must be enrolled again (with a fresh key) before it can receive commands. The caller has already required recent MFA.
 */
async function revokeAgent(pool, {userId, deviceId, currentDeviceId, confirm}) {
  if (confirm !== true) throw new PatpsError(400, 'CONFIRMATION_REQUIRED', 'Confirm that you want to revoke this device\'s access.');
  if (currentDeviceId && currentDeviceId === deviceId) throw new PatpsError(403, 'SAME_DEVICE_RESTRICTED', 'Revoke access from a different device, not the one you are using.');
  return inTransaction(pool, async (client) => {
    await loadOwned(client, deviceId, userId, true);
    const keys = await tryQuery(client.query(`UPDATE r6_device_keys SET status = 'revoked', revoked_at = now(), revoked_reason = 'owner_revoked' WHERE device_id = $1 AND user_id = $2 AND status = 'active' RETURNING id`, [deviceId, String(userId)]), {rows: []});
    const trust = await tryQuery(client.query(`UPDATE r7.device_trust SET state = 'revoked', version = version + 1, updated_at = now() WHERE device_id = $1 AND owner_id = $2 AND state <> 'revoked' RETURNING device_id`, [deviceId, String(userId)]), {rows: []});
    const cancelled = await tryQuery(client.query(`UPDATE r7.commands SET state = 'cancelled' WHERE device_id = $1 AND owner_id = $2 AND state IN ('pending','leased') RETURNING id`, [deviceId, String(userId)]), {rows: []});
    await client.query(
      `INSERT INTO device_audit_logs (id, "userId", "deviceId", "commandId", action, severity, metadata) VALUES ($1,$2,$3,NULL,'DEVICE_ACCESS_REVOKED','WARNING',$4::jsonb)`,
      [crypto.randomUUID(), String(userId), deviceId, JSON.stringify({keysRevoked: keys.rowCount, trustRevoked: trust.rowCount, commandsCancelled: cancelled.rowCount})]);
    await appendAudit(client, {ownerId: String(userId), type: 'PATPS_DEVICE_ACCESS_REVOKED', objectId: deviceId, details: {keysRevoked: keys.rowCount, trustRevoked: trust.rowCount, commandsCancelled: cancelled.rowCount}});
    return {revoked: true, keysRevoked: keys.rowCount, trustRevoked: trust.rowCount, commandsCancelled: cancelled.rowCount, next: 'Enroll the device again before it can receive remote commands.'};
  });
}

/** True when the device is reported lost or stolen (other flows, such as ownership transfer, can check this without importing the state machine). */
async function isReported(db, deviceId) {
  const row = (await tryQuery(db.query('SELECT state FROM patps_device_ownership WHERE device_id = $1', [deviceId]), {rows: []})).rows[0];
  return Boolean(row && REPORTED.has(row.state));
}

module.exports = {PatpsError, STATES, TRANSITIONS, REPORTED, CLAIMS, canonical, transition, reconcile, reportCapabilities, capabilityView, overview, createEvidenceSnapshot, revokeAgent, isReported, recoveryView};
