/**
 * R6 verifier unit tests. Evidence here is SYNTHETIC (throw-away roots, hand-built DER/CBOR): it proves each verification rule
 * rejects what it must, not that real Google/Apple output verifies. Real-device validation is a separate, required gate.
 */
const crypto = require('crypto');
const {X509Certificate} = crypto;
const {readTlv, decodeCbor} = require('../src/r6/codec.cjs');
const {canonical, verifyP256, spkiFingerprint} = require('../src/r6/crypto.cjs');
const {verifyAndroidKeyAttestation, createAndroidAdapter} = require('../src/r6/androidKeyAttestation.cjs');
const {verifyAppleAttestation, verifyAppleAssertion, createAppleAdapter} = require('../src/r6/appleAppAttest.cjs');
const {validatePlayIntegrityVerdict, createGoogleDecoder, createIntegrityVerifier} = require('../src/r6/playIntegrity.cjs');
const {createProviderVerifiers, createConfiguredVerifiers} = require('../src/r6/providers.cjs');
const fx = require('./helpers/r6-fixtures');

const PKG = 'com.isavecloud.mobile';
const DIGEST = 'ab'.repeat(32);
const CH = 'challenge-abc-123';
const base = {challenge: CH, pkg: PKG, digestHex: DIGEST};

async function android(opts = {}, verifyOpts = {}) {
  const leafKey = opts.leafKey || fx.ec();
  const built = fx.androidChain({...base, ...opts, leafKey});
  const roots = [new X509Certificate(built.rootPem)];
  return verifyAndroidKeyAttestation({
    chain: built.chain, challenge: CH, publicKeyPem: fx.pem(verifyOpts.enrolledKey || leafKey.publicKey), expectedPackage: PKG,
    allowedCertDigests: [DIGEST], roots: verifyOpts.roots || roots, ...verifyOpts.extra,
  });
}
const code = async (promise) => promise.then(() => 'accepted', (e) => e.code);

describe('DER / CBOR readers', () => {
  it('reject truncated and malformed input instead of reading past the end', () => {
    expect(() => readTlv(Buffer.from([0x30, 0x05, 0x01]))).toThrow();
    expect(() => readTlv(Buffer.from([0x30, 0x85, 1, 2, 3, 4, 5]))).toThrow();
    expect(() => decodeCbor(Buffer.from([0x44, 1, 2]))).toThrow();
    expect(() => decodeCbor(Buffer.from([0xbf]))).toThrow(); // indefinite-length map
    expect(() => decodeCbor(Buffer.concat([fx.cbor({a: 1}), Buffer.from([0])]))).toThrow(/trailing/);
  });
  it('round-trips the CBOR shapes App Attest uses', () => {
    const value = {fmt: 'apple-appattest', attStmt: {x5c: [Buffer.from('a'), Buffer.from('b')]}, authData: Buffer.alloc(40, 1)};
    expect(decodeCbor(fx.cbor(value))).toEqual(value);
  });
});

describe('canonical request signing', () => {
  const args = {method: 'post', target: '/api/v1/device-agent/heartbeat?x=1', deviceId: 'd1', nonce: 'n1', timestamp: 123, body: Buffer.from('{"a":1}')};
  const {privateKey, publicKey} = fx.ec();
  const sig = crypto.sign('sha256', Buffer.from(canonical(args)), privateKey).toString('base64url');
  it('accepts the exact request and rejects any change to body, query, device, nonce, timestamp or method', () => {
    const pubPem = fx.pem(publicKey);
    expect(verifyP256(pubPem, canonical(args), sig)).toBe(true);
    for (const change of [{body: Buffer.from('{"a":2}')}, {target: '/api/v1/device-agent/heartbeat?x=2'}, {deviceId: 'd2'}, {nonce: 'n2'}, {timestamp: 124}, {method: 'get'}]) {
      expect(verifyP256(pubPem, canonical({...args, ...change}), sig)).toBe(false);
    }
  });
  it('only P-256 keys are accepted', () => {
    const rsa = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
    expect(() => spkiFingerprint(fx.pem(rsa.publicKey))).toThrow();
    expect(verifyP256(fx.pem(rsa.publicKey), 'm', crypto.sign('sha256', Buffer.from('m'), rsa.privateKey).toString('base64url'))).toBe(false);
  });
});

describe('Android key attestation', () => {
  it('accepts a hardware-backed, verified-boot, locked-device key made by the expected app for this challenge', async () => {
    const result = await android();
    expect(result).toMatchObject({appId: PKG, securityLevel: 1});
  });
  it('accepts StrongBox and can require it', async () => {
    expect((await android({attestationLevel: 2, keymasterLevel: 2}, {extra: {requireStrongBox: true}})).securityLevel).toBe(2);
    expect(await code(android({}, {extra: {requireStrongBox: true}}))).toBe('ATTESTATION_NO_STRONGBOX');
  });
  const rejects = [
    ['a different challenge (replay)', {challenge: 'another'}, 'ATTESTATION_CHALLENGE_MISMATCH'],
    ['a software-only key', {attestationLevel: 0, keymasterLevel: 0}, 'ATTESTATION_SOFTWARE_ONLY'],
    ['a device that is not in verified boot', {bootState: 2}, 'ATTESTATION_BOOT_NOT_VERIFIED'],
    ['an unlocked bootloader', {locked: false}, 'ATTESTATION_BOOT_NOT_VERIFIED'],
    ['a root of trust that is only software-asserted', {rootInTee: false}, 'ATTESTATION_NO_ROOT_OF_TRUST'],
    ['a different app package', {pkg: 'com.evil.app'}, 'ATTESTATION_WRONG_APP'],
    ['a different app signing certificate', {digestHex: 'cd'.repeat(32)}, 'ATTESTATION_WRONG_SIGNER'],
    ['a leaf without the attestation extension', {noExtension: true}, 'ATTESTATION_NO_EXTENSION'],
    ['a forged leaf signature', {badSigner: true}, 'ATTESTATION_BAD_CHAIN'],
    ['an expired intermediate', {midNotAfter: new Date(Date.now() - 1000)}, 'ATTESTATION_CERT_EXPIRED'],
  ];
  it.each(rejects)('rejects %s', async (_name, opts, expected) => {
    expect(await code(android(opts))).toBe(expected);
  });
  it('rejects a chain that does not end in a pinned root, a key that is not the enrolled one, and a revoked serial', async () => {
    expect(await code(android({}, {roots: [new X509Certificate(fx.androidChain({...base}).rootPem)]}))).toBe('ATTESTATION_UNTRUSTED_ROOT');
    expect(await code(android({}, {enrolledKey: fx.ec().publicKey}))).toBe('ATTESTATION_KEY_MISMATCH');
    expect(await code(android({}, {extra: {isRevoked: async () => true}}))).toBe('ATTESTATION_REVOKED');
  });
  describe("a leaf whose dates the device's TEE left unset", () => {
    // Seen on an LG LM-X320 (Android 10, pre-KeyMint): the leaf is valid "from 1970-01-01 to 1969-12-31" whatever the app requested.
    const epoch = new Date(0); const justBefore = new Date(-1000); const past = new Date(Date.now() - 86400000); const later = new Date(Date.now() + 86400000 * 365);
    it('accepts the impossible validity (ends before it starts): those dates state nothing', async () => {
      expect(await code(android({leafNotBefore: epoch, leafNotAfter: justBefore}))).toBe('accepted');
    });
    it('still rejects a leaf with ordinary dates that has expired', async () => {
      expect(await code(android({leafNotBefore: new Date(Date.now() - 86400000 * 30), leafNotAfter: past}))).toBe('ATTESTATION_CERT_EXPIRED');
    });
    it('still rejects a leaf with ordinary dates that is not valid yet', async () => {
      expect(await code(android({leafNotBefore: new Date(Date.now() + 86400000), leafNotAfter: later}))).toBe('ATTESTATION_CERT_EXPIRED');
    });
    it('does not excuse an expired intermediate alongside such a leaf', async () => {
      expect(await code(android({leafNotBefore: epoch, leafNotAfter: justBefore, midNotAfter: past}))).toBe('ATTESTATION_CERT_EXPIRED');
    });
  });
  describe('a device that ends its chain with its own copy of a re-issued Google root', () => {
    const past = new Date(Date.now() - 86400000); const longAgo = new Date(Date.now() - 86400000 * 3650); const later = new Date(Date.now() + 86400000 * 3650);
    const run = (opts, roots) => {
      const leafKey = fx.ec();
      const built = fx.androidChain({...base, leafKey, ...opts});
      return verifyAndroidKeyAttestation({chain: built.chain, challenge: CH, publicKeyPem: fx.pem(leafKey.publicKey), expectedPackage: PKG, allowedCertDigests: [DIGEST],
        roots: roots || [new X509Certificate(built.reissuedRootPem)]});
    };
    it('accepts an expired copy when the pinned re-issue of the same root key is valid', async () => {
      expect(await code(run({rootCopy: {notBefore: longAgo, notAfter: past}, reissuedRoot: {notBefore: longAgo, notAfter: later}}))).toBe('accepted');
    });
    it("rejects it when the pinned root itself is not valid now: the anchor's dates still count", async () => {
      expect(await code(run({rootCopy: {notBefore: longAgo, notAfter: past}, reissuedRoot: {notBefore: longAgo, notAfter: past}}))).toBe('ATTESTATION_CERT_EXPIRED');
    });
    it('still rejects an expired intermediate even with a valid pinned root', async () => {
      expect(await code(run({midNotAfter: past, rootCopy: {notBefore: longAgo, notAfter: later}, reissuedRoot: {notBefore: longAgo, notAfter: later}}))).toBe('ATTESTATION_CERT_EXPIRED');
    });
    it('does not extend the exception to an expired top certificate that is not a copy of a pinned root', async () => {
      const unrelated = new X509Certificate(fx.androidChain({...base}).rootPem); // a different root key
      expect(await code(run({rootCopy: {notBefore: longAgo, notAfter: past}, reissuedRoot: {notBefore: longAgo, notAfter: later}}, [unrelated]))).toBe('ATTESTATION_CERT_EXPIRED');
    });
  });
  it('fails closed with 503 when no trust anchor is configured', async () => {
    await expect(android({}, {roots: []})).rejects.toMatchObject({status: 503, code: 'ATTESTATION_UNAVAILABLE'});
    expect(createAndroidAdapter({roots: []})).toBeUndefined();
  });
});

describe('Apple App Attest', () => {
  const APP = 'TEAM123456.com.isavecloud.mobile';
  const run = (opts = {}, extra = {}) => {
    const built = fx.appleAttestation({appId: APP, challenge: CH, ...opts});
    return {built, result: () => verifyAppleAttestation({attestation: built.attestation, challenge: CH, keyId: built.keyId, appId: APP, roots: [new X509Certificate(built.rootPem)], ...extra})};
  };
  it('accepts a valid attestation and returns the attested public key', () => {
    const {built, result} = run();
    expect(result().publicKeyPem).toBe(fx.pem(built.leaf.publicKey));
  });
  const rejects = [
    ['a nonce for another challenge', {wrongNonce: true}, 'APPLE_NONCE_MISMATCH'],
    ['a non-zero attestation counter', {counter: 3}, 'APPLE_BAD_COUNTER'],
    ['a key id that is not the leaf key hash', {keyIdOverride: Buffer.alloc(32, 1)}, 'APPLE_KEY_ID_MISMATCH'],
    ['the development environment', {aaguid: Buffer.from('appattestdevelop')}, 'APPLE_BAD_ENVIRONMENT'],
  ];
  it.each(rejects)('rejects %s', (_n, opts, expected) => {
    expect(() => run(opts).result()).toThrow(expect.objectContaining({code: expected}));
  });
  it('allows the development environment only when explicitly permitted', () => {
    expect(run({aaguid: Buffer.from('appattestdevelop')}, {allowDevelopment: true}).result().keyId).toBeTruthy();
  });
  it('rejects the wrong app id, an unpinned root, and fails closed without a root', () => {
    const {built} = run();
    expect(() => verifyAppleAttestation({attestation: built.attestation, challenge: CH, keyId: built.keyId, appId: 'OTHER.app', roots: [new X509Certificate(built.rootPem)]})).toThrow(expect.objectContaining({code: 'APPLE_WRONG_APP'}));
    expect(() => verifyAppleAttestation({attestation: built.attestation, challenge: CH, keyId: built.keyId, appId: APP, roots: [new X509Certificate(fx.appleAttestation({appId: APP, challenge: CH}).rootPem)]})).toThrow(expect.objectContaining({code: 'APPLE_UNTRUSTED_ROOT'}));
    expect(() => verifyAppleAttestation({attestation: built.attestation, challenge: CH, keyId: built.keyId, appId: APP, roots: []})).toThrow(expect.objectContaining({status: 503}));
    expect(createAppleAdapter({roots: []})).toBeUndefined();
  });
  it('assertions: accepted once, counter must advance, signature and app must match', () => {
    const {privateKey, publicKey} = fx.ec();
    const message = 'R6-V2\nPOST\n/x\nd\n1\nn\nh';
    const assertion = (over = {}) => fx.appleAssertion({appId: APP, message, counter: 1, privateKey, ...over});
    const verify = (a, over = {}) => verifyAppleAssertion({assertion: a, message, publicKeyPem: fx.pem(publicKey), appId: APP, previousCounter: 0, ...over});
    expect(verify(assertion()).counter).toBe(1);
    expect(() => verify(assertion(), {previousCounter: 1})).toThrow(expect.objectContaining({code: 'APPLE_COUNTER_REPLAY'}));
    expect(() => verify(assertion(), {message: `${message}!`})).toThrow(expect.objectContaining({code: 'APPLE_BAD_ASSERTION_SIGNATURE'}));
    expect(() => verify(assertion({privateKey: fx.ec().privateKey}))).toThrow(expect.objectContaining({code: 'APPLE_BAD_ASSERTION_SIGNATURE'}));
    expect(() => verify(assertion(), {appId: 'OTHER.app'})).toThrow(expect.objectContaining({code: 'APPLE_WRONG_APP'}));
  });
});

describe('Play Integrity', () => {
  const now = Date.now();
  const payload = (over = {}) => ({
    requestDetails: {requestPackageName: PKG, nonce: CH, timestampMillis: String(now)},
    appIntegrity: {appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName: PKG, certificateSha256Digest: [Buffer.from(DIGEST, 'hex').toString('base64url')]},
    deviceIntegrity: {deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY']}, ...over,
  });
  const check = (p, extra = {}) => validatePlayIntegrityVerdict(p, {expectedPackage: PKG, challenge: CH, allowedCertDigests: [DIGEST], now, ...extra});
  it('accepts a fresh, recognised verdict bound to the challenge', () => expect(check(payload())).toBe(true));
  it('also accepts a requestHash binding', () => {
    const p = payload(); p.requestDetails = {...p.requestDetails, nonce: undefined, requestHash: crypto.createHash('sha256').update(CH).digest('base64url')};
    expect(check(p)).toBe(true);
  });
  it.each([
    ['another package', payload({requestDetails: {requestPackageName: 'x', nonce: CH, timestampMillis: String(now)}}), 'INTEGRITY_WRONG_APP'],
    ['another challenge', payload({requestDetails: {requestPackageName: PKG, nonce: 'z', timestampMillis: String(now)}}), 'INTEGRITY_CHALLENGE_MISMATCH'],
    ['a stale verdict', payload({requestDetails: {requestPackageName: PKG, nonce: CH, timestampMillis: String(now - 600000)}}), 'INTEGRITY_STALE'],
    ['an unrecognised app', payload({appIntegrity: {appRecognitionVerdict: 'UNRECOGNIZED_VERSION', packageName: PKG}}), 'INTEGRITY_APP_NOT_RECOGNIZED'],
    ['a failed device verdict', payload({deviceIntegrity: {deviceRecognitionVerdict: []}}), 'INTEGRITY_DEVICE_FAILED'],
  ])('rejects %s', (_n, p, expected) => expect(() => check(p)).toThrow(expect.objectContaining({code: expected})));
  it('rejects a signing certificate that is not allowed and can require strong integrity', () => {
    expect(() => check(payload(), {allowedCertDigests: ['cd'.repeat(32)]})).toThrow(expect.objectContaining({code: 'INTEGRITY_WRONG_SIGNER'}));
    expect(() => check(payload(), {requireStrong: true})).toThrow(expect.objectContaining({code: 'INTEGRITY_NOT_STRONG'}));
  });
  it('the verifier fails closed when a token is required but absent, or present with no decoder', async () => {
    await expect(createIntegrityVerifier({required: true})({challenge: CH, expectedPackage: PKG})).rejects.toMatchObject({code: 'INTEGRITY_REQUIRED'});
    await expect(createIntegrityVerifier({})({token: 't', challenge: CH, expectedPackage: PKG})).rejects.toMatchObject({status: 503});
    await expect(createIntegrityVerifier({})({challenge: CH, expectedPackage: PKG})).resolves.toBeUndefined();
  });
  it('the Google decoder authenticates with a signed service-account JWT, then decodes server-side', async () => {
    const {privateKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({url, init});
      if (String(url).includes('oauth2')) return {ok: true, json: async () => ({access_token: 'tok', expires_in: 3600})};
      return {ok: true, json: async () => ({tokenPayloadExternal: payload()})};
    };
    const decode = createGoogleDecoder({serviceAccount: {client_email: 'sa@x.iam', private_key: privateKey.export({type: 'pkcs8', format: 'pem'})}, fetchImpl});
    expect((await decode('opaque-token', PKG)).requestDetails.requestPackageName).toBe(PKG);
    expect(calls[1].url).toContain(`${PKG}:decodeIntegrityToken`);
    expect(calls[1].init.headers.authorization).toBe('Bearer tok');
    expect(JSON.parse(calls[1].init.body)).toEqual({integrity_token: 'opaque-token'});
    expect(createGoogleDecoder({serviceAccount: null})).toBeUndefined();
  });
});

describe('provider wiring', () => {
  it('a platform with no verifier cannot enroll (fail closed), and a verifier cannot vouch for different inputs', async () => {
    const input = {platform: 'android', challenge: 'c', deviceId: 'd', keyFingerprint: 'f', expectedAppId: PKG, evidence: '{}'};
    await expect(createProviderVerifiers({}).verify(input)).rejects.toMatchObject({status: 503});
    const liar = async () => ({verified: true, challenge: 'c', deviceId: 'OTHER', appId: PKG, keyFingerprint: 'f', evidenceHash: 'h'});
    await expect(createProviderVerifiers({android: liar}).verify(input)).rejects.toMatchObject({status: 403, code: 'ATTESTATION_REJECTED'});
  });
  it('the configured verifiers are disabled until trust anchors are supplied', async () => {
    const {providerVerifiers, expectedAppIds} = createConfiguredVerifiers({});
    expect(expectedAppIds.android).toBe(PKG);
    await expect(providerVerifiers.verify({platform: 'android'})).rejects.toMatchObject({status: 503});
    await expect(providerVerifiers.verify({platform: 'ios'})).rejects.toMatchObject({status: 503});
  });
});

describe('Android emulator test attestation (TEST ONLY, disposable remote-test database)', () => {
  const {emulatorTestMode} = require('../src/r6/providers.cjs');
  const {r6ConfigProblems} = require('../src/r6/config.cjs');
  const googleRoot = () => new X509Certificate(fx.androidChain(base).rootPem); // stands in for the pinned Google roots: a different root
  // What an emulator produces: a software key, no hardware root of trust, unverified and unlocked boot.
  const emulatorKey = {attestationLevel: 0, keymasterLevel: 0, rootInTee: false, bootState: 2, locked: false};
  async function viaEmulatorRoot(opts = {}, extra = {}) {
    const leafKey = fx.ec();
    const built = fx.androidChain({...base, ...emulatorKey, ...opts, leafKey});
    return verifyAndroidKeyAttestation({chain: built.chain, challenge: CH, publicKeyPem: fx.pem(leafKey.publicKey), expectedPackage: PKG, allowedCertDigests: [DIGEST],
      roots: [googleRoot()], emulatorRoots: [new X509Certificate(built.rootPem)], ...extra});
  }

  it('accepts an emulator key only through a pinned emulator root, and says so', async () => {
    const out = await viaEmulatorRoot();
    expect(out.emulatorTest).toBe(true);
    expect(out.securityLevel).toBe(0);
  });
  it('never relaxes a chain that ends in a Google root: the same emulator key is refused there', async () => {
    expect(await code(android(emulatorKey))).toBe('ATTESTATION_SOFTWARE_ONLY');
    const hardware = await android();
    expect(hardware.emulatorTest).toBe(false);
  });
  it('still enforces the challenge, the key, the app package and the signing certificate', async () => {
    expect(await code(viaEmulatorRoot({challenge: 'another-challenge'}))).toBe('ATTESTATION_CHALLENGE_MISMATCH');
    expect(await code(viaEmulatorRoot({pkg: 'com.example.other'}))).toBe('ATTESTATION_WRONG_APP');
    expect(await code(viaEmulatorRoot({digestHex: 'cd'.repeat(32)}, {exactDigests: true}))).toBe('ATTESTATION_WRONG_SIGNER');
    expect(await code(viaEmulatorRoot({}, {publicKeyPem: fx.pem(fx.ec().publicKey)}))).toBe('ATTESTATION_KEY_MISMATCH');
    expect(await code(viaEmulatorRoot({badSigner: true}))).toBe('ATTESTATION_BAD_CHAIN');
  });
  it('an unpinned root is refused and reported, so the emulator root can be pinned by an operator', async () => {
    const seen = [];
    const leafKey = fx.ec();
    const built = fx.androidChain({...base, ...emulatorKey, leafKey});
    expect(await code(verifyAndroidKeyAttestation({chain: built.chain, challenge: CH, publicKeyPem: fx.pem(leafKey.publicKey), expectedPackage: PKG,
      allowedCertDigests: [DIGEST], roots: [googleRoot()], emulatorRoots: [], onUntrustedRoot: (top) => seen.push(top.subject)}))).toBe('ATTESTATION_UNTRUSTED_ROOT');
    expect(seen).toEqual(['CN=Test Intermediate']);
  });
  it('the adapter marks an emulator-attested key in provider_key_id', async () => {
    const leafKey = fx.ec();
    const built = fx.androidChain({...base, ...emulatorKey, leafKey});
    const adapter = createAndroidAdapter({roots: [googleRoot()], allowedCertDigests: [DIGEST], emulatorRoots: [new X509Certificate(built.rootPem)]});
    const out = await adapter({evidence: JSON.stringify({chain: built.chain}), challenge: CH, publicKeyPem: fx.pem(leafKey.publicKey), expectedAppId: PKG, deviceId: 'd', keyFingerprint: 'f'});
    expect(out.providerKeyId).toMatch(/^emulator-test:/);
  });
  it('switches on only outside production, only with the flag, and only for a *_remote_test database; production refuses the setting', () => {
    const db = (name) => `postgresql://u:p@localhost:5432/${name}`;
    expect(emulatorTestMode({R6_ANDROID_EMULATOR_TEST: 'true', NODE_ENV: 'development', DATABASE_URL: db('isavecloud_remote_test')})).toBe(true);
    expect(emulatorTestMode({NODE_ENV: 'development', DATABASE_URL: db('isavecloud_remote_test')})).toBe(false);
    expect(emulatorTestMode({R6_ANDROID_EMULATOR_TEST: 'true', NODE_ENV: 'production', DATABASE_URL: db('isavecloud_remote_test')})).toBe(false);
    expect(emulatorTestMode({R6_ANDROID_EMULATOR_TEST: 'true', NODE_ENV: 'development', DATABASE_URL: db('isavecloud')})).toBe(false);
    expect(emulatorTestMode({R6_ANDROID_EMULATOR_TEST: 'true', NODE_ENV: 'development', DATABASE_URL: db('isavecloud_remote_test_x')})).toBe(false);
    expect(r6ConfigProblems({NODE_ENV: 'production', R6_AGENT_SIGNING: 'required', R6_ANDROID_EMULATOR_TEST: 'true'}).join(' ')).toMatch(/must not be set in production/);
    expect(r6ConfigProblems({NODE_ENV: 'development', R6_ANDROID_EMULATOR_TEST: 'true'}).join(' ')).not.toMatch(/EMULATOR/);
  });
});
