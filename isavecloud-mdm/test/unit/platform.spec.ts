import {createHmac} from 'crypto';
import {UnauthorizedException} from '@nestjs/common';
import {verifyAccessToken} from '../../src/platform/platform-auth';
import {configProblems} from '../../src/config/production-config';
import {signBridgeRequest} from '../../src/platform/platform-bridge.client';
import {classifyApns} from '../../src/mdm/apple/apns.client';
import {DefaultSecretProvider} from '../../src/common/secrets/secret-provider';
import {SecretCipher} from '../../src/common/crypto/secret-cipher';
import {chainHash, redact} from '../../src/common/audit.service';

const secret = 'x'.repeat(40);
const token = (payload: object, key = secret) => {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
};
const future = Math.floor(Date.now() / 1000) + 600;

describe('access token verification (same format as the iSaveCloud API)', () => {
  it('accepts a valid token', () => {
    expect(verifyAccessToken(token({sub: 'u1', sid: 's1', exp: future}), secret)).toMatchObject({sub: 'u1', sid: 's1'});
  });
  it.each([
    ['wrong secret', token({sub: 'u1', exp: future}, 'y'.repeat(40))],
    ['expired', token({sub: 'u1', exp: Math.floor(Date.now() / 1000) - 5})],
    ['no subject', token({exp: future})],
    ['no expiry', token({sub: 'u1'})],
    ['not two parts', 'abc'],
    ['empty', ''],
    ['tampered payload', `${Buffer.from(JSON.stringify({sub: 'admin', exp: future})).toString('base64url')}.${token({sub: 'u1', exp: future}).split('.')[1]}`],
  ])('rejects %s', (_name, value) => {
    expect(() => verifyAccessToken(value, secret)).toThrow(UnauthorizedException);
  });
});

describe('production configuration fails closed', () => {
  const good = {
    NODE_ENV: 'production', DATABASE_URL: 'postgres://x', MDM_METRICS_TOKEN: 'm'.repeat(40), JWT_SECRET: 'j'.repeat(40), PUBLIC_MDM_BASE_URL: 'https://mdm.example.com', APP_BASE_URL: 'https://app.example.com',
    MDM_DATA_KEY_REF: 'gcp-secret://projects/p/secrets/k/versions/1', PLATFORM_INTERNAL_API_URL: 'https://api.example.com', PLATFORM_SERVICE_TOKEN_SECRET_REF: 'gcp-secret://projects/p/secrets/s/versions/1', REDIS_URL: 'redis://r',
  } as NodeJS.ProcessEnv;
  it('is satisfied by a complete configuration and ignores development', () => {
    expect(configProblems(good)).toEqual([]);
    expect(configProblems({NODE_ENV: 'development'})).toEqual([]);
  });
  it('names every problem at once', () => {
    const problems = configProblems({NODE_ENV: 'production', ALLOW_DEV_AUTH: 'true', PUBLIC_MDM_BASE_URL: 'http://insecure', MDM_DATA_KEY_REF: 'env://KEY', JWT_SECRET: 'short'});
    const text = problems.join('\n');
    expect(text).toMatch(/DATABASE_URL/);
    expect(text).toMatch(/at least 32/);
    expect(text).toMatch(/https:\/\//);
    expect(text).toMatch(/KMS-protected/);
    expect(text).toMatch(/REDIS_URL/);
    expect(text).toMatch(/ALLOW_DEV_AUTH/);
  });
  it('requires an authenticated metrics endpoint in production', () => {
    const {MDM_METRICS_TOKEN: _omitted, ...withoutToken} = good;
    expect(configProblems(withoutToken as NodeJS.ProcessEnv).join()).toMatch(/MDM_METRICS_TOKEN is required/);
    expect(configProblems({...good, MDM_METRICS_TOKEN: 'short'}).join()).toMatch(/MDM_METRICS_TOKEN must be at least 32/);
  });
  it('requires Pub/Sub push auth settings once Android is configured', () => {
    expect(configProblems({...good, ANDROID_SERVICE_ACCOUNT_SECRET_REF: 'x'}).join()).toMatch(/PUBSUB_PUSH_AUDIENCE/);
  });
});

describe('platform bridge signing', () => {
  it('signs timestamp + nonce + body digest and is deterministic for the same inputs', () => {
    const a = signBridgeRequest('s'.repeat(32), '{"a":1}', 1000, 'ab'.repeat(8));
    const b = signBridgeRequest('s'.repeat(32), '{"a":1}', 1000, 'ab'.repeat(8));
    expect(a).toEqual(b);
    expect(signBridgeRequest('s'.repeat(32), '{"a":2}', 1000, 'ab'.repeat(8))['x-mdm-signature']).not.toBe(a['x-mdm-signature']);
    expect(signBridgeRequest('t'.repeat(32), '{"a":1}', 1000, 'ab'.repeat(8))['x-mdm-signature']).not.toBe(a['x-mdm-signature']);
    expect(signBridgeRequest('s'.repeat(32), '{"a":1}', 1001, 'ab'.repeat(8))['x-mdm-signature']).not.toBe(a['x-mdm-signature']);
  });
});

describe('APNs outcome classification', () => {
  it('only a 200 is accepted, and acceptance is not command success', () => {
    expect(classifyApns({status: 200})).toBe('accepted');
    expect(classifyApns({status: 410, reason: 'Unregistered'})).toBe('device_gone');
    expect(classifyApns({status: 400, reason: 'BadDeviceToken'})).toBe('device_gone');
    expect(classifyApns({status: 429})).toBe('retry');
    expect(classifyApns({status: 503})).toBe('retry');
    expect(classifyApns({status: 403, reason: 'InvalidProviderToken'})).toBe('rejected');
  });
});

describe('secrets and envelope encryption', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.TEST_DATA_KEY = key;
    process.env.MDM_DATA_KEY_REF = 'env://TEST_DATA_KEY';
    delete process.env.MDM_DATA_KEY_REF_PREVIOUS;
  });
  const cipher = () => new SecretCipher(new DefaultSecretProvider());

  it('round-trips and never repeats a ciphertext', async () => {
    const c = cipher();
    const a = await c.encrypt('push-magic-123');
    const b = await c.encrypt('push-magic-123');
    expect(a).not.toBe(b);
    expect(a).not.toContain('push-magic');
    expect(await c.decrypt(a)).toBe('push-magic-123');
  });
  it('detects tampering', async () => {
    const c = cipher();
    const parts = (await c.encrypt('secret')).split('.');
    parts[3] = Buffer.from('evil-bytes').toString('base64url');
    await expect(c.decrypt(parts.join('.'))).rejects.toThrow();
  });
  it('keeps old rows readable during key rotation', async () => {
    const old = await cipher().encrypt('before-rotation');
    process.env.TEST_NEW_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.MDM_DATA_KEY_REF = 'env://TEST_NEW_KEY';
    process.env.MDM_DATA_KEY_REF_PREVIOUS = 'env://TEST_DATA_KEY';
    const rotated = cipher();
    expect(await rotated.decrypt(old)).toBe('before-rotation');
    expect(await rotated.decrypt(await rotated.encrypt('after'))).toBe('after');
  });
  it('refuses a key of the wrong size and an unconfigured key', async () => {
    process.env.TEST_SHORT = 'c2hvcnQ=';
    process.env.MDM_DATA_KEY_REF = 'env://TEST_SHORT';
    await expect(cipher().encrypt('x')).rejects.toThrow('32 bytes');
    delete process.env.MDM_DATA_KEY_REF;
    await expect(cipher().encrypt('x')).rejects.toThrow('not configured');
  });
  it('refuses env:// secrets in production and unknown schemes, without echoing the reference', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.MDM_ALLOW_ENV_SECRETS;
    const provider = new DefaultSecretProvider();
    await expect(provider.resolve('env://TEST_DATA_KEY')).rejects.toThrow('not allowed in production');
    await expect(provider.resolve('ftp://evil/secret-path')).rejects.toThrow(/Unsupported secret reference scheme$/);
    process.env.NODE_ENV = 'test';
  });
  it('resolves gcp-secret:// and the secret-manager:// alias through the fetcher', async () => {
    const calls: string[] = [];
    process.env.MDM_SECRET_MANAGER_PROJECT = 'proj';
    const provider = new DefaultSecretProvider(async resource => (calls.push(resource), Buffer.from('v')));
    await provider.resolve('gcp-secret://projects/p/secrets/s/versions/2');
    await provider.resolve('secret-manager://isavecloud/apple/apns-cert');
    expect(calls).toEqual(['projects/p/secrets/s/versions/2', 'projects/proj/secrets/isavecloud-apple-apns-cert/versions/latest']);
  });
});

describe('audit integrity helpers', () => {
  it('redacts credential-like keys at any depth and never throws on cycles of depth', () => {
    const out = redact({a: 1, apnsToken: 'T', nested: {pushMagic: 'M', ok: 'fine', deeper: {Authorization: 'Bearer x'}}, list: [{secretValue: 's'}]}) as Record<string, any>;
    expect(out.apnsToken).toBe('[redacted]');
    expect(out.nested.pushMagic).toBe('[redacted]');
    expect(out.nested.ok).toBe('fine');
    expect(out.nested.deeper.Authorization).toBe('[redacted]');
    expect(out.list[0].secretValue).toBe('[redacted]');
  });
  it('chains hashes so that any change breaks every later link', () => {
    const e1 = {action: 'a', n: 1};
    const h1 = chainHash(null, e1);
    const h2 = chainHash(h1, {action: 'b'});
    expect(chainHash(null, {action: 'a', n: 2})).not.toBe(h1);
    expect(chainHash(chainHash(null, {action: 'a', n: 2}), {action: 'b'})).not.toBe(h2);
    expect(chainHash(h1, {b: 1, a: 2})).toBe(chainHash(h1, {a: 2, b: 1})); // canonical key order
  });
});
