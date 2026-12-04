import {
  absorbSessionResponse,
  canRefresh,
  cookieLogoutRequest,
  csrf,
  isCookieSessionMode,
  refreshBody,
  sessionFromRefresh,
  sessionRequestInit,
} from '../apps/mobile/iSaveCloudApp/src/security/webSessionMode';
import type {AuthSession} from '../apps/mobile/iSaveCloudApp/src/features/auth/types';

const session = (extra: Partial<AuthSession> = {}): AuthSession => ({
  token: 'a', accessToken: 'a', sessionId: 's1', userId: 'u1', role: 'user',
  user: {id: 'u1', name: 'N', email: 'n@example.com', role: 'user'}, ...extra,
});

beforeEach(() => csrf.clear());

describe('cookie session mode selection', () => {
  test('only the browser build, and it can be switched off', () => {
    expect(isCookieSessionMode('web', true, undefined)).toBe(true);
    expect(isCookieSessionMode('web', true, 'false')).toBe(false);
    expect(isCookieSessionMode('web', false, undefined)).toBe(false); // no window (SSR)
    expect(isCookieSessionMode('ios', true, undefined)).toBe(false);
    expect(isCookieSessionMode('android', true, undefined)).toBe(false);
  });
});

describe('requests', () => {
  test('cookie mode sends credentials and the mode header; native adds nothing', () => {
    expect(sessionRequestInit(true)).toEqual({credentials: 'include', headers: {'X-Session-Mode': 'cookie'}});
    expect(sessionRequestInit(false)).toEqual({headers: {}});
  });

  test('refresh sends NO tokens in cookie mode (the HttpOnly cookie is the credential) and the stored tokens natively', () => {
    expect(refreshBody(true, session({refreshToken: 'x'.repeat(30)}))).toEqual({});
    expect(refreshBody(false, session({refreshToken: 'r'.repeat(30)}))).toEqual({sessionId: 's1', refreshToken: 'r'.repeat(30)});
  });

  test('canRefresh: cookie mode can always try; native needs a stored refresh token and session', () => {
    expect(canRefresh(true, null)).toBe(true);
    expect(canRefresh(false, null)).toBe(false);
    expect(canRefresh(false, session())).toBe(false);
    expect(canRefresh(false, session({refreshToken: 'r'.repeat(30)}))).toBe(true);
  });
});

describe('refresh response handling', () => {
  const next = {accessToken: 'b', sessionId: 's1', accessTokenExpiresAt: 'soon', user: {id: 'u1', email: 'n@example.com'}};

  test('cookie mode keeps the access token only and never keeps a refresh token', () => {
    const result = sessionFromRefresh(true, null, next);
    expect(result?.accessToken).toBe('b');
    expect(result && 'refreshToken' in result).toBe(false);
    // even if a (misbehaving) server put a refresh token in the body, page memory does not keep it
    const leaked = sessionFromRefresh(true, session({refreshToken: 'old'}), {...next, refreshToken: 'LEAK'.repeat(10)});
    expect(leaked && 'refreshToken' in leaked).toBe(false);
    expect(JSON.stringify(leaked)).not.toContain('LEAK');
  });

  test('native mode still requires and keeps the rotated refresh token', () => {
    expect(sessionFromRefresh(false, session(), next)).toBeNull(); // no refresh token in response: invalid
    expect(sessionFromRefresh(false, session(), {...next, refreshToken: 'n'.repeat(30)})?.refreshToken).toBe('n'.repeat(30));
  });

  test('rejects a response without an access token or user', () => {
    expect(sessionFromRefresh(true, null, {sessionId: 's'})).toBeNull();
    expect(sessionFromRefresh(true, null, {accessToken: 'b'})).toBeNull();
  });
});

describe('csrf token', () => {
  test('captured only in cookie mode and used for logout', () => {
    absorbSessionResponse(false, {csrfToken: 'nope'});
    expect(csrf.get()).toBeNull();
    absorbSessionResponse(true, {csrfToken: 'tok'});
    expect(cookieLogoutRequest()).toEqual({path: '/auth/web/logout', headers: {'X-CSRF-Token': 'tok'}});
  });

  test('ignores non-string values and cleans up', () => {
    absorbSessionResponse(true, {csrfToken: 42});
    absorbSessionResponse(true, undefined);
    expect(csrf.get()).toBeNull();
    csrf.set('x');
    csrf.clear();
    expect(csrf.get()).toBeNull();
  });
});
