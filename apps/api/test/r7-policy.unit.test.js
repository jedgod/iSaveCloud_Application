const { evaluate, CLOCK_SKEW_MS } = require('../src/r7/policy.cjs');
const { scoreRisk, deviceSignals, combine } = require('../src/r7/risk.cjs');
const { stable, sha256, safeHexEqual } = require('../src/r7/util.cjs');
const { cleanPayload } = require('../src/r7/commands.cjs');

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const actor = { id: 'u1', currentDeviceId: 'd0' };
const device = { device_id: 'd1', owner_id: 'u1', state: 'verified', r6_key_id: 'k1', attested_at: iso(now), last_verified_at: iso(now), risk_score: 0 };
const stepUp = { verifiedAt: iso(now), method: 'mfa' };
const ev = (over = {}) => evaluate({ actor, device, action: 'LOCK_DEVICE', stepUp, now, ...over });

describe('R7 policy and clock difference between the database and this process', () => {
  // The database writes attested_at / last_verified_at / the MFA time; this process judges them. A value written a moment ago is often a millisecond
  // "in the future" here (observed in ~40% of immediate round trips on one machine), which used to deny a legitimate owner at random.
  const freshAt = (ms) => ({ device: { ...device, attested_at: iso(now + ms), last_verified_at: iso(now + ms) } });
  it('accepts a timestamp that is only slightly ahead of this clock', () => {
    expect(ev(freshAt(1)).allow).toBe(true);
    expect(ev(freshAt(CLOCK_SKEW_MS)).allow).toBe(true);
    expect(ev({ stepUp: { verifiedAt: iso(now + 1), method: 'mfa' } }).allow).toBe(true);
    expect(ev({ stepUp: { verifiedAt: iso(now + CLOCK_SKEW_MS), method: 'mfa' } }).allow).toBe(true);
  });
  it('still refuses a timestamp from the future beyond the tolerance', () => {
    expect(ev(freshAt(CLOCK_SKEW_MS + 1)).code).toBe('ATTESTATION_STALE');
    expect(ev(freshAt(24 * 3600 * 1000)).code).toBe('ATTESTATION_STALE');
    expect(ev({ stepUp: { verifiedAt: iso(now + CLOCK_SKEW_MS + 1), method: 'mfa' } }).code).toBe('MFA_STEP_UP_REQUIRED');
  });
  it('does not stretch the freshness windows', () => {
    expect(ev({ device: { ...device, attested_at: iso(now - 24 * 3600 * 1000 - 1), last_verified_at: null } }).code).toBe('ATTESTATION_STALE');
    expect(ev({ stepUp: { verifiedAt: iso(now - 5 * 60 * 1000 - 1), method: 'mfa' } }).code).toBe('MFA_STEP_UP_REQUIRED');
  });
});

describe('R7 command policy', () => {
  it('allows a verified owner with MFA step-up from another device', () => expect(ev().allow).toBe(true));
  it.each([
    ['another owner', { actor: { ...actor, id: 'u2' } }, 'OWNER_REQUIRED'],
    ['no device record', { device: undefined }, 'OWNER_REQUIRED'],
    ['a suspended account', { actor: { ...actor, suspended: true } }, 'ACCOUNT_RESTRICTED'],
    ['an unsupported action', { action: 'WIPE_DEVICE' }, 'ACTION_UNSUPPORTED'],
    ['an ownership dispute', { disputed: true }, 'OWNERSHIP_DISPUTED'],
    ['an unverified device', { device: { ...device, state: 'unverified' } }, 'ATTESTATION_REQUIRED'],
    ['a revoked device', { device: { ...device, state: 'revoked' } }, 'ATTESTATION_REQUIRED'],
    ['a device with no bound key', { device: { ...device, r6_key_id: null } }, 'ATTESTATION_REQUIRED'],
    ['stale attestation', { device: { ...device, attested_at: '2020-01-01', last_verified_at: null } }, 'ATTESTATION_STALE'],
    ['no step-up', { stepUp: undefined }, 'MFA_STEP_UP_REQUIRED'],
    ['a password-only step-up', { stepUp: { ...stepUp, method: 'password-only' } }, 'MFA_STEP_UP_REQUIRED'],
    ['an expired step-up', { stepUp: { ...stepUp, verifiedAt: iso(now - 6 * 60000) } }, 'MFA_STEP_UP_REQUIRED'],
    ['locking the phone you are holding', { actor: { ...actor, currentDeviceId: 'd1' } }, 'SAME_DEVICE_RESTRICTED'],
    ['a high-risk device', { device: { ...device, risk_score: 80 } }, 'HIGH_RISK_REVIEW'],
  ])('denies %s', (_name, over, code) => {
    const decision = ev(over);
    expect(decision).toEqual({ allow: false, code });
  });

  it('requesting a location needs no MFA, is allowed on a high-risk device, and works from the same device', () => {
    const loc = (over = {}) => evaluate({ actor, device, action: 'REQUEST_LOCATION', now, ...over });
    expect(loc().allow).toBe(true);
    expect(loc({ device: { ...device, risk_score: 95 } }).allow).toBe(true);
    expect(loc({ actor: { ...actor, currentDeviceId: 'd1' } }).allow).toBe(true);
  });

  it('trust stays fresh while the device keeps proving key possession, and goes stale when it falls silent', () => {
    const old = iso(now - 3 * 24 * 3600 * 1000);
    expect(ev({ device: { ...device, attested_at: old, last_verified_at: iso(now - 3600000) } }).allow).toBe(true);
    expect(ev({ device: { ...device, attested_at: old, last_verified_at: iso(now - 25 * 3600000) } }).code).toBe('ATTESTATION_STALE');
  });

  it('stopping Lost Mode needs MFA but is allowed from the recovered phone itself', () => {
    const stop = (over = {}) => evaluate({ actor: { ...actor, currentDeviceId: 'd1' }, device, action: 'STOP_LOST_MODE', stepUp, now, ...over });
    expect(stop().allow).toBe(true);
    expect(stop({ stepUp: undefined }).code).toBe('MFA_STEP_UP_REQUIRED');
  });
});

describe('R7 deterministic risk', () => {
  it('scores weighted signals and caps at 100', () => {
    expect(scoreRisk({ keyRevoked: true }).level).toBe('critical');
    expect(scoreRisk({ simChanged: true, rootReported: true })).toMatchObject({ score: 55, level: 'high' });
    expect(scoreRisk({ attestationFailed: true, keyRevoked: true, agentReplay: true }).score).toBe(100);
    expect(scoreRisk({ simChanged: 'yes' }).score).toBe(0); // only a literal true counts
    expect(scoreRisk().level).toBe('low');
  });
  it('a device may only assert signals about itself, never server-only facts', () => {
    expect(deviceSignals({ rootReported: true, simChanged: true, keyRevoked: true, agentReplay: true, attestationFailed: true, __proto__: { x: 1 } })).toEqual({ simChanged: true, rootReported: true });
    expect(deviceSignals(null)).toEqual({});
  });
  it('a device cannot wipe its own risk by reporting nothing; score decays 10 points an hour', () => {
    expect(combine(70, 0, 0)).toBe(70);
    expect(combine(70, 2 * 3600000, 0)).toBe(50);
    expect(combine(5, 10 * 3600000, 0)).toBe(0);
    expect(combine(30, 0, 30)).toBe(30); // repeating the same report does not climb
  });
  it('server-observed events add up, capped at 100', () => {
    expect(combine(70, 0, 70, { additive: true })).toBe(100);
    expect(combine(10, 0, 70, { additive: true })).toBe(80);
  });
});

describe('R7 helpers', () => {
  it('canonical JSON is key-order independent and hashes consistently', () => {
    expect(stable({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(stable({ a: [2, { c: 2, d: 1 }], b: 1 }));
    expect(sha256({ a: 1, b: 2 })).toBe(sha256({ b: 2, a: 1 }));
    expect(safeHexEqual(sha256('x'), sha256('x'))).toBe(true);
    expect(safeHexEqual(sha256('x'), sha256('y'))).toBe(false);
    expect(safeHexEqual('zz', 'zz')).toBe(false);
  });
  it('command payloads are whitelisted per action and bounded', () => {
    expect(cleanPayload('LOCK_DEVICE', undefined)).toEqual({});
    expect(cleanPayload('ENABLE_LOST_MODE', { message: 'Call me', callbackNumber: '+15550100' })).toEqual({ message: 'Call me', callbackNumber: '+15550100' });
    for (const bad of [{ script: 'x' }, { message: 'x'.repeat(201) }, { message: 5 }, [], 'str']) {
      expect(() => cleanPayload('ENABLE_LOST_MODE', bad)).toThrow(expect.objectContaining({ status: 400 }));
    }
    expect(() => cleanPayload('LOCK_DEVICE', { message: 'x' })).toThrow(expect.objectContaining({ status: 400 }));
  });
});
