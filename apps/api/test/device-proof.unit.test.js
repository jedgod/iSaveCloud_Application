const crypto = require('crypto');
const {bodyHash, canonicalJson, canonicalPath, parsePublicKey, proofMessage, verifySignature} = require('../src/lib/device-proof');

const ec = (curve = 'prime256v1') => crypto.generateKeyPairSync('ec', {namedCurve: curve});
const spki = key => key.publicKey.export({type: 'spki', format: 'der'}).toString('base64');
const signDer = (key, message) => crypto.sign('sha256', Buffer.from(message), {key: key.privateKey, dsaEncoding: 'der'}).toString('base64');
const signRaw = (key, message) => crypto.sign('sha256', Buffer.from(message), {key: key.privateKey, dsaEncoding: 'ieee-p1363'}).toString('base64');

describe('canonical JSON (what the device and the server must agree on)', () => {
  it('sorts keys recursively, has no whitespace, and treats missing bodies as {}', () => {
    expect(canonicalJson({b: 1, a: {d: [3, {z: 1, y: 2}], c: 'x'}})).toBe('{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
    expect(canonicalJson({a: 1, b: 2})).toBe(canonicalJson({b: 2, a: 1}));
    expect(bodyHash(undefined)).toBe(bodyHash({}));
    expect(bodyHash(null)).toBe(bodyHash({}));
    expect(bodyHash({a: 1})).not.toBe(bodyHash({a: 2}));
  });
  it('canonical path drops the query string, trailing slashes and the /api or /api/v1 prefix', () => {
    for (const p of ['/api/v1/recovery/report', '/api/recovery/report', '/recovery/report', '/api/v1/recovery/report/', '/api/v1/recovery/report?x=1']) {
      expect(canonicalPath(p)).toBe('/recovery/report');
    }
    expect(canonicalPath('/api/v1')).toBe('/');
    expect(canonicalPath('/apiary/x')).toBe('/apiary/x'); // not a prefix match
  });
});

describe('message format (known-answer vector for mobile clients)', () => {
  it('is exactly isavecloud-pop-v1, challenge, nonce, action, METHOD, path, body-hash joined by newlines', () => {
    const message = proofMessage({challengeId: 'c-1', nonce: 'n-1', action: 'lost_mode_start', method: 'post', path: '/api/v1/recovery/cases/abc/lost-mode?x=1', bodyHash: bodyHash({a: 1})});
    expect(message).toBe([
      'isavecloud-pop-v1', 'c-1', 'n-1', 'lost_mode_start', 'POST', '/recovery/cases/abc/lost-mode',
      '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862' /* sha256 of {"a":1} */,
    ].join('\n'));
  });
});

describe('public keys', () => {
  it('accepts an EC P-256 SPKI key', () => {
    expect(parsePublicKey(spki(ec())).asymmetricKeyType).toBe('ec');
  });
  it('rejects other curves, RSA, Ed25519 and garbage', () => {
    const rsa = crypto.generateKeyPairSync('rsa', {modulusLength: 2048}).publicKey.export({type: 'spki', format: 'der'}).toString('base64');
    const ed = crypto.generateKeyPairSync('ed25519').publicKey.export({type: 'spki', format: 'der'}).toString('base64');
    for (const bad of [spki(ec('secp256k1')), spki(ec('secp384r1')), rsa, ed, '', 'not base64!!', 'AAAA', 'A'.repeat(500), null, undefined, {}]) {
      expect(() => parsePublicKey(bad)).toThrow();
    }
  });
});

describe('signatures', () => {
  const key = ec();
  const message = 'isavecloud-pop-v1\nc\nn\nremote_command\nPOST\n/devices/d/commands\nabc';

  it('verifies DER and raw (r||s) encodings of a valid signature', () => {
    expect(verifySignature(spki(key), message, signDer(key, message))).toBe(true);
    expect(verifySignature(spki(key), message, signRaw(key, message))).toBe(true);
  });
  it('rejects a changed message, another key, a truncated or empty signature, and junk', () => {
    const sig = signDer(key, message);
    expect(verifySignature(spki(key), `${message}x`, sig)).toBe(false);
    expect(verifySignature(spki(ec()), message, sig)).toBe(false);
    expect(verifySignature(spki(key), message, sig.slice(0, -6))).toBe(false);
    for (const bad of ['', 'AAAA', null, undefined, 'x'.repeat(400), Buffer.alloc(64).toString('base64')]) {
      expect(verifySignature(spki(key), message, bad)).toBe(false);
    }
    expect(verifySignature('not-a-key', message, sig)).toBe(false);
  });
  it('a signature over one action/path/body cannot be reused for another', () => {
    const base = {challengeId: 'c', nonce: 'n', action: 'lost_mode_start', method: 'POST', path: '/recovery/cases/1/lost-mode', bodyHash: bodyHash({a: 1})};
    const sig = signDer(key, proofMessage(base));
    expect(verifySignature(spki(key), proofMessage(base), sig)).toBe(true);
    for (const change of [{action: 'lost_mode_stop'}, {method: 'DELETE'}, {path: '/recovery/cases/2/lost-mode'}, {bodyHash: bodyHash({a: 2})}, {nonce: 'other'}, {challengeId: 'd'}]) {
      expect(verifySignature(spki(key), proofMessage({...base, ...change}), sig)).toBe(false);
    }
  });
});
