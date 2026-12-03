'use strict';

/**
 * Android signer vs the real R6 server code.
 *   - r6-v2-canonical.json is generated from the server's canonical(); this test fails if the server format changes without the vectors
 *     (and therefore the Android code and its tests) being updated.
 *   - android-signed-requests.json holds requests signed by the Android signer (R6RequestSigner, produced by its unit test). The server's own
 *     canonical() and verifyP256() must accept them, and must refuse every tampered variant.
 * The HTTP-level behaviour of R6 (replay, stale timestamp, rotation, revocation, no downgrade) is covered by v84-device-attestation.integration.test.js.
 */
const fs = require('fs');
const path = require('path');
const {canonical, verifyP256, spkiFingerprint} = require('../src/r6/crypto.cjs');
const {externalTarget} = require('../src/r6/path.cjs');

const dir = path.join(__dirname, '../../device-agent/test-vectors');
const vectors = JSON.parse(fs.readFileSync(path.join(dir, 'r6-v2-canonical.json'), 'utf8'));
const signed = JSON.parse(fs.readFileSync(path.join(dir, 'android-signed-requests.json'), 'utf8'));
const messageOf = c => canonical({method: c.method, target: c.target, deviceId: c.deviceId, nonce: c.nonce, timestamp: c.timestamp, body: Buffer.from(c.body, 'utf8')});

describe('canonical vectors shared with the Android signer', () => {
  test('every vector equals what the server computes today', () => {
    expect(vectors.cases.length).toBeGreaterThanOrEqual(5);
    for (const c of vectors.cases) expect(messageOf(c)).toBe(c.expectedMessage);
  });
});

describe('requests signed by the Android signer', () => {
  const base = signed.cases[0];
  const verify = (c, override = {}) => verifyP256(signed.publicKeyPem, canonical({
    method: override.method ?? c.method, target: override.target ?? c.target, deviceId: override.deviceId ?? c.deviceId,
    nonce: override.nonce ?? c.nonce, timestamp: override.timestamp ?? c.timestamp, body: Buffer.from(override.body ?? c.body, 'utf8'),
  }), c.signature);

  test('the server accepts every signed request', () => {
    expect(signed.cases.length).toBeGreaterThanOrEqual(4);
    for (const c of signed.cases) expect(verify(c)).toBe(true);
  });

  test('the signature is a base64url DER ECDSA signature of a size the server accepts', () => {
    for (const c of signed.cases) {
      expect(c.signature).toMatch(/^[A-Za-z0-9_-]+$/);
      const der = Buffer.from(c.signature, 'base64url');
      expect(der.length).toBeGreaterThanOrEqual(8);
      expect(der.length).toBeLessThanOrEqual(80);
      expect(der[0]).toBe(0x30);
    }
  });

  test('the server refuses a changed body, target, method, device, nonce or timestamp', () => {
    expect(verify(base, {body: '{"x":1}'})).toBe(false);
    expect(verify(base, {target: `${base.target}?x=1`})).toBe(false);
    expect(verify(base, {method: 'GET'})).toBe(false);
    expect(verify(base, {deviceId: 'dev-other'})).toBe(false);
    expect(verify(base, {nonce: 'ffffffffffffffffffffffff'})).toBe(false);
    expect(verify(base, {timestamp: String(Number(base.timestamp) + 1)})).toBe(false);
    expect(verifyP256(signed.publicKeyPem, 'not the canonical message', base.signature)).toBe(false);
  });

  test('a different key, a truncated or corrupted signature and a non-P-256 key are refused', () => {
    const other = require('crypto').generateKeyPairSync('ec', {namedCurve: 'prime256v1'}).publicKey.export({type: 'spki', format: 'pem'});
    expect(verifyP256(other, messageOf(base), base.signature)).toBe(false);
    expect(verifyP256(signed.publicKeyPem, messageOf(base), base.signature.slice(0, 10))).toBe(false);
    const bytes = Buffer.from(base.signature, 'base64url'); bytes[bytes.length - 1] ^= 0xff;
    expect(verifyP256(signed.publicKeyPem, messageOf(base), bytes.toString('base64url'))).toBe(false);
    const p384 = require('crypto').generateKeyPairSync('ec', {namedCurve: 'secp384r1'}).publicKey.export({type: 'spki', format: 'pem'});
    expect(verifyP256(p384, messageOf(base), base.signature)).toBe(false);
  });

  test('the key is a P-256 SPKI the server can fingerprint, and every target is one the server can bind', () => {
    expect(spkiFingerprint(signed.publicKeyPem)).toMatch(/^[a-f0-9]{64}$/);
    for (const c of signed.cases) expect(externalTarget({originalUrl: c.target}, {prefix: ''})).toBe(c.target);
  });

  test('each signed request carries a unique nonce and an integer millisecond timestamp the server can window', () => {
    const nonces = signed.cases.map(c => c.nonce);
    expect(new Set(nonces).size).toBe(nonces.length);
    for (const c of signed.cases) {
      expect(c.nonce.length).toBeGreaterThan(0);
      expect(c.nonce.length).toBeLessThanOrEqual(128);
      expect(Number.isSafeInteger(Number(c.timestamp))).toBe(true);
    }
  });
});
