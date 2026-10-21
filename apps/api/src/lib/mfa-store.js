const crypto = require('crypto');
const { pool } = require('../db');

const MFA_MAX_ATTEMPTS = Number(process.env.MFA_MAX_ATTEMPTS || 5);

function hashValue(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function normalizeRecoveryCode(code) {
  return String(code || '').replace(/-/g, '').trim().toUpperCase();
}

function hashRecoveryCode(code) {
  return hashValue(normalizeRecoveryCode(code));
}

async function getMfaSettings(userId) {
  const result = await pool.query(`SELECT * FROM user_mfa_settings WHERE user_id = $1`, [String(userId)]);
  return result.rows[0] || null;
}

// Invalidates any still-active challenge for the user before issuing a new
// one, so a stale challenge from an earlier login attempt can never be
// verified after a fresh one has been requested.
async function issueChallenge(client, { userId, challengeHash, ttlSeconds }) {
  await client.query(
    `
      UPDATE auth_mfa_challenges
      SET consumed_at = NOW()
      WHERE user_id = $1
        AND consumed_at IS NULL
        AND expires_at > NOW()
    `,
    [userId]
  );

  const result = await client.query(
    `
      INSERT INTO auth_mfa_challenges (id, user_id, challenge_hash, expires_at)
      VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 second'))
      RETURNING id, expires_at
    `,
    [crypto.randomUUID(), userId, challengeHash, ttlSeconds]
  );

  return result.rows[0];
}

// Locks the challenge row (and its owning user's MFA settings) for the
// duration of the caller's transaction so two concurrent verify requests for
// the same challenge cannot both observe it as unconsumed.
async function lockChallengeForVerification(client, challengeHash) {
  const result = await client.query(
    `
      SELECT
        c.id,
        c.user_id,
        c.expires_at,
        c.attempts,
        c.consumed_at,
        u.email,
        m.enabled,
        m.totp_secret_ciphertext,
        m.totp_secret_iv,
        m.totp_secret_tag,
        m.encryption_key_version
      FROM auth_mfa_challenges c
      JOIN users u ON u.id::text = c.user_id
      LEFT JOIN user_mfa_settings m ON m.user_id = c.user_id
      WHERE c.challenge_hash = $1
      LIMIT 1
      FOR UPDATE OF c
    `,
    [challengeHash]
  );

  return result.rows[0] || null;
}

function assertChallengeUsable(challenge) {
  if (!challenge) {
    const error = new Error('MFA challenge is invalid.');
    error.status = 401;
    throw error;
  }

  if (challenge.consumed_at) {
    const error = new Error('MFA challenge has already been used.');
    error.status = 401;
    throw error;
  }

  if (new Date(challenge.expires_at).getTime() <= Date.now()) {
    const error = new Error('MFA challenge has expired.');
    error.status = 401;
    throw error;
  }

  if (challenge.attempts >= MFA_MAX_ATTEMPTS) {
    const error = new Error('Too many MFA attempts.');
    error.status = 429;
    throw error;
  }

  if (!challenge.enabled) {
    const error = new Error('MFA is not enabled.');
    error.status = 401;
    throw error;
  }
}

async function incrementChallengeAttempts(client, challengeId) {
  await client.query(`UPDATE auth_mfa_challenges SET attempts = attempts + 1 WHERE id = $1`, [challengeId]);
}

async function consumeChallenge(client, challengeId) {
  const result = await client.query(
    `UPDATE auth_mfa_challenges SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL RETURNING id`,
    [challengeId]
  );

  if (!result.rowCount) {
    const error = new Error('MFA challenge has already been consumed.');
    error.status = 401;
    throw error;
  }
}

// Atomically claims one unused recovery code: the row lock inside the
// correlated subquery means two concurrent requests racing for the same
// code can never both succeed.
async function useRecoveryCodeAtomically(client, userId, code) {
  const result = await client.query(
    `
      UPDATE user_mfa_recovery_codes
      SET used_at = NOW()
      WHERE id = (
        SELECT id FROM user_mfa_recovery_codes
        WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
        LIMIT 1
        FOR UPDATE
      )
      RETURNING id
    `,
    [userId, hashRecoveryCode(code)]
  );

  return result.rowCount === 1;
}

async function countRemainingRecoveryCodes(client, userId) {
  const result = await client.query(
    `SELECT COUNT(*)::int AS count FROM user_mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL`,
    [String(userId)]
  );
  return result.rows[0]?.count || 0;
}

async function replaceRecoveryCodes(client, userId, count = 10) {
  const codes = Array.from({ length: count }, generateRecoveryCode);

  await client.query(`DELETE FROM user_mfa_recovery_codes WHERE user_id = $1`, [String(userId)]);

  for (const code of codes) {
    await client.query(`INSERT INTO user_mfa_recovery_codes (id, user_id, code_hash) VALUES ($1, $2, $3)`, [
      crypto.randomUUID(),
      String(userId),
      hashRecoveryCode(code),
    ]);
  }

  return codes;
}

function generateRecoveryCode() {
  return crypto.randomBytes(5).toString('hex').toUpperCase().match(/.{1,5}/g).join('-');
}

async function cleanupExpiredChallenges(client = pool) {
  const result = await client.query(
    `
      DELETE FROM auth_mfa_challenges
      WHERE expires_at < NOW() - INTERVAL '24 hours'
        OR consumed_at < NOW() - INTERVAL '24 hours'
    `
  );

  return result.rowCount;
}

async function writeAuditEvent(client, userId, action, severity = 'INFO', metadata = null) {
  try {
    await client.query(
      `INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES ($1, $2, NULL, $3, $4, $5::jsonb)`,
      [crypto.randomUUID(), String(userId), action, severity, metadata ? JSON.stringify(metadata) : null]
    );
  } catch {
    // Audit logging is best-effort and must never block the auth flow.
  }
}

module.exports = {
  hashValue,
  hashRecoveryCode,
  normalizeRecoveryCode,
  getMfaSettings,
  issueChallenge,
  lockChallengeForVerification,
  assertChallengeUsable,
  incrementChallengeAttempts,
  consumeChallenge,
  useRecoveryCodeAtomically,
  countRemainingRecoveryCodes,
  replaceRecoveryCodes,
  cleanupExpiredChallenges,
  writeAuditEvent,
};
