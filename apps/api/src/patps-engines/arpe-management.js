'use strict';
/**
 * ARPE managed-device evidence and the platform command queue.
 *
 * A device is "managed" only when the PROVIDER (Android Management API), asked by the server, says so: managementMode DEVICE_OWNER, state ACTIVE, the enrollment the server created
 * (enrollmentTokenData = the binding id), the server's own enterprise, a compliant policy state, and a recent status report. The device's own claims (isDeviceOwnerApp, a signed
 * request, an R6 key) prove other things and are never accepted as management proof. Evidence expires (30 minutes) and is re-read from the provider before ARPE enforcement is
 * granted or renewed. Anything unconfigured, unreachable, stale or inconsistent means NOT managed.
 */
const crypto = require('crypto');
const getPool = () => require('../db').pool; // lazy: importing this module must not create a database pool
const {fail} = require('./shared');
const {DEVICE} = require('./arpe-google-amapi');

const EVIDENCE_TTL_MS = 30 * 60 * 1000;
const MAX_STATUS_AGE_MS = 24 * 60 * 60 * 1000;
const BINDING_TTL_MS = 30 * 60 * 1000;
const COMMAND_TTL_MS = 24 * 60 * 60 * 1000;
const LEASE_MS = 60 * 1000;
const sha256 = (v) => crypto.createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');

// Fixture evidence is accepted only in the test environment, and only after a test asks for it. There is no production switch.
let evidencePolicy = {allowFixture: false};
function setEvidencePolicy(policy) {
  if (process.env.NODE_ENV !== 'test') throw new Error('Fixture evidence can only be enabled in the test environment.');
  evidencePolicy = {allowFixture: Boolean(policy?.allowFixture)};
}
const acceptedSources = () => (evidencePolicy.allowFixture ? ['PROVIDER_API', 'FIXTURE'] : ['PROVIDER_API']);

/** Pure: does this AMAPI device resource prove an active, fully managed device that belongs to this binding? Returns {ok, reason}. */
function evaluateAndroidDevice(resource, {enterprise, providerResource, bindingId, now = Date.now()}) {
  if (!resource || typeof resource !== 'object') return {ok: false, reason: 'PROVIDER_EMPTY_RESPONSE'};
  if (resource.name !== providerResource || !DEVICE.test(String(resource.name)) || !String(resource.name).startsWith(`${enterprise}/devices/`)) return {ok: false, reason: 'PROVIDER_RESOURCE_MISMATCH'};
  if (resource.managementMode !== 'DEVICE_OWNER') return {ok: false, reason: `MANAGEMENT_MODE_${String(resource.managementMode || 'UNKNOWN')}`};
  if (resource.state !== 'ACTIVE') return {ok: false, reason: `DEVICE_STATE_${String(resource.state || 'UNKNOWN')}`};
  if (String(resource.enrollmentTokenData || '') !== String(bindingId)) return {ok: false, reason: 'ENROLLMENT_BINDING_MISMATCH'};
  if (resource.policyCompliant !== true) return {ok: false, reason: 'POLICY_NOT_COMPLIANT'};
  const reported = Date.parse(resource.lastStatusReportTime || '');
  if (!Number.isFinite(reported) || now - reported > MAX_STATUS_AGE_MS || reported > now + 60000) return {ok: false, reason: 'PROVIDER_STATUS_STALE'};
  return {ok: true, reason: 'DEVICE_OWNER_ACTIVE_COMPLIANT'};
}

async function recordAttestation(db, row) {
  await db.query(
    `INSERT INTO arpe_management_attestations (tenant_id, device_id, binding_id, platform, source, evidence_source, provider_resource, management_mode, device_state, policy_compliant, verdict, reason, evidence_digest, observed_at, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, clock_timestamp(), clock_timestamp() + ($14 || ' milliseconds')::interval)`,
    [row.tenantId, row.deviceId, row.bindingId || null, row.platform, row.source, row.evidenceSource, row.providerResource, row.managementMode || null, row.deviceState || null,
      typeof row.policyCompliant === 'boolean' ? row.policyCompliant : null, row.verdict, row.reason, row.digest, String(EVIDENCE_TTL_MS)]);
}

/** The latest accepted, unexpired evidence for the device, or null. A newer REJECTED check cancels older VERIFIED evidence. */
async function currentEvidence(client, tenantId, deviceId) {
  const row = (await client.query(
    `SELECT verdict, reason, evidence_source, provider_resource, observed_at, expires_at, (expires_at > clock_timestamp()) AS fresh FROM arpe_management_attestations
      WHERE tenant_id = $1 AND device_id = $2 ORDER BY observed_at DESC, id DESC LIMIT 1`, [String(tenantId), deviceId])).rows[0] || null;
  if (!row) return {state: 'none', row: null};
  if (!acceptedSources().includes(row.evidence_source)) return {state: row.evidence_source === 'FIXTURE' ? 'fixture_not_accepted' : 'none', row};
  if (row.verdict !== 'VERIFIED') return {state: 'rejected', row};
  if (!row.fresh) return {state: 'stale', row};
  return {state: 'verified', row};
}

/**
 * The managed-wipe layer (patps_management_enrollments), Protection Health and the engines all read ONE record: a VERIFIED enrollment row. This keeps that record equal to the
 * provider evidence: fresh accepted evidence -> a VERIFIED row (marked as coming from provider evidence); stale, rejected or missing evidence -> that row is REVOKED.
 * Only rows carrying the marker are ever touched, so nothing else can create or cancel one through here. It never writes a row from a device claim.
 */
const ENROLLMENT_SOURCE = 'ARPE_PROVIDER_EVIDENCE';
async function reconcileEnrollment(db, tenantId, deviceId) {
  const have = (await db.query(`SELECT to_regclass('arpe_management_attestations') IS NOT NULL AS a, to_regclass('patps_management_enrollments') IS NOT NULL AS b`)).rows[0];
  if (!have.a || !have.b) return {state: 'unavailable'};
  const evidence = await currentEvidence(db, tenantId, deviceId);
  const marked = (await db.query(
    `SELECT enrollment_id, status, platform_enrollment_ref FROM patps_management_enrollments WHERE device_id = $1 AND attestation->>'source' = $2 ORDER BY created_at DESC LIMIT 1`, [deviceId, ENROLLMENT_SOURCE])).rows[0];
  if (evidence.state === 'verified') {
    if (marked && marked.status === 'VERIFIED' && marked.platform_enrollment_ref === evidence.row.provider_resource) return {state: 'verified'}; // already in step: no write, no lock
    await db.query(`UPDATE patps_management_enrollments SET status = 'REVOKED', revoked_at = now(), updated_at = now() WHERE device_id = $1 AND status = 'VERIFIED' AND attestation->>'source' = $2`, [deviceId, ENROLLMENT_SOURCE]);
    await db.query(
      `INSERT INTO patps_management_enrollments (enrollment_id, user_id, device_id, management_mode, status, platform_enrollment_ref, attestation, enrolled_at, verified_at)
       VALUES (gen_random_uuid(), $1, $2, 'ANDROID_DEVICE_OWNER', 'VERIFIED', $3, $4::jsonb, now(), $5)`,
      [String(tenantId), deviceId, evidence.row.provider_resource, JSON.stringify({source: ENROLLMENT_SOURCE, evidenceSource: evidence.row.evidence_source, observedAt: evidence.row.observed_at}), evidence.row.observed_at]);
    return {state: 'verified'};
  }
  await db.query(`UPDATE patps_management_enrollments SET status = 'REVOKED', revoked_at = now(), updated_at = now() WHERE device_id = $1 AND status = 'VERIFIED' AND attestation->>'source' = $2`, [deviceId, ENROLLMENT_SOURCE]);
  return {state: evidence.state};
}

async function openBinding(client, tenantId, deviceId) {
  return (await client.query(`SELECT * FROM arpe_provider_bindings WHERE tenant_id = $1 AND device_id = $2 AND state IN ('AWAITING_DEVICE','BOUND') ORDER BY created_at DESC LIMIT 1`, [String(tenantId), deviceId])).rows[0] || null;
}

/**
 * Asks the provider about the device the owner named, records what it said (accepted or not), and binds it on success. Throws only for unusable input; a rejected check is
 * recorded and returned as {ok:false}.
 */
async function verifyWithProvider(client, provider, device, providerResource, opts = {}) {
  if (!provider || typeof provider.fetchDevice !== 'function') throw fail(503, 'MANAGEMENT_ENROLLMENT_UNAVAILABLE', 'No management provider is connected, so a device cannot become managed.');
  if (!provider.ownsResource(providerResource)) throw fail(400, 'INVALID_PROVIDER_DEVICE', 'That provider device is not in the configured enterprise.');
  const binding = await openBinding(client, device.tenantId, device.id);
  if (!binding) throw fail(409, 'ENROLLMENT_NOT_STARTED', 'Start enrollment first so the server can bind the device.');
  if (new Date(binding.expires_at).getTime() < Date.now() && !binding.provider_resource) throw fail(409, 'ENROLLMENT_EXPIRED', 'The enrollment window expired. Start enrollment again.');
  let resource; let verdict;
  try {
    resource = await provider.fetchDevice(providerResource);
    verdict = evaluateAndroidDevice(resource, {enterprise: provider.enterprise, providerResource, bindingId: binding.id});
  } catch (error) {
    // The provider could not be read: that is not evidence either way. Nothing is recorded as VERIFIED, and the caller fails closed.
    throw fail(error.status === 400 ? 400 : 503, 'PROVIDER_UNREACHABLE', 'The management provider could not be read, so management is not verified.');
  }
  const owner = (await client.query(`SELECT device_id FROM arpe_provider_bindings WHERE source = $1 AND provider_resource = $2 AND state IN ('AWAITING_DEVICE','BOUND') AND id <> $3`, [provider.source, providerResource, binding.id])).rows[0];
  if (owner) verdict = {ok: false, reason: 'PROVIDER_DEVICE_ALREADY_BOUND'};
  // A rejected check is written on its own connection: the caller is about to fail and roll its transaction back, and the refusal must stay on record.
  await recordAttestation(verdict.ok ? client : getPool(), {
    tenantId: device.tenantId, deviceId: device.id, bindingId: binding.id, platform: device.platform, source: provider.source, evidenceSource: provider.evidenceSource, providerResource,
    managementMode: resource?.managementMode, deviceState: resource?.state, policyCompliant: resource?.policyCompliant, verdict: verdict.ok ? 'VERIFIED' : 'REJECTED', reason: verdict.reason, digest: sha256(resource || {}),
  });
  if (verdict.ok && !binding.provider_resource) await client.query(`UPDATE arpe_provider_bindings SET provider_resource = $2, state = 'BOUND', bound_at = now() WHERE id = $1`, [binding.id, providerResource]);
  // Keep the enrollment record the wipe layer reads in step with what the provider just said (callers that hold row locks pass reconcile:false).
  if (opts.reconcile !== false) await reconcileEnrollment(verdict.ok ? client : getPool(), device.tenantId, device.id);
  if (verdict.ok && binding.provider_resource && binding.provider_resource !== providerResource) return {ok: false, reason: 'BINDING_RESOURCE_CHANGED'};
  return {ok: verdict.ok, reason: verdict.reason, bindingId: binding.id};
}

/** Re-reads the provider for an already bound device (used before ARPE enforcement is granted or renewed). */
async function revalidate(client, provider, device, opts = {}) {
  const binding = await openBinding(client, device.tenantId, device.id);
  if (!binding?.provider_resource) return {ok: false, reason: 'NOT_BOUND'};
  return verifyWithProvider(client, provider, device, binding.provider_resource, opts);
}

async function queueCommand(client, {tenantId, deviceId, kind, challengeId = null, policyVersion = null}) {
  const hash = sha256({kind, deviceId, challengeId, policyVersion});
  await client.query(`UPDATE arpe_platform_commands SET state = 'EXPIRED' WHERE tenant_id = $1 AND device_id = $2 AND kind = $3 AND state IN ('QUEUED','LEASED') AND expires_at <= now()`, [String(tenantId), deviceId, kind]);
  await client.query(
    `INSERT INTO arpe_platform_commands (tenant_id, device_id, kind, challenge_id, policy_version, payload_hash, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' milliseconds')::interval)
     ON CONFLICT (tenant_id, device_id, kind) WHERE state IN ('QUEUED','LEASED') DO NOTHING`, [String(tenantId), deviceId, kind, challengeId, policyVersion, hash, String(COMMAND_TTL_MS)]);
}

/**
 * The provider the ports talk to. `google` is null when AMAPI is not configured, and then everything fails closed (the caller maps null to PLATFORM_PROVIDER_UNAVAILABLE).
 * Android only: Apple stays unavailable until the Apple MDM prerequisites and a supervised flow exist.
 */
function createManagementProvider(google) {
  if (!google) return null;
  const provider = {
    source: google.source, enterprise: google.enterprise, evidenceSource: google.evidenceSource, ownsResource: google.ownsResource, fetchDevice: google.fetchDevice, createEnrollmentToken: google.createEnrollmentToken,
    async enqueueEnrollment(device, challengeId, {client}) {
      if (device.platform !== 'ANDROID') throw fail(503, 'PLATFORM_PROVIDER_UNAVAILABLE', 'Apple supervised enrollment is not available yet. Enrollment required.');
      await client.query(`UPDATE arpe_provider_bindings SET state = 'EXPIRED' WHERE tenant_id = $1 AND device_id = $2 AND state = 'AWAITING_DEVICE' AND expires_at <= now()`, [device.tenantId, device.id]);
      await client.query(
        `INSERT INTO arpe_provider_bindings (tenant_id, device_id, platform, source, enterprise_ref, challenge_id, expires_at) VALUES ($1,$2,$3,'AMAPI',$4,$5, now() + ($6 || ' milliseconds')::interval)
         ON CONFLICT (tenant_id, device_id) WHERE state IN ('AWAITING_DEVICE','BOUND') DO UPDATE SET challenge_id = EXCLUDED.challenge_id, expires_at = EXCLUDED.expires_at WHERE arpe_provider_bindings.state = 'AWAITING_DEVICE'`,
        [device.tenantId, device.id, device.platform, google.enterprise, challengeId, String(BINDING_TTL_MS)]);
      await queueCommand(client, {tenantId: device.tenantId, deviceId: device.id, kind: 'ENROLL', challengeId});
    },
    async enqueuePolicy(device, policyVersion, {client}) {
      // ARPE enforcement is granted only on evidence read from the provider just now.
      const check = await revalidate(client, provider, device);
      if (!check.ok) throw fail(409, 'MANAGEMENT_EVIDENCE_STALE', `The management provider no longer confirms this device is managed (${check.reason}).`);
      await queueCommand(client, {tenantId: device.tenantId, deviceId: device.id, kind: 'APPLY_POLICY', policyVersion});
    },
    verifyManaged: (client, device, providerResource) => verifyWithProvider(client, provider, device, providerResource),
  };
  return provider;
}

/** The device pulls its own commands. Bound to the verified device id; leased for 60 s; a leased command is re-offered only after the lease expires. */
async function pullCommands(client, deviceId) {
  const owner = (await client.query('SELECT "userId" FROM devices WHERE id = $1', [deviceId])).rows[0];
  if (!owner) throw fail(404, 'DEVICE_NOT_FOUND');
  const rows = (await client.query(
    `SELECT id, kind, challenge_id, policy_version FROM arpe_platform_commands WHERE device_id = $1 AND tenant_id = $2 AND expires_at > now() AND (state = 'QUEUED' OR (state = 'LEASED' AND lease_until < now()))
      ORDER BY created_at LIMIT 5 FOR UPDATE SKIP LOCKED`, [deviceId, String(owner.userId)])).rows;
  for (const r of rows) await client.query(`UPDATE arpe_platform_commands SET state = 'LEASED', lease_until = now() + ($2 || ' milliseconds')::interval, attempts = attempts + 1 WHERE id = $1`, [r.id, String(LEASE_MS)]);
  return rows.map((r) => ({id: r.id, kind: r.kind, challengeId: r.challenge_id, policyVersion: r.policy_version}));
}

module.exports = {reconcileEnrollment, ENROLLMENT_SOURCE, evaluateAndroidDevice, recordAttestation, currentEvidence, verifyWithProvider, revalidate, queueCommand, createManagementProvider, pullCommands, setEvidencePolicy, acceptedSources, openBinding, EVIDENCE_TTL_MS};
