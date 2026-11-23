/** R6 completion units: external request target, shared limiters (fail closed), Google revocation list, startup config review. */
const crypto = require('crypto');
const {externalTarget} = require('../src/r6/path.cjs');
const {createPgLimiter, createRedisLimiter, rateLimit} = require('../src/r6/limits.cjs');
const {createGoogleRevocationChecker, normalizeSerial} = require('../src/r6/revocation.cjs');
const {r6ConfigProblems} = require('../src/r6/config.cjs');
const {verifyAndroidKeyAttestation} = require('../src/r6/androidKeyAttestation.cjs');
const checkpoints = require('../src/r7/checkpoints.cjs');
const fx = require('./helpers/r6-fixtures');

describe('external request target', () => {
  const t = (originalUrl, prefix) => externalTarget({originalUrl}, {prefix});
  it('is the received path and query, plus only a fixed configured prefix', () => {
    expect(t('/api/v1/device-agent/heartbeat?x=1&y=%20z', '')).toBe('/api/v1/device-agent/heartbeat?x=1&y=%20z');
    expect(t('/api/v1/device-agent/heartbeat', '/isave')).toBe('/isave/api/v1/device-agent/heartbeat');
  });
  it('never reads forwarded or original-url headers', () => {
    const req = {originalUrl: '/api/v1/x', headers: {'x-forwarded-prefix': '/evil', 'x-original-url': '/other', 'x-forwarded-uri': '/y'}, get: () => '/evil'};
    expect(externalTarget(req, {prefix: ''})).toBe('/api/v1/x');
  });
  it.each(['/api//v1/x', '/api/v1/../admin', '/api/./v1', '/api/v1/%2e%2e/x', '/api/v1%2fx', '/api\\v1', '/api/v1/x#frag', '/api/v1/x\u0000', 'api/v1/x'])('refuses the ambiguous path %j', (url) => {
    expect(() => t(url, '')).toThrow(expect.objectContaining({code: 'DEVICE_PATH_AMBIGUOUS', status: 400}));
  });
  it('refuses an invalid configured prefix', () => {
    for (const bad of ['isave', '/isave/', '/a b', '//x', '/..']) expect(() => t('/api/v1/x', bad)).toThrow(expect.objectContaining({code: 'DEVICE_PATH_CONFIG'}));
  });
});

describe('shared rate limiting', () => {
  it('the PostgreSQL limiter counts per window across callers and reports the limit', async () => {
    const rows = new Map();
    const pool = {query: async (sql, [key]) => {
      if (/INSERT INTO r6_rate_limits/.test(sql)) { const n = (rows.get(key) || 0) + 1; rows.set(key, n); return {rows: [{count: n}], rowCount: 1}; }
      return {rows: rows.has(key) ? [{count: rows.get(key)}] : [], rowCount: rows.has(key) ? 1 : 0};
    }};
    const limiter = createPgLimiter(pool);
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push((await limiter.consume('k', {limit: 3, windowSeconds: 60})).allowed);
    expect(results).toEqual([true, true, true, false]);
    expect(await limiter.count('k', {windowSeconds: 60})).toBe(4);
    expect(await limiter.count('other', {windowSeconds: 60})).toBe(0);
  });
  it('the Redis adapter expires a new counter and counts without it', async () => {
    const store = new Map(); const expires = [];
    const client = {incr: async (k) => { store.set(k, (store.get(k) || 0) + 1); return store.get(k); }, expire: async (k, s) => { expires.push(s); }, get: async (k) => store.get(k)};
    const limiter = createRedisLimiter(client);
    expect((await limiter.consume('a', {limit: 1, windowSeconds: 30})).allowed).toBe(true);
    expect((await limiter.consume('a', {limit: 1, windowSeconds: 30})).allowed).toBe(false);
    expect(expires).toEqual([60]);
    expect(await limiter.count('a', {windowSeconds: 30})).toBe(2);
  });
  const run = (mw) => new Promise((resolve) => mw({ip: '1.2.3.4'}, {}, (error) => resolve(error)));
  it('the middleware refuses with 429 over the limit and FAILS CLOSED (503) when the limiter is unreachable', async () => {
    let n = 0;
    const over = rateLimit({limiter: {consume: async () => ({allowed: ++n <= 1})}, limit: 1, keysOf: () => ['a']});
    expect(await run(over)).toBeUndefined();
    expect(await run(over)).toMatchObject({status: 429, code: 'DEVICE_RATE_LIMITED'});
    const down = rateLimit({limiter: {consume: async () => { throw new Error('connection refused'); }}, limit: 1, keysOf: () => ['a']});
    expect(await run(down)).toMatchObject({status: 503, code: 'DEVICE_RATE_LIMIT_UNAVAILABLE'});
    const garbage = rateLimit({limiter: {consume: async () => undefined}, limit: 1, keysOf: () => ['a']});
    expect(await run(garbage)).toMatchObject({status: 429});
    expect(() => rateLimit({keysOf: () => []})).toThrow(/limiter required/);
  });
  it('every key must have room', async () => {
    const seen = [];
    const mw = rateLimit({limiter: {consume: async (k) => { seen.push(k); return {allowed: k !== 'b'}; }}, limit: 1, keysOf: () => ['a', 'b', 'c']});
    expect(await run(mw)).toMatchObject({status: 429});
    expect(seen).toEqual(['a', 'b']);
  });
});

describe('Google attestation revocation list', () => {
  const listing = (entries) => ({ok: true, json: async () => ({entries})});
  it('normalises serials the way the list prints them', () => {
    expect(normalizeSerial('00AB12')).toBe('ab12');
    expect(normalizeSerial('0')).toBe('0');
  });
  it('flags listed serials and caches the list', async () => {
    let calls = 0; let t = 0;
    const checker = createGoogleRevocationChecker({fetchImpl: async () => { calls += 1; return listing({ab12: {status: 'REVOKED'}}); }, now: () => t});
    expect(await checker('00AB12')).toBe(true);
    expect(await checker('FFFF')).toBe(false);
    expect(calls).toBe(1);
    t += 2 * 60 * 60 * 1000;
    await checker('FFFF');
    expect(calls).toBe(2);
  });
  it('fails CLOSED when the list cannot be fetched, uses a recent copy for a short outage, never an old one', async () => {
    let t = 0; let up = true;
    const fetchImpl = async () => { if (!up) throw new Error('offline'); return listing({}); };
    const checker = createGoogleRevocationChecker({fetchImpl, now: () => t});
    await expect(createGoogleRevocationChecker({fetchImpl: async () => { throw new Error('offline'); }})('1')).rejects.toMatchObject({status: 503, code: 'ATTESTATION_STATUS_UNAVAILABLE'});
    await expect(createGoogleRevocationChecker({fetchImpl: async () => ({ok: false})})('1')).rejects.toMatchObject({code: 'ATTESTATION_STATUS_UNAVAILABLE'});
    await expect(createGoogleRevocationChecker({fetchImpl: async () => ({ok: true, json: async () => ({})})})('1')).rejects.toMatchObject({code: 'ATTESTATION_STATUS_UNAVAILABLE'});
    expect(await checker('1')).toBe(false);
    up = false; t += 2 * 60 * 60 * 1000;
    expect(await checker('1')).toBe(false); // 2 h old copy, within the 6 h grace
    t += 5 * 60 * 60 * 1000;
    await expect(checker('1')).rejects.toMatchObject({code: 'ATTESTATION_STATUS_UNAVAILABLE'});
  });
  it('the verifier checks EVERY certificate in the chain, not only the leaf', async () => {
    const leafKey = fx.ec();
    const built = fx.androidChain({challenge: 'c', pkg: 'com.isavecloud.mobile', digestHex: 'ab'.repeat(32), leafKey});
    const {X509Certificate} = crypto;
    const certs = built.chain.map((c) => new X509Certificate(Buffer.from(c, 'base64')));
    const common = {chain: built.chain, challenge: 'c', publicKeyPem: fx.pem(leafKey.publicKey), expectedPackage: 'com.isavecloud.mobile', allowedCertDigests: ['ab'.repeat(32)], roots: [new X509Certificate(built.rootPem)]};
    await expect(verifyAndroidKeyAttestation({...common, isRevoked: async (s) => s === certs[1].serialNumber.toLowerCase()})).rejects.toMatchObject({code: 'ATTESTATION_REVOKED'});
    expect((await verifyAndroidKeyAttestation({...common, isRevoked: async () => false})).appId).toBe('com.isavecloud.mobile');
    await expect(verifyAndroidKeyAttestation({...common, isRevoked: async () => { throw Object.assign(new Error('x'), {code: 'ATTESTATION_STATUS_UNAVAILABLE'}); }})).rejects.toMatchObject({code: 'ATTESTATION_STATUS_UNAVAILABLE'});
  });
});

describe('startup configuration review', () => {
  it('flags an unsafe production setup', () => {
    const problems = r6ConfigProblems({NODE_ENV: 'production'});
    expect(problems.join('|')).toMatch(/R6_AGENT_SIGNING must be "required"/);
    expect(problems.join('|')).toMatch(/no attestation trust anchor/);
  });
  it('flags missing companions of a configured platform and development App Attest in production', () => {
    const problems = r6ConfigProblems({NODE_ENV: 'production', R6_AGENT_SIGNING: 'required', R6_ANDROID_ROOTS_PEM: 'x', R6_APPLE_ROOT_PEM: 'x', R6_IOS_ALLOW_DEVELOPMENT: 'true'}).join('|');
    expect(problems).toMatch(/R6_ANDROID_CERT_DIGESTS/);
    expect(problems).toMatch(/REVOCATION_CHECK/);
    expect(problems).toMatch(/R6_IOS_APP_ID/);
    expect(problems).toMatch(/R6_IOS_ALLOW_DEVELOPMENT/);
  });
  it('accepts a complete setup', () => {
    expect(r6ConfigProblems({NODE_ENV: 'production', R6_AGENT_SIGNING: 'required', R6_ANDROID_ROOTS_PEM: 'x', R6_ANDROID_CERT_DIGESTS: 'ab', R6_ANDROID_REVOCATION_CHECK: 'true', R6_EXTERNAL_PATH_PREFIX: '/isave'})).toEqual([]);
    expect(r6ConfigProblems({R6_AGENT_SIGNING: 'bogus'}).join('|')).toMatch(/unknown value/);
    expect(r6ConfigProblems({R6_EXTERNAL_PATH_PREFIX: 'bad'}).join('|')).toMatch(/PATH_PREFIX/);
  });
});

describe('checkpoint signing key', () => {
  it('loads Ed25519 and ECDSA keys, rejects others, and returns null when unset', () => {
    expect(checkpoints.loadSigningKey({})).toBeNull();
    const ed = crypto.generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'pem'});
    expect(checkpoints.loadSigningKey({R7_CHECKPOINT_PRIVATE_KEY_PEM: ed}).fingerprint).toMatch(/^[a-f0-9]{64}$/);
    const ec = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'}).privateKey.export({type: 'pkcs8', format: 'pem'});
    expect(checkpoints.loadSigningKey({R7_CHECKPOINT_PRIVATE_KEY_PEM: ec})).toBeTruthy();
    const rsa = crypto.generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey.export({type: 'pkcs8', format: 'pem'});
    expect(() => checkpoints.loadSigningKey({R7_CHECKPOINT_PRIVATE_KEY_PEM: rsa})).toThrow(/Ed25519 or ECDSA/);
  });
});
