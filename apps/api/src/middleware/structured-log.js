'use strict';
// One JSON line per finished request, for a log shipper (stdout -> central store). Deliberately minimal: method, route template,
// status, duration, request id, authenticated user id and client ip. NEVER logs query strings, headers, cookies or bodies.
// Enabled with LOG_FORMAT=json (default in production); LOG_FORMAT=off disables it.
function enabled(env = process.env) {
  const mode = String(env.LOG_FORMAT || '').toLowerCase();
  if (mode === 'off') return false;
  return mode === 'json' || env.NODE_ENV === 'production';
}

function levelFor(status) {
  if (status >= 500) return 'error';
  if (status === 401 || status === 403 || status === 429) return 'warn'; // security-relevant outcomes
  return 'info';
}

function routeOf(req) {
  const template = req.route && req.route.path ? `${req.baseUrl || ''}${req.route.path}` : null;
  // Unmatched paths are collapsed so attacker-chosen URLs cannot flood or poison the log index.
  return template || '(unmatched)';
}

function structuredLog({write = line => process.stdout.write(`${line}\n`), env = process.env, now = Date.now} = {}) {
  return function structuredLogMiddleware(req, res, next) {
    if (!enabled(env)) return next();
    const started = now();
    res.on('finish', () => {
      const status = res.statusCode;
      const entry = {
        ts: new Date().toISOString(),
        level: levelFor(status),
        event: 'http_request',
        requestId: String(req.id || ''),
        method: req.method,
        route: routeOf(req),
        status,
        durationMs: now() - started,
        userId: req.auth && req.auth.userId ? String(req.auth.userId) : undefined,
        ip: String(req.ip || ''),
      };
      if (status === 401 || status === 403 || status === 429) entry.securityEvent = status === 429 ? 'rate_limited' : status === 401 ? 'unauthenticated' : 'forbidden';
      try { write(JSON.stringify(entry)); } catch { /* logging must never break a request */ }
    });
    return next();
  };
}

module.exports = {structuredLog, enabled, levelFor};
