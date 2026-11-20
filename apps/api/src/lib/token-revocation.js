'use strict';
/**
 * Token-specific revocation (deny-list by `jti`).
 *
 *  - Session revocation (auth_sessions.revoked_at) ends everything a session can do; this ends ONE access token.
 *  - A deny-list row is only needed until the token's own `exp`; we keep it until exp + a small margin, then purge.
 *  - Tokens issued before `jti` existed have none and can only be ended by revoking their session.
 */
const TTL_MARGIN_SECONDS = 60;

function defaultExpiry() {
  return new Date(Date.now() + (Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 900) + TTL_MARGIN_SECONDS) * 1000);
}

/** Idempotent: revoking an already revoked jti is a no-op that reports revoked:false. */
async function revokeToken(db, {jti, userId = null, expiresAt = null, revokedBy = null, reason = null}) {
  const id = String(jti || '');
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(id)) throw Object.assign(new Error('A valid token id (jti) is required.'), {status: 400});
  const until = expiresAt ? new Date(expiresAt) : defaultExpiry();
  const result = await db.query(
    `INSERT INTO revoked_tokens (jti, user_id, expires_at, revoked_by, reason) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (jti) DO NOTHING RETURNING jti`,
    [id, userId == null ? null : String(userId), until, revokedBy == null ? null : String(revokedBy), reason == null ? null : String(reason).slice(0, 500)],
  );
  return {revoked: result.rowCount > 0};
}

async function purgeExpiredRevokedTokens(db) {
  const result = await db.query(`DELETE FROM revoked_tokens WHERE expires_at < NOW()`);
  return {purged: result.rowCount};
}

module.exports = {purgeExpiredRevokedTokens, revokeToken};
