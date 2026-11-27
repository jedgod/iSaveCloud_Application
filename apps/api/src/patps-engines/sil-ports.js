'use strict';
/**
 * Security Isolation Layer (SIL) ports, bound to this repository's real controls. SIL stays a separate module: it authorizes and protects operations, it does not
 * detect threats (REP) or encrypt data (DFE). R6/R7 remains authoritative for device commands; SIL asks it rather than replacing it. Every port fails closed.
 *
 *   loadActorFromTrustedSession  from the verified session row (never from the request body). Tenant = the owner's user id.
 *   verifyStepUp                 MFA/passkey verified on this session within 5 minutes (auth_sessions.mfa_verified_at).
 *   verifyR6R7Authorization      the R7 policy (key-backed attestation, fresh trust, risk, disputes, account state) for the matching action, and for the destructive
 *                                actions also an open MISSING/STOLEN recovery case with its evidence preserved (PATPS).
 *   verifyBackupReadiness        the PATPS backup check: completed, encrypted, checksummed, under 24 hours old.
 *   verifySameDeviceOrTrustedSession  the request must NOT come from the target device and the session must hold a fresh MFA.
 *   appendImmutableAudit         the SIL hash chain plus the R7 chain, in one transaction.
 *   reserveNonce                 sil_command_nonces, atomic (INSERT ... ON CONFLICT DO NOTHING).
 *   signWithKms                  AWS KMS (ECDSA P-256, RAW). With no SIL_KMS_KEY_ID it refuses, so no command can be signed or queued.
 *   verifyDeviceReceipt          ECDSA P-256 over the command binding with the device's active R6 hardware key.
 *   enqueueSignedCommand         sil_signed_commands (durable). No device consumer exists yet.
 */
const crypto = require('crypto');
const {evaluate} = require('../r7/policy.cjs');
const {verifyP256} = require('../r6/crypto.cjs');
const {getCurrentDeviceId} = require('../lib/same-device');
const {createRealAdapters} = require('../patps/real-adapters');
const engines = require('./load');
const {fail, loadTrustedDevice, appendEngineAudit, inTransaction, optional} = require('./shared');

const FIVE_MINUTES = 5 * 60 * 1000;
const ACTION_MAP = {DEVICE_LOCK: 'LOCK_DEVICE', LOST_MODE: 'ENABLE_LOST_MODE', BACKUP: 'REQUEST_BACKUP', REMOTE_WIPE: 'LOCK_DEVICE', PREVENT_WIPE: 'LOCK_DEVICE', RECOVERY_RESTORE: 'REQUEST_BACKUP', DEVICE_REVOKE: 'LOCK_DEVICE'};
const DESTRUCTIVE = new Set(['REMOTE_WIPE', 'PREVENT_WIPE']);

/** KMS signer. `client` is injectable for tests; the AWS SDK is loaded lazily and a missing package fails closed. */
function createSilSigner(env = process.env, client = null) {
  return async (kid, canonicalPayload) => {
    if (!env.SIL_KMS_KEY_ID) throw fail(503, 'KMS_NOT_CONFIGURED', 'No signing key is configured, so no command can be signed.');
    let sdk = null; let kms = client;
    if (!kms) {
      try { sdk = require('@aws-sdk/client-kms'); } catch { throw fail(503, 'KMS_NOT_CONFIGURED', 'SIL_KMS_KEY_ID is set but @aws-sdk/client-kms is not installed'); }
      kms = new sdk.KMSClient({region: env.SIL_KMS_REGION || env.AWS_REGION});
    }
    const input = {KeyId: env.SIL_KMS_KEY_ID, Message: Buffer.from(canonicalPayload, 'utf8'), MessageType: 'RAW', SigningAlgorithm: 'ECDSA_SHA_256'};
    const out = await kms.send(sdk ? new sdk.SignCommand(input) : {name: 'SignCommand', input});
    return Buffer.from(out.Signature).toString('base64');
  };
}

const mfaFresh = async (pool, req, userId) => {
  const sessionId = String(req?.auth?.sessionId || '');
  if (!sessionId) return null;
  const row = (await pool.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`, [sessionId, String(userId)])).rows[0];
  const at = new Date(row?.mfa_verified_at || 0).getTime();
  return Number.isFinite(at) && at <= Date.now() && Date.now() - at <= FIVE_MINUTES ? new Date(at) : null;
};

function createSilPorts({pool, req, signer = createSilSigner(), env = process.env}) {
  const real = createRealAdapters({pool});
  return {
    async loadActorFromTrustedSession(sessionId) {
      // account state is read tolerantly (these columns are added by other modules and may not exist yet); a missing column means "not restricted", never a failure to look
      const row = (await pool.query(`SELECT s."userId", s.mfa_verified_at, to_jsonb(u)->>'operations_suspended' AS suspended, to_jsonb(u)->>'account_deleted_at' AS deleted
                                      FROM auth_sessions s JOIN users u ON u.id = s."userId" WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > NOW()`, [String(sessionId)])).rows[0];
      if (!row || row.deleted || row.suspended === 'true') throw fail(401, 'SESSION_NOT_TRUSTED');
      const step = await mfaFresh(pool, req, row.userId);
      return {id: String(row.userId), kind: 'OWNER', tenantId: String(row.userId), sessionId: String(sessionId), authenticatedAt: new Date(), stepUpAt: step || undefined, authnMethod: step ? 'TOTP' : undefined};
    },

    async loadDevice(deviceId, tenantId) {
      const device = await loadTrustedDevice(pool, tenantId, deviceId);
      if (!device) throw fail(404, 'DEVICE_NOT_FOUND');
      return device;
    },

    async verifyStepUp(actor) { return Boolean(await mfaFresh(pool, req, actor.id)); },

    async verifyR6R7Authorization({actorId, tenantId, deviceId, action}) {
      const mapped = ACTION_MAP[action];
      if (!mapped) return false;
      const trust = (await optional(pool.query('SELECT * FROM r7.device_trust WHERE device_id = $1', [deviceId]), {rows: []})).rows[0];
      const disputed = (await optional(pool.query(`SELECT 1 FROM device_ownership_disputes WHERE "existingDeviceId" = $1 AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`, [deviceId]), {rowCount: 0})).rowCount > 0;
      const user = (await pool.query(`SELECT to_jsonb(u)->>'operations_suspended' AS suspended, to_jsonb(u)->>'account_deleted_at' AS deleted FROM users u WHERE id = $1`, [String(actorId)])).rows[0];
      const step = await mfaFresh(pool, req, actorId);
      const decision = evaluate({
        actor: {id: String(actorId), suspended: user?.suspended === 'true', deleted: Boolean(user?.deleted), currentDeviceId: getCurrentDeviceId(req)},
        device: trust, action: mapped, stepUp: step ? {verifiedAt: step, method: 'mfa'} : undefined, disputed,
      });
      if (!decision.allow) return false;
      if (!DESTRUCTIVE.has(action)) return true;
      const open = (await optional(pool.query(
        `SELECT to_jsonb(c)->>'id' AS id FROM recovery_cases c WHERE COALESCE(to_jsonb(c)->>'userId', to_jsonb(c)->>'user_id') = $1 AND COALESCE(to_jsonb(c)->>'deviceId', to_jsonb(c)->>'device_id') = $2
          AND UPPER(COALESCE(to_jsonb(c)->>'status','')) NOT IN ('CLOSED','RECOVERED','CANCELLED') ORDER BY COALESCE(to_jsonb(c)->>'openedAt', to_jsonb(c)->>'opened_at') DESC NULLS LAST LIMIT 1`, [String(tenantId), deviceId]), {rows: []})).rows[0];
      if (!open) return false;
      try { await real.verifyRecoveryReview(pool, tenantId, deviceId, open.id); return true; } catch { return false; }
    },

    async verifyBackupReadiness(deviceId, tenantId) { return (await real.verifyBackupReadiness(pool, tenantId, deviceId)).ready === true; },

    async verifySameDeviceOrTrustedSession(actor, device) {
      const current = getCurrentDeviceId(req);
      if (current && current === device.id) return false; // never from the device it affects
      return Boolean(await mfaFresh(pool, req, actor.id));
    },

    async appendImmutableAudit(event) { await inTransaction(pool, (client) => appendEngineAudit(client, event)); },

    async reserveNonce({tenantId, deviceId, nonce, expiresAt}) {
      const res = await pool.query('INSERT INTO sil_command_nonces (tenant_id, device_id, nonce_hash, expires_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [String(tenantId), deviceId, crypto.createHash('sha256').update(String(nonce)).digest('hex'), expiresAt]);
      return res.rowCount === 1;
    },

    // R6/R7 stays authoritative for EVERY action, not only the destructive ones the SIL policy checks: nothing is signed unless R7 would also allow it.
    async signWithKms(kid, canonicalPayload) {
      let command;
      try { command = JSON.parse(canonicalPayload); } catch { throw fail(400, 'MALFORMED_COMMAND'); }
      const allowed = await this.verifyR6R7Authorization({actorId: command.ownerId, tenantId: command.tenantId, deviceId: command.deviceId, action: command.action, requestId: command.commandId});
      if (!allowed) throw fail(403, 'R6_R7_AUTHORIZATION_REQUIRED', 'R6/R7 does not allow this action for this device, so it will not be signed.');
      return signer(kid, canonicalPayload);
    },

    async verifyDeviceReceipt(device, receipt) {
      if (!receipt || typeof receipt !== 'object') return false;
      const {commandId, payloadHash, outcome, executedAt, signature} = receipt;
      if (![commandId, payloadHash, outcome, executedAt, signature].every((v) => typeof v === 'string' && v)) return false;
      const when = new Date(executedAt).getTime();
      if (!Number.isFinite(when) || Math.abs(Date.now() - when) > 10 * 60 * 1000) return false;
      const cmd = (await pool.query('SELECT payload FROM sil_signed_commands WHERE command_id::text = $1 AND device_id = $2 AND tenant_id = $3', [commandId, device.id, device.tenantId]).catch(() => ({rows: []}))).rows[0];
      if (!cmd || crypto.createHash('sha256').update(engines.sil().canonical.canonicalCommand(cmd.payload), 'utf8').digest('hex') !== payloadHash) return false;
      const key = (await pool.query(`SELECT public_key_pem FROM r6_device_keys WHERE device_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [device.id])).rows[0];
      if (!key) return false;
      return verifyP256(key.public_key_pem, JSON.stringify({commandId, deviceId: device.id, payloadHash, outcome, executedAt}), signature);
    },

    async enqueueSignedCommand(command) {
      await pool.query(
        `INSERT INTO sil_signed_commands (command_id, tenant_id, device_id, action, payload, protected_header, signature, expires_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)`,
        [command.payload.commandId, command.payload.tenantId, command.payload.deviceId, command.payload.action, JSON.stringify(command.payload), JSON.stringify(command.protectedHeader), command.signature, new Date(command.payload.expiresAt)]);
    },

    // Remote wipe stays off unless the owner of this deployment has explicitly turned it on AND passed certification; even then the policy needs a managed device.
    isRemoteWipeEnabled() { return env.PATPS_REMOTE_WIPE_ENABLED === 'true'; },
  };
}

module.exports = {createSilPorts, createSilSigner, ACTION_MAP};
