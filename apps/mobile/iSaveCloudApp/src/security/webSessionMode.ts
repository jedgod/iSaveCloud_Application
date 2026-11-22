// Expo web session mode: the refresh token lives only in an HttpOnly cookie set by the API (see apps/api/src/middleware/cookie-session.js).
// This module is pure (no react-native imports) so it can be unit tested. Page JavaScript only ever holds the short-lived access
// token and a CSRF token, both in memory.
import type {AuthSession} from '../features/auth/types';

export type SessionRequestMode = {cookieMode: boolean};

let csrfToken: string | null = null;

/** Cookie mode applies to the browser build only (native keeps the OS secure store), unless explicitly disabled. */
export function isCookieSessionMode(platformOs: string, hasWindow: boolean, flag: string | undefined = process.env.EXPO_PUBLIC_WEB_COOKIE_SESSION): boolean {
  return platformOs === 'web' && hasWindow && String(flag ?? 'true').toLowerCase() !== 'false';
}

export const csrf = {
  get: () => csrfToken,
  set(value: unknown) {
    if (typeof value === 'string' && value) csrfToken = value;
  },
  clear() {
    csrfToken = null;
  },
};

/** Extra fetch options and headers for a request in cookie mode. Nothing is added otherwise. */
export function sessionRequestInit(cookieMode: boolean): {credentials?: 'include'; headers: Record<string, string>} {
  return cookieMode ? {credentials: 'include', headers: {'X-Session-Mode': 'cookie'}} : {headers: {}};
}

/** Remembers the CSRF token the API sent with a login/refresh response. */
export function absorbSessionResponse(cookieMode: boolean, data: unknown) {
  if (cookieMode && data && typeof data === 'object') csrf.set((data as {csrfToken?: unknown}).csrfToken);
}

/** A refresh is possible when a refresh token is stored (native) or, in cookie mode, when a session exists / is being restored. */
export function canRefresh(cookieMode: boolean, stored: Pick<AuthSession, 'refreshToken' | 'sessionId'> | null | undefined): boolean {
  return cookieMode ? true : Boolean(stored?.refreshToken && stored?.sessionId);
}

/** Body for POST /auth/refresh: in cookie mode NOTHING is sent (the cookie is the credential); native sends its stored tokens. */
export function refreshBody(cookieMode: boolean, stored: Pick<AuthSession, 'refreshToken' | 'sessionId'> | null | undefined): Record<string, string> {
  return cookieMode ? {} : {sessionId: String(stored?.sessionId || ''), refreshToken: String(stored?.refreshToken || '')};
}

/**
 * Builds the in-memory session from a refresh response. In cookie mode the response never contains a refresh token; if a
 * refresh token ever appears in a cookie-mode body it is dropped rather than kept in page memory.
 */
export function sessionFromRefresh(cookieMode: boolean, current: AuthSession | null, next: Record<string, unknown>): AuthSession | null {
  const accessToken = String(next.accessToken || next.token || '');
  if (!accessToken) return null;
  const user = (next.user || current?.user) as AuthSession['user'] | undefined;
  if (!user?.email) return null;
  const sessionId = String(next.sessionId || current?.sessionId || '');
  const base: AuthSession = {
    ...(current ?? ({} as AuthSession)),
    token: accessToken,
    accessToken,
    sessionId,
    userId: String(current?.userId || user.id || ''),
    role: String(current?.role || user.role || 'user'),
    user: {...(current?.user ?? {}), ...user},
    accessTokenExpiresAt: next.accessTokenExpiresAt ? String(next.accessTokenExpiresAt) : undefined,
    refreshTokenExpiresAt: next.refreshTokenExpiresAt ? String(next.refreshTokenExpiresAt) : undefined,
  };
  if (cookieMode) {
    delete base.refreshToken;
    return base;
  }
  const refreshToken = String(next.refreshToken || '');
  return refreshToken ? {...base, refreshToken} : null;
}

/** Request for cookie-mode logout (server revokes the session and clears the cookie; needs the CSRF token). */
export function cookieLogoutRequest(): {path: string; headers: Record<string, string>} {
  const token = csrf.get();
  return {path: '/auth/web/logout', headers: token ? {'X-CSRF-Token': token} : {}};
}
