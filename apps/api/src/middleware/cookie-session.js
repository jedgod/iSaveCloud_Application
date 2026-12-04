'use strict';
// Opt-in HttpOnly-cookie session mode for browser clients (Expo web). Native apps and the Next.js BFF are untouched.
//
// A client opts in per request with `X-Session-Mode: cookie`. In that mode:
//  - the refresh token NEVER appears in a response body (page JavaScript cannot read it); it is set as an HttpOnly cookie
//    (Secure + SameSite=Strict by default, scoped to /api) together with the session id
//  - the response carries a `csrfToken` (HMAC bound to the session id) for the only cookie-authenticated mutation besides refresh
//  - /auth/refresh reads the session from the cookie, ignoring any token in the body
//  - /auth/web/logout needs the CSRF token, revokes the session and clears the cookie
//  - every cookie-mode request must come from an allowed Origin (login CSRF / cross-site forgery) and carry the custom header,
//    which a cross-site page cannot send without a CORS preflight that the API only grants to allowed origins
// All other API calls authenticate with the Bearer access token held in memory, which is not sent automatically by the browser.
// Fails closed: a missing/invalid cookie, token or origin never falls back to body credentials.
const crypto = require('crypto');
const {Router} = require('express');
const {pool} = require('../db');

const MODE_HEADER = 'x-session-mode';
const CSRF_HEADER = 'x-csrf-token';

const isProduction = () => process.env.NODE_ENV === 'production';
const cookieName = () => (isProduction() || process.env.WEB_SESSION_COOKIE_SECURE === 'true' ? '__Secure-isc_rt' : 'isc_rt');
const secureFlag = () => isProduction() || process.env.WEB_SESSION_COOKIE_SECURE === 'true';
const sameSite = () => {
  const value = String(process.env.WEB_SESSION_COOKIE_SAMESITE || 'strict').toLowerCase();
  return ['strict', 'lax', 'none'].includes(value) ? value : 'strict';
};

function secret() {
  const value = process.env.JWT_SECRET || process.env.AUTH_TOKEN_SECRET;
  if (!value) throw new Error('JWT_SECRET is required');
  return value;
}

const csrfFor = sessionId => crypto.createHmac('sha256', secret()).update(`csrf:v1:${sessionId}`).digest('base64url');

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0) out[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return out;
}

function encodeSession(sessionId, refreshToken) {
  return Buffer.from(JSON.stringify({s: sessionId, r: refreshToken})).toString('base64url');
}

function decodeSession(raw) {
  try {
    const parsed = JSON.parse(Buffer.from(String(raw || ''), 'base64url').toString('utf8'));
    if (typeof parsed?.s === 'string' && typeof parsed?.r === 'string' && parsed.s && parsed.r.length >= 20) return {sessionId: parsed.s, refreshToken: parsed.r};
  } catch {
    // fall through
  }
  return null;
}

function setSessionCookie(res, sessionId, refreshToken, expiresAt) {
  const maxAge = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)) || 30 * 24 * 3600;
  const attrs = [`${cookieName()}=${encodeSession(sessionId, refreshToken)}`, 'Path=/api', 'HttpOnly', `SameSite=${sameSite()[0].toUpperCase()}${sameSite().slice(1)}`, `Max-Age=${maxAge}`];
  if (secureFlag() || sameSite() === 'none') attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(res) {
  const attrs = [`${cookieName()}=`, 'Path=/api', 'HttpOnly', `SameSite=${sameSite()[0].toUpperCase()}${sameSite().slice(1)}`, 'Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT'];
  if (secureFlag() || sameSite() === 'none') attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

const deny = (res, code, error) => {
  res.set('Cache-Control', 'no-store');
  res.status(403).json({code, error});
};

function createCookieSessionMiddleware({allowedOrigins}) {
  const router = Router();

  router.use((req, res, next) => {
    if (String(req.headers[MODE_HEADER] || '').toLowerCase() !== 'cookie') return next();

    const origin = req.headers.origin;
    if (!origin || !allowedOrigins.has(origin)) return deny(res, 'CSRF_ORIGIN', 'Request origin is not allowed');
    req.cookieSessionMode = true;
    res.set('Cache-Control', 'no-store');

    const path = req.path.toLowerCase().replace(/\/+$/, '');

    // Refresh takes its credentials ONLY from the cookie.
    if (path === '/refresh' && req.method === 'POST') {
      const session = decodeSession(parseCookies(req.headers.cookie)[cookieName()]);
      if (!session) return res.status(401).json({code: 'UNAUTHENTICATED', error: 'No active session'});
      req.body = {sessionId: session.sessionId, refreshToken: session.refreshToken};
    }

    // Never put the refresh token in a body; move it into the cookie.
    const originalJson = res.json.bind(res);
    res.json = body => {
      if (body && typeof body === 'object' && typeof body.refreshToken === 'string' && typeof body.sessionId === 'string') {
        const {refreshToken, refreshTokenExpiresAt, ...rest} = body;
        setSessionCookie(res, body.sessionId, refreshToken, refreshTokenExpiresAt);
        return originalJson({...rest, refreshTokenExpiresAt, csrfToken: csrfFor(body.sessionId), sessionMode: 'cookie'});
      }
      if (path === '/refresh' && res.statusCode === 401) clearSessionCookie(res); // dead session: drop the cookie
      return originalJson(body);
    };
    return next();
  });

  // Cookie-mode logout: needs the cookie and the CSRF token; revokes the session server-side and clears the cookie.
  router.post('/web/logout', async (req, res) => {
    if (!req.cookieSessionMode) return deny(res, 'CSRF_ORIGIN', 'Cookie session mode is required');
    const session = decodeSession(parseCookies(req.headers.cookie)[cookieName()]);
    if (!session) {
      clearSessionCookie(res);
      return res.json({ok: true});
    }
    if (!safeEqual(req.headers[CSRF_HEADER] || '', csrfFor(session.sessionId))) return deny(res, 'CSRF_TOKEN', 'Invalid CSRF token');
    try {
      await pool.query(`UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1`, [session.sessionId]);
    } catch {
      return res.status(503).json({code: 'SERVICE_UNAVAILABLE', error: 'Service temporarily unavailable'});
    }
    clearSessionCookie(res);
    return res.json({ok: true});
  });

  return router;
}

module.exports = {createCookieSessionMiddleware, csrfFor, cookieName, MODE_HEADER, CSRF_HEADER};
