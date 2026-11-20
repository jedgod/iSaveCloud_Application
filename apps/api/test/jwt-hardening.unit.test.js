const crypto = require('crypto');
const {AuthTokenError, requireAuth, signAccessToken, verifyAccessToken} = require('../src/middleware/auth');

const LEGACY = 'legacy-secret-'.padEnd(48, 'L');
const KEY_A = 'key-a-secret-'.padEnd(48, 'A');
const KEY_B = 'key-b-secret-'.padEnd(48, 'B');
const ENV_KEYS = ['JWT_SECRET', 'AUTH_TOKEN_SECRET', 'JWT_KEYS', 'JWT_ACTIVE_KID', 'JWT_ISSUER', 'JWT_AUDIENCE', 'JWT_REQUIRE_ISS_AUD', 'ACCESS_TOKEN_TTL_SECONDS'];
let saved;

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.JWT_SECRET = LEGACY;
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const sign = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('base64url');
/** Craft a token by hand (what an attacker, or an older deployment, could produce). */
const craft = (claims, secret = LEGACY) => {
  const body = b64({exp: Math.floor(Date.now() / 1000) + 600, ...claims});
  return `${body}.${sign(secret, body)}`;
};
const ring = (keys, active) => {
  process.env.JWT_KEYS = JSON.stringify(keys);
  if (active) process.env.JWT_ACTIVE_KID = active;
  else delete process.env.JWT_ACTIVE_KID;
};
const rejects = token => expect(() => verifyAccessToken(token)).toThrow(AuthTokenError);

describe('legacy single-secret tokens (no deployment change required)', () => {
  it('round-trips and now carries iat/iss/aud', () => {
    const payload = verifyAccessToken(signAccessToken({sub: 'u1', sid: 's1'}));
    expect(payload).toMatchObject({sub: 'u1', sid: 's1', iss: 'isavecloud-api', aud: 'isavecloud-clients'});
    expect(payload.kid).toBeUndefined();
    expect(payload.exp - payload.iat).toBe(900);
  });
  it('honours configured issuer, audience and lifetime', () => {
    process.env.JWT_ISSUER = 'iss-x';
    process.env.JWT_AUDIENCE = 'aud-x';
    process.env.ACCESS_TOKEN_TTL_SECONDS = '60';
    const p = verifyAccessToken(signAccessToken({sub: 'u'}));
    expect(p).toMatchObject({iss: 'iss-x', aud: 'aud-x'});
    expect(p.exp - p.iat).toBe(60);
  });
  it('tokens minted before iss/aud existed still verify until JWT_REQUIRE_ISS_AUD=true', () => {
    const old = craft({sub: 'u1', sid: 's1'});
    expect(verifyAccessToken(old).sub).toBe('u1');
    process.env.JWT_REQUIRE_ISS_AUD = 'true';
    rejects(old);
    expect(verifyAccessToken(signAccessToken({sub: 'u1'})).sub).toBe('u1'); // new tokens satisfy the requirement
  });
});

describe('key ring and rotation drill (sessions survive, retired keys stop working)', () => {
  it('signs with the active key and verifies tokens from every key still in the ring', () => {
    ring({a: KEY_A, b: KEY_B}, 'a');
    const tokenA = signAccessToken({sub: 'u1'});
    expect(verifyAccessToken(tokenA).kid).toBe('a');
    ring({a: KEY_A, b: KEY_B}, 'b');
    const tokenB = signAccessToken({sub: 'u1'});
    expect(verifyAccessToken(tokenB).kid).toBe('b');
    expect(verifyAccessToken(tokenA).sub).toBe('u1'); // old key still trusted during the overlap
  });

  it('full rotation: legacy -> add key -> activate -> retire the old key', () => {
    const legacyToken = signAccessToken({sub: 'u1'}); // minted before any ring existed
    ring({a: KEY_A}, 'a'); // step 1+2: ring present, legacy secret still configured as fallback
    expect(verifyAccessToken(legacyToken).sub).toBe('u1');
    const tokenA = signAccessToken({sub: 'u1'});
    ring({a: KEY_A, b: KEY_B}, 'b'); // step 3: new key active, both trusted
    expect(verifyAccessToken(tokenA).sub).toBe('u1');
    ring({b: KEY_B}, 'b'); // step 4: retire A
    rejects(tokenA);
    expect(verifyAccessToken(signAccessToken({sub: 'u1'})).kid).toBe('b');
    delete process.env.JWT_SECRET; // finally retire the legacy secret
    rejects(legacyToken);
    expect(verifyAccessToken(signAccessToken({sub: 'u1'})).sub).toBe('u1');
  });

  it('refuses to sign with a missing or short active key', () => {
    ring({a: 'short'}, 'a');
    expect(() => signAccessToken({sub: 'u'})).toThrow(/at least 32/);
    ring({a: KEY_A}, 'missing');
    expect(() => signAccessToken({sub: 'u'})).toThrow(/at least 32/);
    process.env.JWT_KEYS = '{not json';
    process.env.JWT_ACTIVE_KID = 'a';
    expect(() => signAccessToken({sub: 'u'})).toThrow(/JWT_KEYS/);
  });
});

describe('negative cases: every one of these must be rejected', () => {
  beforeEach(() => ring({a: KEY_A, b: KEY_B}, 'a'));

  it('malformed tokens', () => {
    for (const token of [undefined, null, '', 'x', 'a.b.c', '.', 'a.', '.b', '!!!.!!!', `${b64([])}.sig`, `${b64('str')}.sig`, `${b64(null)}.sig`]) rejects(token);
  });
  it('tampered payload (claims changed after signing) and tampered signature', () => {
    const token = signAccessToken({sub: 'u1', role: 'USER'});
    const [body, signature] = token.split('.');
    const forgedBody = b64({...JSON.parse(Buffer.from(body, 'base64url')), sub: 'admin'});
    rejects(`${forgedBody}.${signature}`);
    rejects(`${body}.${signature.slice(0, -2)}AA`);
    rejects(`${body}.`);
  });
  it('unknown, non-string, oversized and prototype-pollution key ids', () => {
    for (const kid of ['nope', 123, {a: 1}, ['a'], 'x'.repeat(65), '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      rejects(craft({sub: 'u', kid}, KEY_A));
    }
  });
  it('a token signed with one key but claiming another key id', () => {
    rejects(craft({sub: 'u', kid: 'b'}, KEY_A));
    rejects(craft({sub: 'u', kid: 'a'}, KEY_B));
  });
  it('ring-signed token with the kid stripped is not accepted via the legacy secret', () => {
    rejects(craft({sub: 'u'}, KEY_A));
    rejects(craft({sub: 'u'}, KEY_B));
  });
  it('a ring key shorter than 32 characters is never used to verify', () => {
    ring({a: KEY_A, weak: 'weak'}, 'a');
    rejects(craft({sub: 'u', kid: 'weak'}, 'weak'));
  });
  it('expired, missing or non-numeric exp', () => {
    const now = Math.floor(Date.now() / 1000);
    rejects(craft({sub: 'u', kid: 'a', exp: now - 1}, KEY_A));
    rejects(craft({sub: 'u', kid: 'a', exp: now}, KEY_A));
    for (const exp of ['9999999999', null, undefined, NaN]) {
      const body = b64({sub: 'u', kid: 'a', exp});
      rejects(`${body}.${sign(KEY_A, body)}`);
    }
  });
  it('not-yet-valid (nbf) and issued-in-the-future (iat) beyond the 60 s skew; within skew is accepted', () => {
    const now = Math.floor(Date.now() / 1000);
    rejects(craft({sub: 'u', kid: 'a', nbf: now + 120}, KEY_A));
    rejects(craft({sub: 'u', kid: 'a', iat: now + 120}, KEY_A));
    expect(verifyAccessToken(craft({sub: 'u', kid: 'a', nbf: now + 30, iat: now + 30}, KEY_A)).sub).toBe('u');
  });
  it('wrong or mismatched issuer / audience', () => {
    rejects(craft({sub: 'u', kid: 'a', iss: 'someone-else'}, KEY_A));
    rejects(craft({sub: 'u', kid: 'a', aud: 'other-service'}, KEY_A));
    rejects(craft({sub: 'u', kid: 'a', aud: ['x', 'y']}, KEY_A));
    expect(verifyAccessToken(craft({sub: 'u', kid: 'a', aud: ['x', 'isavecloud-clients']}, KEY_A)).sub).toBe('u');
  });
  it('a token for another environment (different issuer/audience configuration) is rejected', () => {
    process.env.JWT_ISSUER = 'prod-api';
    process.env.JWT_AUDIENCE = 'prod-clients';
    const prodToken = signAccessToken({sub: 'u'});
    process.env.JWT_ISSUER = 'staging-api';
    process.env.JWT_AUDIENCE = 'staging-clients';
    rejects(prodToken);
  });
  it('with no usable secret at all, verification fails closed', () => {
    const token = signAccessToken({sub: 'u'});
    delete process.env.JWT_KEYS;
    delete process.env.JWT_ACTIVE_KID;
    delete process.env.JWT_SECRET;
    rejects(token);
    rejects(craft({sub: 'u'}, ''));
  });
});

describe('requireAuth error responses do not leak configuration', () => {
  const run = async header => {
    const res = {statusCode: 0, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }};
    await requireAuth({headers: header ? {authorization: header} : {}}, res, () => { throw new Error('next() must not be called'); });
    return res;
  };

  it('missing and malformed credentials get fixed, generic bodies', async () => {
    expect((await run(null)).body).toEqual({error: 'Missing token'});
    const bad = await run('Bearer garbage');
    expect(bad.statusCode).toBe(401);
    expect(bad.body).toEqual({error: 'Invalid token'});
  });

  it('an expired token says so; a server misconfiguration is not disclosed', async () => {
    process.env.ACCESS_TOKEN_TTL_SECONDS = '-10';
    const expired = signAccessToken({sub: 'u'});
    expect((await run(`Bearer ${expired}`)).body).toEqual({error: 'Token expired'});

    delete process.env.JWT_SECRET; // misconfiguration while a legacy-format token arrives
    const res = await run(`Bearer ${craft({sub: 'u'})}`);
    expect(res.statusCode).toBe(401);
    expect(JSON.stringify(res.body)).not.toMatch(/JWT_SECRET|required|secret/i);
  });
});
