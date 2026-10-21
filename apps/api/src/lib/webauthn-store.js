const crypto = require('crypto');
const { pool } = require('../db');

function hashChallenge(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function saveChallenge({ userId = null, challenge, purpose, ttlSeconds = 300 }) {
  const id = crypto.randomUUID();

  await pool.query(
    `INSERT INTO webauthn_challenges (id, user_id, challenge, purpose, expires_at) VALUES ($1,$2,$3,$4, NOW() + ($5 * INTERVAL '1 second'))`,
    [id, userId, hashChallenge(challenge), purpose, ttlSeconds]
  );

  return id;
}

async function consumeChallenge({ challenge, purpose }) {
  const result = await pool.query(
    `
      UPDATE webauthn_challenges
      SET consumed_at = NOW()
      WHERE challenge = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > NOW()
      RETURNING id, user_id
    `,
    [hashChallenge(challenge), purpose]
  );

  return result.rows[0] || null;
}

module.exports = { hashChallenge, saveChallenge, consumeChallenge };
