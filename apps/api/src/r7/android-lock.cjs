'use strict';
/**
 * ANDROID_DEVICE_OWNER_LOCK: the remote lock carried out by iSaveCloud's own Android agent when it reports that it is the device's Device Owner
 * ("agent-reported Device Owner"). The Device Owner state is the agent's own signed observation of Android, not an attestation from Google or an
 * enterprise provider, and is named that way in code, messages and docs.
 *
 * It is a separate action from LOCK_DEVICE, which stays with Tenant MDM (Apple supervised devices, Android Enterprise / other MDM-managed devices).
 * The server, not the client, decides that this path applies, from records it holds:
 *   - the device's active R6 key belongs to an approved, still-active agent application (package + signing certificate registered by an operator);
 *   - that same key signed a recent management-state report saying Android returns DEVICE_OWNER and the admin is active (r7.agent_management_state):
 *     the agent-reported Device Owner state;
 *   - no other management provider is in charge of the device (an active Tenant MDM enrollment or a provider-verified Android Enterprise enrollment);
 *   - plus every rule every sensitive command already has (owner, not suspended, no dispute, fresh attestation, MFA step-up, not the same device, risk).
 *
 * The report is the agent's own observation, made trustworthy by who signed it: a hardware-attested key that only the approved app can use. Android key
 * attestation does not itself carry the Device Owner flag, so the execution evidence is checked again after the lock (command-results.cjs).
 */
const { httpError, transaction } = require('./util.cjs');

const ANDROID_LOCK = 'ANDROID_DEVICE_OWNER_LOCK';
const MANAGEMENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MODES = new Set(['DEVICE_OWNER', 'PROFILE_OWNER', 'DEVICE_ADMIN', 'NONE']);
const OBSERVED_SKEW_MS = 5 * 60 * 1000;

const tableExists = async (c, name) => (await c.query('SELECT to_regclass($1) AS t', [name])).rows[0].t !== null;

/** Returns null when the device may receive ANDROID_DEVICE_OWNER_LOCK, otherwise the refusal code. Runs inside the enqueue transaction. */
async function eligibility(c, { deviceId, ownerId, trust, now = Date.now() }) {
  if (!(await tableExists(c, 'r7.agent_management_state'))) return 'ANDROID_LOCK_NOT_INSTALLED';
  const key = (await c.query(
    `SELECT k.id::text AS id, k.platform, k.user_id, a.id AS application_id
       FROM r6_device_keys k LEFT JOIN r6_agent_applications a ON a.id = k.application_id AND a.status = 'active'
      WHERE k.device_id = $1 AND k.status = 'active'`, [deviceId])).rows[0];
  if (!key || key.platform !== 'android' || key.user_id !== ownerId || key.id !== String(trust.r6_key_id)) return 'DEVICE_OWNER_AGENT_REQUIRED';
  if (!key.application_id) return 'AGENT_APPLICATION_NOT_APPROVED';
  const device = (await c.query('SELECT "userId" FROM devices WHERE id = $1', [deviceId])).rows[0];
  if (!device || device.userId !== ownerId) return 'OWNER_REQUIRED';
  const state = (await c.query('SELECT * FROM r7.agent_management_state WHERE device_id = $1', [deviceId])).rows[0];
  if (!state || state.verified_key_id !== key.id) return 'DEVICE_OWNER_STATE_UNKNOWN';
  if (now - new Date(state.reported_at).getTime() > MANAGEMENT_MAX_AGE_MS) return 'DEVICE_OWNER_STATE_STALE';
  if (state.management_mode !== 'DEVICE_OWNER' || !state.admin_active) return 'DEVICE_OWNER_REQUIRED';
  if (await otherProvider(c, deviceId, ownerId)) return 'CONFLICTING_MANAGEMENT_PROVIDER';
  return null;
}

/** An active Tenant MDM enrollment or a provider-verified Android Enterprise enrollment means another provider manages the device. */
async function otherProvider(c, deviceId, ownerId) {
  if (await tableExists(c, 'mdm.device')) {
    const mdm = await c.query(`SELECT 1 FROM mdm.device WHERE legacy_device_id = $1 AND user_id = $2 AND status IN ('ACTIVE','LOST','NONCOMPLIANT') LIMIT 1`, [deviceId, ownerId]);
    if (mdm.rowCount) return true;
  }
  if (await tableExists(c, 'patps_management_enrollments')) {
    const amapi = await c.query(`SELECT 1 FROM patps_management_enrollments WHERE device_id = $1 AND status = 'VERIFIED' LIMIT 1`, [deviceId]);
    if (amapi.rowCount) return true;
  }
  return false;
}

function cleanManagementReport(input, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'BAD_REPORT', 'The report must be an object');
  const allowed = new Set(['managementMode', 'adminActive', 'deviceSecure', 'apiLevel', 'observedAt']);
  for (const key of Object.keys(input)) if (!allowed.has(key)) throw httpError(400, 'BAD_REPORT', `Unsupported field: ${key}`);
  if (!MODES.has(input.managementMode)) throw httpError(400, 'BAD_REPORT', 'Unsupported management mode');
  for (const key of ['adminActive', 'deviceSecure']) if (typeof input[key] !== 'boolean') throw httpError(400, 'BAD_REPORT', `${key} must be true or false`);
  if (!Number.isInteger(input.apiLevel) || input.apiLevel < 1 || input.apiLevel > 1000) throw httpError(400, 'BAD_REPORT', 'apiLevel must be an integer');
  const observed = Date.parse(input.observedAt);
  if (typeof input.observedAt !== 'string' || !Number.isFinite(observed) || Math.abs(now - observed) > OBSERVED_SKEW_MS) throw httpError(400, 'BAD_REPORT', 'observedAt must be a current timestamp');
  return { managementMode: input.managementMode, adminActive: input.adminActive, deviceSecure: input.deviceSecure, apiLevel: input.apiLevel, observedAt: new Date(observed).toISOString() };
}

/** Stores the latest signed report. The caller (R6 middleware) has verified the signature; the key id is the one that signed this request. */
async function recordManagementState({ pool, deviceId, verifiedKeyId, report, now = Date.now() }) {
  if (typeof verifiedKeyId !== 'string' || !verifiedKeyId) throw httpError(403, 'ATTESTATION_REQUIRED', 'Unverified device');
  const clean = cleanManagementReport(report, now);
  return transaction(pool, async (c) => {
    if (!(await tableExists(c, 'r7.agent_management_state'))) throw httpError(503, 'ANDROID_LOCK_NOT_INSTALLED', 'This server does not accept management reports yet');
    await c.query(
      `INSERT INTO r7.agent_management_state(device_id,management_mode,admin_active,device_secure,api_level,verified_key_id,observed_at,reported_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,now())
       ON CONFLICT (device_id) DO UPDATE SET management_mode=EXCLUDED.management_mode, admin_active=EXCLUDED.admin_active, device_secure=EXCLUDED.device_secure,
         api_level=EXCLUDED.api_level, verified_key_id=EXCLUDED.verified_key_id, observed_at=EXCLUDED.observed_at, reported_at=now()`,
      [deviceId, clean.managementMode, clean.adminActive, clean.deviceSecure, clean.apiLevel, verifiedKeyId, clean.observedAt]);
    return { recorded: true, androidLockEligible: clean.managementMode === 'DEVICE_OWNER' && clean.adminActive };
  });
}

/**
 * Which provider carries out a lock for this device, decided from the server's records only (never from a client-supplied platform or mode):
 *   'android_device_owner_agent'  iSaveCloud's own agent, as Device Owner (R7 ANDROID_DEVICE_OWNER_LOCK)
 *   'tenant_mdm'                  everything else (Apple supervised, Android Enterprise / other MDM-managed, or not yet eligible)
 * Read-only. enqueue() checks eligibility again inside its own transaction, so a change in between cannot slip through.
 */
async function selectLockProvider(pool, { deviceId, ownerId }) {
  const trust = (await pool.query("SELECT to_regclass('r7.device_trust') AS t")).rows[0].t
    ? (await pool.query('SELECT * FROM r7.device_trust WHERE device_id=$1', [deviceId])).rows[0] : null;
  if (!trust || trust.owner_id !== ownerId || trust.state !== 'verified') return { provider: 'tenant_mdm', reason: 'NO_VERIFIED_AGENT' };
  const refused = await eligibility(pool, { deviceId, ownerId, trust });
  return refused ? { provider: 'tenant_mdm', reason: refused } : { provider: 'android_device_owner_agent', reason: null };
}

module.exports = { ANDROID_LOCK, MANAGEMENT_MAX_AGE_MS, eligibility, recordManagementState, cleanManagementReport, selectLockProvider };
