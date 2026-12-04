'use strict';
/**
 * AWS KMS signer for audit checkpoints (asymmetric ECC_NIST_P256 key, ECDSA_SHA_256). The private key never leaves KMS.
 * @aws-sdk/client-kms is an OPTIONAL dependency: it is loaded only when R7_CHECKPOINT_KMS_KEY_ID is set, and a missing package
 * fails closed. Nothing here has run against real AWS (tests use a fake client).
 */
const crypto = require('node:crypto');

/** `client` is injectable for tests; production loads the AWS SDK lazily. */
async function loadKmsKey(env = process.env, client = null) {
  const keyId = env.R7_CHECKPOINT_KMS_KEY_ID;
  if (!keyId) return null;
  const region = env.R7_CHECKPOINT_KMS_REGION || env.AWS_REGION;
  if (!region && !client) throw new Error('R7_CHECKPOINT_KMS_REGION (or AWS_REGION) is required with R7_CHECKPOINT_KMS_KEY_ID');
  let sdk = null;
  if (!client) {
    try { sdk = require('@aws-sdk/client-kms'); } catch { throw new Error('R7_CHECKPOINT_KMS_KEY_ID is set but @aws-sdk/client-kms is not installed'); }
    client = new sdk.KMSClient({ region });
  }
  const cmd = (name, input) => (sdk ? new sdk[name](input) : { name, input });
  const pub = await client.send(cmd('GetPublicKeyCommand', { KeyId: keyId }));
  if (!pub.PublicKey) throw new Error('KMS returned no public key');
  const publicKey = crypto.createPublicKey({ key: Buffer.from(pub.PublicKey), format: 'der', type: 'spki' });
  if (publicKey.asymmetricKeyType !== 'ec') throw new Error('KMS checkpoint key must be an ECC signing key');
  const fingerprint = crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  return {
    publicKey, fingerprint, kmsKeyId: keyId,
    async signAsync(text) {
      const r = await client.send(cmd('SignCommand', { KeyId: keyId, Message: Buffer.from(text), MessageType: 'RAW', SigningAlgorithm: 'ECDSA_SHA_256' }));
      if (!r.Signature || !r.Signature.length) throw new Error('KMS signing failed');
      return Buffer.from(r.Signature).toString('base64url');
    },
  };
}

module.exports = { loadKmsKey };
