const { pool } = require('../db');

const STEP_UP_MAX_AGE_SECONDS = Number(process.env.STEP_UP_MAX_AGE_SECONDS || 300);

function isRecent(value, maxAgeSeconds = STEP_UP_MAX_AGE_SECONDS) {
  if (!value) return false;

  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return false;

  const age = Date.now() - timestamp;
  return age >= 0 && age <= maxAgeSeconds * 1000;
}

async function markStepUp(client, { sessionId, method }) {
  if (!sessionId) return;

  const column = method === 'MFA' ? 'mfa_verified_at' : 'password_verified_at';

  await client.query(
    `
      UPDATE auth_sessions
      SET ${column} = NOW(),
          last_step_up_at = NOW()
      WHERE id = $1
        AND revoked_at IS NULL
    `,
    [sessionId]
  );
}

// Step-up policy is decided by the server from the account's real state, never by the client:
//  - account WITHOUT MFA: a recent password/passkey confirmation is enough (last_step_up_at)
//  - account WITH MFA enabled: a recent MFA (authenticator) or passkey verification is required (mfa_verified_at); a recent
//    password alone is NOT sufficient, so a stolen session plus the password cannot perform sensitive actions or disable MFA.
async function requireRecentAuthentication(req, res, next) {
  if (!req.auth?.sessionId) {
    res.status(401).json({ code: 'SESSION_REQUIRED', message: 'An active session is required.' });
    return;
  }

  try {
    const result = await pool.query(
      `SELECT s.last_step_up_at, s.mfa_verified_at, COALESCE(m.enabled, FALSE) AS mfa_enabled
         FROM auth_sessions s
         LEFT JOIN user_mfa_settings m ON m.user_id::text = s."userId"::text
        WHERE s.id = $1 AND s."userId" = $2 AND s.revoked_at IS NULL`,
      [req.auth.sessionId, req.auth.userId]
    );
    const row = result.rows[0];

    if (row?.mfa_enabled === true || row?.mfa_enabled === 't') {
      if (!isRecent(row.mfa_verified_at)) {
        res.status(403).json({
          code: 'MFA_STEP_UP_REQUIRED',
          message: 'Recent multi-factor verification is required.',
          maxAgeSeconds: STEP_UP_MAX_AGE_SECONDS,
        });
        return;
      }
      next();
      return;
    }

    if (!isRecent(row?.last_step_up_at)) {
      res.status(403).json({
        code: 'STEP_UP_REQUIRED',
        message: 'Recent authentication is required.',
        maxAgeSeconds: STEP_UP_MAX_AGE_SECONDS,
      });
      return;
    }

    next();
  } catch (error) {
    next(error);
  }
}

// Same policy as requireRecentAuthentication, for callers that decide themselves (risk step-up). Fails closed: false on any problem.
async function hasRecentStepUp(userId, sessionId, maxAgeSeconds = STEP_UP_MAX_AGE_SECONDS) {
  try {
    if (!userId || !sessionId) return false;
    const result = await pool.query(
      `SELECT s.last_step_up_at, s.mfa_verified_at, COALESCE(m.enabled, FALSE) AS mfa_enabled
         FROM auth_sessions s
         LEFT JOIN user_mfa_settings m ON m.user_id::text = s."userId"::text
        WHERE s.id = $1 AND s."userId" = $2 AND s.revoked_at IS NULL`,
      [sessionId, userId]
    );
    const row = result.rows[0];
    if (!row) return false;
    const mfa = row.mfa_enabled === true || row.mfa_enabled === 't';
    return isRecent(mfa ? row.mfa_verified_at : row.last_step_up_at, maxAgeSeconds);
  } catch {
    return false;
  }
}

module.exports = { markStepUp, requireRecentAuthentication, hasRecentStepUp, isRecent, STEP_UP_MAX_AGE_SECONDS };
