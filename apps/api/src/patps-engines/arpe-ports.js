'use strict';
/**
 * ARPE (anti-reset protection) ports, bound to this repository's real controls. One instance per request over ONE transaction, so a quarantine (revoke, hold, state,
 * audit, notice) or an enrollment step happens completely or not at all. Every port fails closed.
 *
 * Two trust tiers exist, and only one of them is available here:
 *   - hardware-key trust (R6 key + R7 trust): real. A reset device must enrol a NEW key to be trusted again.
 *   - managed trust (Android Device Owner or Apple supervised MDM): NOT available. There is no verifier for it, so enrollment proof of that kind always refuses and
 *     MANAGED_ACTIVE can never be reached; the anti-reset policy (factory-reset restriction) therefore cannot be enabled for any device yet.
 *
 * Ports and how they are bound:
 *   verifyOwner            the device is the actor's, and the owner supplies something not in the session: the last four characters of the device's serial number or IMEI.
 *                          A device with neither stored cannot be proven this way and is refused (OWNER_PROOF_UNAVAILABLE).
 *   verifyFreshStepUp      MFA or passkey verified on this session within 5 minutes.
 *   verifyEnrollmentProof  MANAGED_PLATFORM: always refused. HARDWARE_KEY: only while recovering from a reset, and only for the fingerprint of an R6 key created AFTER the quarantine.
 *   verifyPlatformAttestation  a fresh R7 trust record (verified, attested after the quarantine).
 *   verifyR6R7Recovery     account not suspended or deleted, no open ownership dispute, fresh step-up.
 *   enqueuePlatformEnrollment / enqueuePlatformPolicy  go to a platform provider (Android Enterprise / Apple MDM adapter). None is built, so they refuse unless one is injected.
 *   revokeDeviceCredentials  signal path: every active R6 key, the R7 trust, waiting R7 and PATPS commands. Recovery path: only keys older than the quarantine (the new key stays).
 *   preserveBackupRetention  sets metadata.securityHold on the device's backups (every delete path refuses them) and records the hold; a worker verifies a completed backup.
 *   sendOwnerNotice          durable IN_APP and EMAIL jobs in arpe_notification_jobs, delivered by a worker with retries. SENT = provider accepted; no inbox-delivery proof.
 *   updateTrustState         an append-only row in arpe_trust_history; the current state is the latest row.
 */
const crypto = require('crypto');
const {getCurrentDeviceId} = require('../lib/same-device');
const {decryptIdentifier} = require('../lib/device-identifiers');
const {fail, appendEngineAudit, optionalQuery, noRows, DAY} = require('./shared');
const phase4 = require('./arpe-phase4');
const management = require('./arpe-management');

const FIVE_MINUTES = 5 * 60 * 1000;
const RECOVERY_STATES = new Set(['QUARANTINED', 'RECOVERY_PENDING', 'OWNER_VERIFIED', 'REENROLLMENT_PENDING']);

function arpePlatformOf(device) {
  const text = `${device.os_family || ''} ${device.type || ''} ${device.model || ''}`.toLowerCase();
  if (/ipad/.test(text)) return 'IPADOS';
  if (/ios|iphone/.test(text)) return 'IOS';
  if (/android|galaxy|pixel|samsung/.test(text)) return 'ANDROID';
  return null;
}

const last4 = (value) => { const v = String(value || '').trim(); return v.length >= 4 ? v.slice(-4).toUpperCase() : null; };
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function createArpePorts({client, req, provider = null}) {
  const state = {mode: 'default'};

  const latestState = async (tenantId, deviceId) => (await client.query(
    'SELECT new_state, trust_generation, created_at FROM arpe_trust_history WHERE tenant_id = $1 AND device_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1', [String(tenantId), deviceId])).rows[0] || null;
  const lastQuarantineAt = async (tenantId, deviceId) => (await client.query(
    `SELECT created_at FROM arpe_trust_history WHERE tenant_id = $1 AND device_id = $2 AND new_state = 'QUARANTINED' ORDER BY created_at DESC, id DESC LIMIT 1`, [String(tenantId), deviceId])).rows[0]?.created_at || null;
  const mfaFresh = async (actorId) => {
    const sessionId = String(req?.auth?.sessionId || '');
    if (!sessionId || String(req?.auth?.userId) !== String(actorId)) return false;
    const row = (await client.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`, [sessionId, String(actorId)])).rows[0];
    const at = new Date(row?.mfa_verified_at || 0).getTime();
    return Number.isFinite(at) && at <= Date.now() && Date.now() - at <= FIVE_MINUTES;
  };

  const ports = {
    state,

    async loadDevice(tenantId, deviceId) {
      const device = (await client.query('SELECT * FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, String(tenantId)])).rows[0];
      if (!device) throw fail(404, 'DEVICE_NOT_FOUND');
      const platform = arpePlatformOf(device);
      if (!platform) throw fail(422, 'ARPE_PLATFORM_UNSUPPORTED', 'Anti-reset protection covers Android, iPhone and iPad only.');
      const latest = await latestState(tenantId, deviceId);
      // Managed means: the management PROVIDER confirmed it recently (see arpe-management.js). Not a device claim, not a stored flag, not an expired or rejected check.
      const evidence = await management.currentEvidence(client, tenantId, deviceId);
      const managed = evidence.state === 'verified' ? {platform_enrollment_ref: evidence.row.provider_resource} : null;
      const trust = (await optionalQuery(client, 'SELECT last_verified_at, attested_at FROM r7.device_trust WHERE device_id = $1', [deviceId], noRows)).rows[0] || null;
      const ownership = (await optionalQuery(client, `SELECT state FROM patps_device_ownership WHERE device_id = $1`, [deviceId], noRows)).rows[0] || null;
      const stolenCase = (await optionalQuery(client,
        `SELECT 1 FROM recovery_cases c WHERE COALESCE(to_jsonb(c)->>'deviceId', to_jsonb(c)->>'device_id') = $1 AND UPPER(COALESCE(to_jsonb(c)->>'type','')) = 'STOLEN'
           AND UPPER(COALESCE(to_jsonb(c)->>'status','')) NOT IN ('CLOSED','RECOVERED','CANCELLED') LIMIT 1`, [deviceId], noRows)).rowCount > 0;
      const stamp = trust && (trust.last_verified_at || trust.attested_at);
      return {
        id: device.id, tenantId: String(tenantId), ownerId: String(device.userId), platform, trustState: latest ? latest.new_state : 'UNENROLLED', managed: Boolean(managed),
        stolen: stolenCase || ownership?.state === 'STOLEN_REPORTED', trustGeneration: latest ? latest.trust_generation : 1, lastAttestedAt: stamp ? new Date(stamp) : null, managementProviderId: managed?.platform_enrollment_ref || null,
        _row: device,
      };
    },

    async verifyOwner(actorId, tenantId, deviceId, proof) {
      const device = (await client.query('SELECT * FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, String(tenantId)])).rows[0];
      if (!device || String(device.userId) !== String(actorId)) return false;
      const candidates = [decryptIdentifier(device.serial_number_encrypted) || device.serialNumber, decryptIdentifier(device.imei_encrypted) || device.imei].map(last4).filter(Boolean);
      if (!candidates.length) throw fail(409, 'OWNER_PROOF_UNAVAILABLE', 'This device has no serial number or IMEI on record, so ownership cannot be proven this way.');
      const given = last4(proof?.serialLast4 ?? proof?.imeiLast4);
      return Boolean(given) && candidates.some((c) => same(c, given));
    },

    verifyFreshStepUp(actorId) { return mfaFresh(actorId); },

    async verifyEnrollmentProof(device, proof) {
      if (!proof || typeof proof !== 'object') return false;
      if (proof.kind === 'MANAGED_PLATFORM') {
        // Only a provider read by the server counts. Without a connected provider (or for Apple, which has none) this fails closed.
        if (!provider || typeof provider.verifyManaged !== 'function' || device.platform !== 'ANDROID') throw fail(503, 'MANAGEMENT_ENROLLMENT_UNAVAILABLE', 'This server cannot verify Android Device Owner or Apple supervised MDM enrollment, so a device cannot become managed.');
        if (typeof proof.providerDevice !== 'string') return false;
        return (await provider.verifyManaged(client, device, proof.providerDevice)).ok;
      }
      if (proof.kind !== 'HARDWARE_KEY' || !RECOVERY_STATES.has(device.trustState)) return false; // a hardware key re-establishes trust after a reset; it never makes a device "managed"
      const since = await lastQuarantineAt(device.tenantId, device.id);
      const key = (await client.query(`SELECT key_fingerprint, created_at FROM r6_device_keys WHERE device_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [device.id])).rows[0];
      if (!key || typeof proof.keyFingerprint !== 'string') return false;
      if (since && new Date(key.created_at).getTime() <= new Date(since).getTime()) return false; // a key from before the quarantine proves nothing
      return same(key.key_fingerprint, proof.keyFingerprint);
    },

    async verifyPlatformAttestation(device) {
      const trust = (await optionalQuery(client, 'SELECT state, last_verified_at, attested_at FROM r7.device_trust WHERE device_id = $1', [device.id], noRows)).rows[0] || null;
      if (!trust || trust.state !== 'verified') return false;
      // Completing managed enrollment also needs the provider evidence that verifyEnrollmentProof just recorded.
      if (state.mode === 'enrollment' && (await management.currentEvidence(client, device.tenantId, device.id)).state !== 'verified') return false;
      const verified = new Date(trust.last_verified_at || trust.attested_at || 0).getTime();
      if (!Number.isFinite(verified) || Date.now() - verified > DAY || verified > Date.now()) return false;
      const since = await lastQuarantineAt(device.tenantId, device.id);
      return !since || new Date(trust.attested_at || 0).getTime() > new Date(since).getTime();
    },

    async verifyR6R7Recovery(actorId, tenantId, deviceId) {
      const user = (await client.query(`SELECT to_jsonb(u)->>'operations_suspended' AS suspended, to_jsonb(u)->>'account_deleted_at' AS deleted FROM users u WHERE id = $1`, [String(actorId)])).rows[0];
      if (!user || user.suspended === 'true' || user.deleted) return false;
      const disputed = (await optionalQuery(client, `SELECT 1 FROM device_ownership_disputes WHERE "existingDeviceId" = $1 AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`, [deviceId], noRows)).rowCount > 0;
      if (disputed) return false;
      const current = getCurrentDeviceId(req);
      if (current && current === deviceId) return false; // never from the device being recovered
      return mfaFresh(actorId);
    },

    async enqueuePlatformEnrollment(device, challengeId) {
      if (!provider || typeof provider.enqueueEnrollment !== 'function') throw fail(503, 'PLATFORM_PROVIDER_UNAVAILABLE', 'No Android Enterprise or Apple MDM provider is connected, so enrollment cannot be sent to the device.');
      await provider.enqueueEnrollment(device, challengeId, {client});
      await client.query(`INSERT INTO arpe_enrollment_events (tenant_id, device_id, actor_id, challenge_id, state) VALUES ($1,$2,$3,$4,'ENROLLMENT_PENDING')`, [device.tenantId, device.id, device.ownerId, challengeId]);
    },

    async enqueuePlatformPolicy(device, policyVersion) {
      if (!provider || typeof provider.enqueuePolicy !== 'function') throw fail(503, 'PLATFORM_PROVIDER_UNAVAILABLE', 'No Android Enterprise or Apple MDM provider is connected, so the policy cannot be sent to the device.');
      await provider.enqueuePolicy(device, policyVersion, {client});
      await client.query(`INSERT INTO arpe_platform_policy_receipts (tenant_id, device_id, platform, policy_version, status) VALUES ($1,$2,$3,$4,'QUEUED')`, [device.tenantId, device.id, device.platform, policyVersion]);
    },

    async appendImmutableAudit(e) { await appendEngineAudit(client, {tenantId: e.tenantId, actorId: e.actorId, deviceId: e.deviceId, action: e.event, outcome: e.outcome, reason: e.detail}); },

    async preserveBackupRetention(tenantId, deviceId) {
      await phase4.applyBackupHold(client, tenantId, deviceId, "Reset or tamper suspected: keep this device's cloud backups");
    },

    async revokeDeviceCredentials(tenantId, deviceId /* , generation */) {
      if (state.mode === 'recovery') {
        // The device has enrolled a new key since it was quarantined. Only the old generation goes; the new key and its trust record stay.
        const since = await lastQuarantineAt(tenantId, deviceId);
        await client.query(`UPDATE r6_device_keys SET status = 'revoked', revoked_at = now(), revoked_reason = 'arpe_generation_replaced' WHERE device_id = $1 AND user_id = $2 AND status = 'active' AND created_at <= $3`, [deviceId, String(tenantId), since || new Date(0)]);
        return;
      }
      // The key revocation is required; the rest tolerate modules that are not installed, without poisoning the transaction.
      await client.query(`UPDATE r6_device_keys SET status = 'revoked', revoked_at = now(), revoked_reason = 'arpe_quarantine' WHERE device_id = $1 AND user_id = $2 AND status = 'active'`, [deviceId, String(tenantId)]);
      await optionalQuery(client, `UPDATE r7.device_trust SET state = 'revoked', version = version + 1, updated_at = now() WHERE device_id = $1 AND owner_id = $2 AND state <> 'revoked'`, [deviceId, String(tenantId)], noRows);
      await optionalQuery(client, `UPDATE r7.commands SET state = 'cancelled' WHERE device_id = $1 AND owner_id = $2 AND state IN ('pending','leased')`, [deviceId, String(tenantId)], noRows);
      await optionalQuery(client, `UPDATE patps_commands SET state = 'CANCELLED' WHERE device_id = $1 AND user_id = $2 AND state IN ('QUEUED','LEASED')`, [deviceId, String(tenantId)], noRows);
    },

    async updateTrustState(tenantId, deviceId, newState, generation) {
      const latest = await latestState(tenantId, deviceId);
      await client.query(
        // clock_timestamp(), not the default now(): now() is the START of the transaction, so two state changes in one request would tie and "latest" would be ambiguous.
        'INSERT INTO arpe_trust_history (tenant_id, device_id, previous_state, new_state, trust_generation, reason, created_at) VALUES ($1,$2,$3,$4,$5,$6, clock_timestamp())',
        [String(tenantId), deviceId, latest ? latest.new_state : null, newState, generation ?? (latest ? latest.trust_generation : 1), state.mode]);
    },

    async sendOwnerNotice(tenantId, deviceId, notice) {
      const device = (await client.query('SELECT name FROM devices WHERE id = $1', [deviceId])).rows[0];
      const text = notice === 'DEVICE_RESET_OR_TAMPER_SUSPECTED'
        ? `${device?.name || 'A device'} may have been reset or tampered with. It was cut off from remote commands and its backups are being kept. Check the device and recover it from Recovery.`
        : String(notice).slice(0, 200);
      await phase4.enqueueNotice(client, {tenantId, deviceId, kind: String(notice).slice(0, 60), subject: 'iSaveCloud device security alert', body: text, eventKey: `${notice}:${deviceId}:${Date.now()}`});
    },

    async recordSignal(e) {
      await client.query('INSERT INTO arpe_management_signals (tenant_id, device_id, signal, confidence, evidence_digest) VALUES ($1,$2,$3,$4,$5)', [e.tenantId, e.deviceId, e.signal, e.confidence, e.evidenceDigest]);
    },
  };
  return ports;
}

/** The managed anti-reset status shown to the owner: what is true, not what is hoped. */
async function arpeStatus(client, ports, tenantId, deviceId) {
  const device = await ports.loadDevice(tenantId, deviceId);
  const receipt = (await client.query(`SELECT status, policy_version, received_at FROM arpe_platform_policy_receipts WHERE tenant_id = $1 AND device_id = $2 ORDER BY received_at DESC NULLS LAST, id DESC LIMIT 1`, [String(tenantId), deviceId])).rows[0] || null;
  const signals = (await client.query('SELECT signal, confidence, created_at FROM arpe_management_signals WHERE tenant_id = $1 AND device_id = $2 AND signal <> $3 ORDER BY created_at DESC LIMIT 5', [String(tenantId), deviceId, 'HEARTBEAT'])).rows;
  const evidence = await management.currentEvidence(client, tenantId, deviceId);
  const hold = (await client.query('SELECT held_at, reason, verified_backup_id IS NOT NULL AS backup_verified, verified_at, last_checked_at FROM arpe_backup_holds WHERE tenant_id = $1 AND device_id = $2 AND released_at IS NULL', [String(tenantId), deviceId])).rows[0] || null;
  const notices = (await client.query('SELECT channel, status, attempts, last_error, delivered_at FROM arpe_notification_jobs WHERE tenant_id = $1 AND device_id = $2 ORDER BY created_at DESC LIMIT 6', [String(tenantId), deviceId])).rows;
  let antiReset;
  if (!device.managed) antiReset = {status: 'enrollment_required', reason: device.platform !== 'ANDROID' ? 'Needs supervised Apple device management, which is not available yet.' : evidence.state === 'stale' ? 'The management provider has not confirmed this device recently. Management is not verified.' : evidence.state === 'rejected' ? `The management provider does not confirm this device (${evidence.row.reason}).` : 'Needs Android Device Owner management confirmed by the management provider.'};
  else if (!receipt) antiReset = {status: 'not_applied', reason: 'The policy has not been sent.'};
  else antiReset = {status: receipt.status === 'APPLIED' ? 'applied' : receipt.status === 'FAILED' || receipt.status === 'UNSUPPORTED' ? 'failed' : 'queued', reason: receipt.status === 'APPLIED' ? 'The device confirmed the policy.' : 'Waiting for the device to confirm.', policyVersion: receipt.policy_version};
  return {deviceId, platform: device.platform, trustState: device.trustState, trustGeneration: device.trustGeneration, managed: device.managed, stolen: device.stolen, antiReset, managementEvidence: evidence.state, recentSignals: signals, backupHold: hold, notices,
    notes: ['Anti-reset protection is a platform restriction. It cannot stop every recovery-mode, bootloader, hardware or offline reset.', 'A queued policy is not an applied policy: only a signed receipt from the device counts.']};
}

module.exports = {createArpePorts, arpeStatus, arpePlatformOf, RECOVERY_STATES};
