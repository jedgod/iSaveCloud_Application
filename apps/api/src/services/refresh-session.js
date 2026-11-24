'use strict';
const crypto = require('crypto');

// Lock the session before comparing its current token. A concurrent replay can never rotate twice.
async function rotateRefreshSession(pool, {sessionId, refreshToken, hashToken, createToken, now = Date.now()}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`SELECT * FROM auth_sessions WHERE id=$1 FOR UPDATE`, [sessionId]);
    const row = result.rows[0];
    if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= now) {
      await client.query('ROLLBACK');
      return {status: 401, error: 'Refresh session is invalid'};
    }
    const actual = Buffer.from(hashToken(refreshToken), 'hex');
    const expected = Buffer.from(row.refresh_token_hash, 'hex');
    if (!actual.length || actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      await client.query(`UPDATE auth_sessions SET revoked_at=NOW(),reuse_detected_at=NOW() WHERE refresh_token_family_id=$1`, [row.refresh_token_family_id]);
      await client.query('COMMIT'); // revocation must survive the rejection
      return {status: 401, error: 'Refresh token reuse detected; session family revoked'};
    }
    // account_deleted_at and operations_suspended are added lazily at runtime (middleware/auth.js, lib/operations-schema.js), so on a fresh database or
    // a freshly started process they may not exist yet. Read them through to_jsonb like the rest of the auth code does; naming them directly made
    // every refresh fail with "column does not exist" (reported as a 503) until some other request had created them.
    const user = (await client.query(
      `SELECT u.*, (to_jsonb(u)->>'account_deleted_at') IS NOT NULL AS refresh_account_deleted,
              COALESCE((to_jsonb(u)->>'operations_suspended')::boolean, false) AS refresh_account_suspended
         FROM users u WHERE u.id::text=$1`, [row.userId])).rows[0];
    if (!user || user.refresh_account_deleted || user.refresh_account_suspended) {
      await client.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1`, [sessionId]);
      await client.query('COMMIT');
      return {status: 401, error: 'Account access is unavailable'};
    }
    const nextToken = createToken();
    await client.query(`UPDATE auth_sessions SET refresh_token_hash=$1,refresh_token_version=refresh_token_version+1,last_used_at=NOW() WHERE id=$2`, [hashToken(nextToken), sessionId]);
    await client.query('COMMIT');
    return {status: 200, user, nextToken, expiresAt: row.expires_at};
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}
module.exports = {rotateRefreshSession};
