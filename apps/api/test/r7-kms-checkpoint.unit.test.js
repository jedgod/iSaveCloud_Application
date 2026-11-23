const crypto = require('node:crypto');
const { loadKmsKey } = require('../src/r7/kms.cjs');
const { startCheckpointSchedule, message, verifyExport } = require('../src/r7/checkpoints.cjs');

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

  describe('offline export verification', () => {
    async function exportOf(counts, tamper) {
      const key = await loadKmsKey(ENV, fakeKms());
      const checkpoints = [];
      for (const [i, count] of counts.entries()) {
        const head = String(i + 1).repeat(64).slice(0, 64);
        checkpoints.push({ id: i + 1, chain_count: count, head_hash: head, key_fingerprint: key.fingerprint, signature: await key.signAsync(message({ count, head })) });
      }
      if (tamper) tamper(checkpoints);
      return { publicKeyPem: key.publicKey.export({ type: 'spki', format: 'pem' }), keyFingerprint: key.fingerprint, checkpoints };
    }
    it('accepts a genuine export', async () => { expect(verifyExport(await exportOf([1, 5, 9]))).toMatchObject({ ok: true, checkpoints: 3 }); });
    it('rejects an altered head', async () => { expect(verifyExport(await exportOf([1, 5], (c) => { c[1].head_hash = 'f'.repeat(64); })).ok).toBe(false); });
    it('rejects counts that go backwards', async () => { expect(verifyExport(await exportOf([5, 2])).problems.some((p) => /backwards/.test(p.reason))).toBe(true); });
    it('rejects a swapped public key', async () => {
      const e = await exportOf([1]); const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey;
      e.publicKeyPem = other.export({ type: 'spki', format: 'pem' }); expect(verifyExport(e).ok).toBe(false);
    });
    it('rejects an unreadable key', () => { expect(verifyExport({ publicKeyPem: 'nope', checkpoints: [] }).ok).toBe(false); });
  });
});
