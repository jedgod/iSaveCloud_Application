const crypto = require('crypto');
const { pool } = require('../db');
const { sendExpoPush } = require('./expo-push');

function hashToken(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

// `challengeToken` lets a login reuse the MFA challenge secret the requesting device already holds, so the same secret binds
// the status poll to the device that started the sign-in. Otherwise a fresh 256-bit secret is generated and returned.
async function createPushChallenge({ userId, sessionId = null, requestingDeviceName = null, requestingIp = null, requestingCountry = null, ttlSeconds = 180, challengeToken: suppliedToken = null }) {
  const challengeToken = suppliedToken || crypto.randomBytes(32).toString('base64url');
  const id = crypto.randomUUID();

  await pool.query(
    `
      INSERT INTO push_mfa_challenges (
        id, user_id, requesting_session_id, requesting_device_name, requesting_ip, requesting_country, challenge_token_hash, expires_at
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() + ($8 * INTERVAL '1 second'))
    `,
    [id, userId, sessionId, requestingDeviceName, requestingIp, requestingCountry, hashToken(challengeToken), ttlSeconds]
  );

  return { id, challengeToken, expiresInSeconds: ttlSeconds };
}

async function getActivePushDevices(userId) {
  const result = await pool.query(
    `
      SELECT p.id, p.expo_push_token, t.public_name
      FROM push_mfa_devices p
      JOIN trusted_devices t ON t.id = p.trusted_device_id
      WHERE p.user_id = $1 AND p.enabled = TRUE AND t.revoked_at IS NULL
    `,
    [userId]
  );
  return result.rows;
}

// The approving device must be one of the user's own enabled push devices whose trusted device is not revoked.
async function isActivePushDeviceOf(userId, pushDeviceId) {
  if (!pushDeviceId) return false;
  const result = await pool.query(
    `SELECT 1 FROM push_mfa_devices p JOIN trusted_devices t ON t.id = p.trusted_device_id
      WHERE p.id::text = $1 AND p.user_id = $2 AND p.enabled = TRUE AND t.revoked_at IS NULL`,
    [String(pushDeviceId), userId]
  );
  return result.rowCount === 1;
}

// Constant-time check of the requester's secret against the stored hash. Missing or wrong secrets are indistinguishable.
function challengeSecretMatches(challenge, presentedToken) {
  if (!challenge?.challenge_token_hash || !presentedToken) return false;
  const expected = Buffer.from(String(challenge.challenge_token_hash), 'hex');
  const actual = Buffer.from(hashToken(presentedToken), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

async function approvePushChallenge({ challengeId, userId, pushDeviceId, approvingSessionId = null }) {
  if (!(await isActivePushDeviceOf(userId, pushDeviceId))) return false;
  const result = await pool.query(
    `
      UPDATE push_mfa_challenges
      SET status = 'APPROVED', approved_by_push_device_id = $3, approved_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status = 'PENDING' AND expires_at > NOW()
        AND (requesting_session_id IS NULL OR requesting_session_id IS DISTINCT FROM $4)
      RETURNING id
    `,
    [challengeId, userId, pushDeviceId, approvingSessionId]
  );

  return result.rowCount === 1;
}

async function denyPushChallenge({ challengeId, userId }) {
  const result = await pool.query(
    `
      UPDATE push_mfa_challenges
      SET status = 'DENIED', denied_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status = 'PENDING' AND expires_at > NOW()
      RETURNING id
    `,
    [challengeId, userId]
  );

  return result.rowCount === 1;
}

// Atomically claims the "issue a session for this approved challenge" right
// so that repeated status polls after approval don't mint a new session on
// every request; only the first caller to observe APPROVED gets to consume it.
async function claimApprovedChallengeForSessionIssuance(challengeId) {
  const result = await pool.query(
    `
      UPDATE push_mfa_challenges
      SET session_issued_at = NOW()
      WHERE id = $1 AND status = 'APPROVED' AND session_issued_at IS NULL AND expires_at > NOW()
      RETURNING user_id
    `,
    [challengeId]
  );

  return result.rows[0] || null;
}

async function getChallenge(challengeId) {
  const result = await pool.query(`SELECT * FROM push_mfa_challenges WHERE id = $1 LIMIT 1`, [challengeId]);
  return result.rows[0] || null;
}

async function dispatchPushApprovalNotifications(userId, challengeId) {
  const devices = await getActivePushDevices(userId);

  await sendExpoPush(
    devices.map(device => ({
      to: device.expo_push_token,
      title: 'Approve sign-in',
      body: 'A new iSaveCloud sign-in is waiting for approval.',
      data: { type: 'PUSH_MFA_APPROVAL', challengeId },
    }))
  );

  return devices;
}

module.exports = {
  hashToken,
  createPushChallenge,
  getActivePushDevices,
  approvePushChallenge,
  denyPushChallenge,
  claimApprovedChallengeForSessionIssuance,
  challengeSecretMatches,
  isActivePushDeviceOf,
  getChallenge,
  dispatchPushApprovalNotifications,
};
