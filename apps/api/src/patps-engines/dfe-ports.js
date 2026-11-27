'use strict';
/**
 * DFE (Device and File Encryption) ports and key wrapping.
 *
 * Key wrapping (the package leaves the KMS as an interface):
 *   - DFE_KMS_KEY_ID set  -> AWS KMS (Encrypt/Decrypt of the data key, with the tenant and object as the encryption context). @aws-sdk/client-kms is loaded lazily and
 *                            a missing package fails closed. Nothing here has run against real AWS; tests use a fake client.
 *   - DFE_MASTER_KEY_B64  -> a local master key (32 random bytes, base64). DEVELOPMENT AND TEST ONLY: the key lives in the application's environment, which the package's
 *                            own rules forbid for production, so it is refused when NODE_ENV=production. DFE_MASTER_KEY_PREVIOUS_B64 lets objects wrapped under the previous key be read and re-wrapped.
 *   - neither             -> every wrap/unwrap fails closed (KEY_WRAPPER_NOT_CONFIGURED).
 */
const crypto = require('crypto');
const {fail, loadTrustedDevice} = require('./shared');

function localKey(b64, label) {
  const key = Buffer.from(String(b64 || ''), 'base64');
  if (key.length !== 32) throw fail(503, 'KEY_WRAPPER_NOT_CONFIGURED', `${label} must be 32 bytes, base64 encoded`);
  return {key, kid: `local-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}`};
}

function createKeyWrapper(env = process.env, kmsClient = null) {
  if (env.DFE_KMS_KEY_ID) {
    let cached = kmsClient; let sdk = null;
    const client = () => {
      if (cached) return cached;
      try { sdk = require('@aws-sdk/client-kms'); } catch { throw fail(503, 'KEY_WRAPPER_NOT_CONFIGURED', 'DFE_KMS_KEY_ID is set but @aws-sdk/client-kms is not installed'); }
      cached = new sdk.KMSClient({region: env.DFE_KMS_REGION || env.AWS_REGION});
      return cached;
    };
    const cmd = (name, input) => (sdk ? new sdk[name](input) : {name, input});
    const context = (tenantId, objectId) => ({tenantId: String(tenantId), objectId: String(objectId)});
    return {
      kind: 'aws-kms', currentKid: env.DFE_KMS_KEY_ID,
      async wrapDataKey(tenantId, objectId, plaintextKey) {
        const out = await client().send(cmd('EncryptCommand', {KeyId: env.DFE_KMS_KEY_ID, Plaintext: plaintextKey, EncryptionContext: context(tenantId, objectId)}));
        return {kid: env.DFE_KMS_KEY_ID, wrappedKey: Buffer.from(out.CiphertextBlob)};
      },
      async unwrapDataKey(tenantId, objectId, kid, wrappedKey) {
        const out = await client().send(cmd('DecryptCommand', {KeyId: kid, CiphertextBlob: wrappedKey, EncryptionContext: context(tenantId, objectId)}));
        return Buffer.from(out.Plaintext);
      },
    };
  }
  if (env.DFE_MASTER_KEY_B64) {
    if (env.NODE_ENV === 'production') {
      const refuse = async () => { throw fail(503, 'KEY_WRAPPER_NOT_CONFIGURED', 'A local master key is not allowed in production; configure DFE_KMS_KEY_ID.'); };
      return {kind: 'refused', currentKid: null, wrapDataKey: refuse, unwrapDataKey: refuse};
    }
    const current = localKey(env.DFE_MASTER_KEY_B64, 'DFE_MASTER_KEY_B64');
    const keys = new Map([[current.kid, current.key]]);
    if (env.DFE_MASTER_KEY_PREVIOUS_B64) { const old = localKey(env.DFE_MASTER_KEY_PREVIOUS_B64, 'DFE_MASTER_KEY_PREVIOUS_B64'); keys.set(old.kid, old.key); }
    const aad = (tenantId, objectId) => Buffer.from(`${tenantId}:${objectId}:wrap`, 'utf8');
    return {
      kind: 'local-dev', currentKid: current.kid,
      async wrapDataKey(tenantId, objectId, plaintextKey) {
        const nonce = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', current.key, nonce);
        cipher.setAAD(aad(tenantId, objectId));
        const body = Buffer.concat([cipher.update(plaintextKey), cipher.final()]);
        return {kid: current.kid, wrappedKey: Buffer.concat([nonce, cipher.getAuthTag(), body])};
      },
      async unwrapDataKey(tenantId, objectId, kid, wrappedKey) {
        const key = keys.get(kid);
        if (!key) throw fail(503, 'KEY_UNAVAILABLE', 'The key that protects this object is not available.');
        try {
          const decipher = crypto.createDecipheriv('aes-256-gcm', key, wrappedKey.subarray(0, 12));
          decipher.setAAD(aad(tenantId, objectId));
          decipher.setAuthTag(wrappedKey.subarray(12, 28));
          return Buffer.concat([decipher.update(wrappedKey.subarray(28)), decipher.final()]);
        } catch { throw fail(409, 'KEY_UNWRAP_FAILED', 'The wrapped key could not be authenticated.'); }
      },
    };
  }
  const closed = async () => { throw fail(503, 'KEY_WRAPPER_NOT_CONFIGURED', 'No key management is configured, so nothing can be encrypted or decrypted.'); };
  return {kind: 'none', currentKid: null, wrapDataKey: closed, unwrapDataKey: closed};
}

/** DFE ports for one request (one transaction). The owner is the only party who can touch an object; there is no admin path in this repository. */
function createDfePorts({client, audit}) {
  return {
    async loadTrustedDevice(tenantId, deviceId) {
      const device = await loadTrustedDevice(client, tenantId, deviceId);
      if (!device) throw fail(404, 'DEVICE_NOT_FOUND');
      return device;
    },
    async requireOwnerOrAuthorizedAdmin(actorId, tenantId, objectId) {
      if (String(actorId) !== String(tenantId)) throw fail(403, 'NOT_THE_OWNER');
      const row = (await client.query('SELECT 1 FROM dfe_encrypted_objects WHERE object_id::text = $1 AND tenant_id <> $2', [String(objectId), String(tenantId)])).rowCount;
      if (row) throw fail(403, 'NOT_THE_OWNER'); // an id that belongs to someone else is never writable or readable
    },
    async appendAudit({tenantId, actorId, action, objectId, outcome}) { await audit({tenantId, actorId, action, outcome, reason: `object ${objectId}`, objectId}); },
    async latestDiskPosture(tenantId, deviceId) {
      const row = (await client.query('SELECT state, mechanism, volume_id, collected_at, evidence_digest, source FROM endpoint_disk_posture WHERE tenant_id = $1 AND device_id = $2', [String(tenantId), deviceId])).rows[0];
      return row ? {state: row.state, mechanism: row.mechanism, volumeId: row.volume_id, collectedAt: new Date(row.collected_at).toISOString(), evidenceDigest: row.evidence_digest, source: row.source} : null;
    },
  };
}

module.exports = {createKeyWrapper, createDfePorts};
