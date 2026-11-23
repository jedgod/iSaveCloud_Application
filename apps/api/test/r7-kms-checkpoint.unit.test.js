const crypto = require('node:crypto');
const { loadKmsKey } = require('../src/r7/kms.cjs');
const { startCheckpointSchedule, message } = require('../src/r7/checkpoints.cjs');

const ENV = { R7_CHECKPOINT_KMS_KEY_ID: 'k', R7_CHECKPOINT_KMS_REGION: 'r' };

function fakeKms() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    async send(c) {
      if (c.name === 'GetPublicKeyCommand') return { PublicKey: publicKey.export({ type: 'spki', format: 'der' }) };
      return { Signature: crypto.sign('sha256', c.input.Message, privateKey) };
    },
  };
}

describe('KMS checkpoint signer', () => {
  it('is off without a key id', async () => { expect(await loadKmsKey({})).toBeNull(); });
  it('requires a region', async () => { await expect(loadKmsKey({ R7_CHECKPOINT_KMS_KEY_ID: 'k' })).rejects.toThrow(/REGION/); });
  it('signs a checkpoint message that verifies with the KMS public key', async () => {
    const key = await loadKmsKey(ENV, fakeKms());
    const text = message({ count: 3, head: 'a'.repeat(64) });
    const sig = await key.signAsync(text);
    expect(crypto.verify('sha256', Buffer.from(text), key.publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
    expect(crypto.verify('sha256', Buffer.from(text + 'x'), key.publicKey, Buffer.from(sig, 'base64url'))).toBe(false);
    expect(key.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });
  it('fails closed when KMS returns no signature', async () => {
    const kms = fakeKms(); const send = kms.send; kms.send = async (c) => (c.name === 'SignCommand' ? {} : send(c));
    const key = await loadKmsKey(ENV, kms);
    await expect(key.signAsync('x')).rejects.toThrow(/signing failed/);
  });
  it('rejects a non-EC key', async () => {
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey;
    await expect(loadKmsKey(ENV, { send: async () => ({ PublicKey: rsa.export({ type: 'spki', format: 'der' }) }) })).rejects.toThrow(/ECC/);
  });
  it('schedule does nothing without a key and stops cleanly', () => {
    expect(startCheckpointSchedule({}, null)()).toBeUndefined();
    const stop = startCheckpointSchedule({}, {}, { intervalMinutes: 1000 }); stop();
  });
});
