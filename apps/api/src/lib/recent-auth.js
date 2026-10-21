const { pool } = require('../db');

const STEP_UP_MAX_AGE_SECONDS = Number(process.env.STEP_UP_MAX_AGE_SECONDS || 300);

function isRecent(value) {
  if (!value) return false;

  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return false;

  return Date.now() - timestamp <= STEP_UP_MAX_AGE_SECONDS * 1000;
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

async function requireRecentAuthentication(req, res, next) {
  if (!req.auth?.sessionId) {
    res.status(401).json({ code: 'SESSION_REQUIRED', message: 'An active session is required.' });
    return;
  }

  try {
    const result = await pool.query(
      `SELECT last_step_up_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL`,
      [req.auth.sessionId, req.auth.userId]
    );

    if (!isRecent(result.rows[0]?.last_step_up_at)) {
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

module.exports = { markStepUp, requireRecentAuthentication, isRecent, STEP_UP_MAX_AGE_SECONDS };
