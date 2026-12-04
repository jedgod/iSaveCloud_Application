'use strict';
/**
 * Guards for long-lived server-sent-event streams. requireAuth checks the token and the session once, when the stream opens; without
 * these guards a stream stays open (and keeps delivering a person's device locations) after the session is revoked or the access token
 * has expired, and one account can open unlimited streams.
 */
const { verifyAccessToken } = require('../middleware/auth');

const openByUser = new Map();

/** Returns a release function, or null when the account already has `max` streams open. */
function acquireStreamSlot(userId, max = Number(process.env.STREAM_MAX_PER_USER || 10)) {
  const key = String(userId);
  const current = openByUser.get(key) || 0;
  if (current >= max) return null;
  openByUser.set(key, current + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (openByUser.get(key) || 1) - 1;
    if (left <= 0) openByUser.delete(key); else openByUser.set(key, left);
  };
}

function tokenExpiryMs(req) {
  try {
    const header = String(req.headers?.authorization || '');
    if (!header.startsWith('Bearer ')) return null;
    const decoded = verifyAccessToken(header.slice(7));
    return decoded?.exp ? Number(decoded.exp) * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Closes the stream (after telling the client why) as soon as the session is revoked/expired or the access token expires.
 * Returns a stop function to call when the stream closes. `pool` needs query(); `intervalMs` is injectable for tests.
 */
function watchStreamSession({ req, res, pool, userId, intervalMs = Number(process.env.STREAM_SESSION_CHECK_MS || 30_000) }) {
  const sessionId = String(req.auth?.sessionId || '');
  const expiresAt = tokenExpiryMs(req);
  const end = (reason) => {
    try { res.write(`event: session-ended\ndata: ${JSON.stringify({ reason })}\n\n`); } catch { /* already closed */ }
    try { res.end(); } catch { /* already closed */ }
  };
  const check = async () => {
    if (expiresAt && Date.now() >= expiresAt) return end('token-expired');
    if (!sessionId) return; // demo/legacy sessions have no server-side session row to check
    try {
      const active = await pool.query(
        `SELECT 1 FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
        [sessionId, String(userId)]);
      if (!active.rowCount) end('session-revoked');
    } catch {
      end('session-check-failed'); // fail closed: if the session cannot be verified, stop sending locations
    }
  };
  const timer = setInterval(() => { void check(); }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

module.exports = { acquireStreamSlot, watchStreamSession };
