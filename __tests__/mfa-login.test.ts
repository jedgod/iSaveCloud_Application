import {isPlausibleMfaCode, MfaRequiredError, normalizeMfaCode, readMfaChallenge} from '../apps/web/lib/mfa-login';

describe('web MFA sign-in helpers', () => {
  test('recognizes the API "second factor required" answer', () => {
    const challenge = readMfaChallenge({requiresMfa: true, challengeToken: 'tok', challengeExpiresInSeconds: 120, allowedMethods: ['TOTP', 'RECOVERY_CODE']});
    expect(challenge).toEqual({challengeToken: 'tok', expiresInSeconds: 120, allowedMethods: ['TOTP', 'RECOVERY_CODE']});
  });

  test('a normal session or a malformed answer is not a challenge', () => {
    expect(readMfaChallenge({accessToken: 'a', refreshToken: 'r', user: {}})).toBeNull();
    expect(readMfaChallenge({requiresMfa: true})).toBeNull(); // no token: never invent one
    expect(readMfaChallenge({requiresMfa: 'true', challengeToken: 'x'})).toBeNull();
    expect(readMfaChallenge(null)).toBeNull();
    expect(readMfaChallenge('requiresMfa')).toBeNull();
  });

  test('defaults when optional fields are absent or hostile', () => {
    expect(readMfaChallenge({requiresMfa: true, challengeToken: 't', allowedMethods: 'nope', challengeExpiresInSeconds: -5})).toEqual({challengeToken: 't', expiresInSeconds: 300, allowedMethods: []});
  });

  test('authenticator codes are sent as 6 digits, recovery codes keep their shape', () => {
    expect(normalizeMfaCode(' 123 456 ')).toBe('123456');
    expect(normalizeMfaCode('123-456')).toBe('123456');
    expect(normalizeMfaCode('abcd-ef12-gh34')).toBe('ABCD-EF12-GH34');
  });

  test('implausible input is rejected before any request is made', () => {
    expect(isPlausibleMfaCode('123456')).toBe(true);
    expect(isPlausibleMfaCode('ABCD-EF12-GH34')).toBe(true);
    expect(isPlausibleMfaCode('')).toBe(false);
    expect(isPlausibleMfaCode('12345')).toBe(false);
    expect(isPlausibleMfaCode('1234567')).toBe(false);
    expect(isPlausibleMfaCode('<script>')).toBe(false);
  });

  test('MfaRequiredError carries the challenge and no password', () => {
    const challenge = {challengeToken: 't', expiresInSeconds: 300, allowedMethods: ['TOTP']};
    const error = new MfaRequiredError(challenge);
    expect(error.challenge).toBe(challenge);
    expect(JSON.stringify(error)).not.toMatch(/password/i);
  });
});
