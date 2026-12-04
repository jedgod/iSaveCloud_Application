/**
 * CSRF / cross-origin mutation guard for the Next.js BFF.
 *
 * The Express API authenticates with bearer tokens, so the CSRF boundary is this proxy: it turns an ambient
 * httpOnly cookie into a bearer token. A request is only dangerous when it rides on that ambient cookie.
 *
 * Rules for state-changing methods (anything except GET/HEAD/OPTIONS):
 *  1. `Origin` present  -> must be on an explicit allowlist ("null" and unknown origins are rejected).
 *  2. `Origin` absent, `Sec-Fetch-Site` present -> only `same-origin` is accepted (`same-site`, `cross-site`
 *     and `none` are rejected: a sibling subdomain is not trusted).
 *  3. Neither header (non-browser client or very old browser):
 *       - explicit `Authorization` header  -> accepted (no ambient credential to abuse; e.g. mobile/native clients)
 *       - relies on the session cookie     -> REJECTED
 *       - no credential at all             -> accepted (nothing to ride on, e.g. first login)
 *
 * This is the Origin + Fetch-Metadata defence recommended by OWASP for cookie-authenticated apps with
 * SameSite cookies. A synchroniser/double-submit token is only worth adding if it is bound to the session; it is
 * intentionally not added here so existing clients are not broken.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type MutationGuardInput = {
  method: string;
  origin: string | null;
  secFetchSite: string | null;
  hasAuthorizationHeader: boolean;
  hasSessionCookie: boolean;
  allowedOrigins: ReadonlySet<string>;
};

export type MutationGuardResult = {ok: true} | {ok: false; reason: string};

export function checkMutationRequest(input: MutationGuardInput): MutationGuardResult {
  if (SAFE_METHODS.has(input.method.toUpperCase())) {
    return {ok: true};
  }

  if (input.origin !== null && input.origin !== '') {
    return input.allowedOrigins.has(input.origin)
      ? {ok: true}
      : {ok: false, reason: 'origin_not_allowed'};
  }

  if (input.secFetchSite !== null && input.secFetchSite !== '') {
    return input.secFetchSite.toLowerCase() === 'same-origin'
      ? {ok: true}
      : {ok: false, reason: 'fetch_site_not_same_origin'};
  }

  if (input.hasAuthorizationHeader) {
    return {ok: true};
  }
  if (input.hasSessionCookie) {
    return {ok: false, reason: 'missing_origin_for_cookie_session'};
  }
  return {ok: true};
}

function normalizeOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** Explicit allowlist: this app's own origin + configured public web/auth origins. Localhost only outside production. */
export function buildMutationAllowedOrigins(
  selfOrigin: string,
  env: Record<string, string | undefined> = process.env,
): Set<string> {
  const origins = new Set<string>();
  const add = (value: string | undefined) => {
    const normalized = normalizeOrigin(value);
    if (normalized) origins.add(normalized);
  };

  add(selfOrigin);
  add(env.PUBLIC_WEB_URL);
  add(env.WEB_URL);
  add(env.NEXT_PUBLIC_WEB_URL);
  for (const value of String(env.AUTH_ALLOWED_ORIGINS || '').split(',')) add(value);

  if (env.NODE_ENV !== 'production') {
    add('http://localhost:3810');
    add('http://127.0.0.1:3810');
  }
  return origins;
}

type CookieReader = {get(name: string): unknown};
type HeaderReader = {get(name: string): string | null};

/** Convenience wrapper for Next route handlers / middleware. */
export function guardMutation(
  request: {method: string; headers: HeaderReader; cookies: CookieReader},
  selfOrigin: string,
  sessionCookieNames: readonly string[],
  env: Record<string, string | undefined> = process.env,
): MutationGuardResult {
  return checkMutationRequest({
    method: request.method,
    origin: request.headers.get('origin'),
    secFetchSite: request.headers.get('sec-fetch-site'),
    hasAuthorizationHeader: Boolean(request.headers.get('authorization')),
    hasSessionCookie: sessionCookieNames.some(name => Boolean(request.cookies.get(name))),
    allowedOrigins: buildMutationAllowedOrigins(selfOrigin, env),
  });
}
