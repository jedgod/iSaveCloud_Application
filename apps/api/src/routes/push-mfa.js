const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const {
  createPushChallenge,
  approvePushChallenge,
  denyPushChallenge,
  claimApprovedChallengeForSessionIssuance,
  getChallenge,
  dispatchPushApprovalNotifications,
  challengeSecretMatches,
} = require('../lib/push-mfa');
const mfaStore = require('../lib/mfa-store');
const authModule = require('./auth');

const router = Router();

function getUserId(req) {
  return String(req.auth?.userId || req.user?.id || '');
}

router.post('/auth/push-mfa/devices/register', requireAuth, async (req, res) => {
  const trustedDeviceId = String(req.body?.trustedDeviceId || '').trim();
  const expoPushToken = String(req.body?.expoPushToken || '').trim();
  const platform = String(req.body?.platform || '').trim();

  if (!trustedDeviceId || !expoPushToken || !platform) {
    res.status(400).json({ error: 'trustedDeviceId, expoPushToken, and platform are required' });
    return;
  }

  try {
    const userId = getUserId(req);

    const trusted = await pool.query(`SELECT id FROM trusted_devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`, [trustedDeviceId, userId]);
    if (trusted.rowCount === 0) {
      res.status(404).json({ error: 'Trusted device not found' });
      return;
    }

    const result = await pool.query(
      `
        INSERT INTO push_mfa_devices (id, user_id, trusted_device_id, expo_push_token, platform, enabled)
        VALUES ($1,$2,$3,$4,$5,TRUE)
        ON CONFLICT (expo_push_token) DO UPDATE SET
          user_id = EXCLUDED.user_id,
          trusted_device_id = EXCLUDED.trusted_device_id,
          platform = EXCLUDED.platform,
          enabled = TRUE,
          updated_at = NOW()
        RETURNING id
      `,
      [crypto.randomUUID(), userId, trustedDeviceId, expoPushToken, platform]
    );

    res.status(201).json({ pushDeviceId: result.rows[0].id });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to register push device' });
  }
});

// Requests push approval for a sensitive action on an already-authenticated
// session (as opposed to a login-time challenge, which auth.js's login route
// creates directly since the requester has no session yet at that point).
router.post('/auth/push-mfa/challenge', requireAuth, async (req, res) => {
  try {
    const userId = getUserId(req);
    const challenge = await createPushChallenge({
      userId,
      sessionId: req.auth?.sessionId || null,
      requestingDeviceName: req.body?.requestingDeviceName || null,
      requestingIp: req.ip,
      requestingCountry: req.get('x-country-code') || null,
    });

    await dispatchPushApprovalNotifications(userId, challenge.id);

    res.json(challenge);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to create push challenge' });
  }
});

router.get('/auth/push-mfa/challenge/:challengeId', requireAuth, async (req, res) => {
  try {
    const challenge = await getChallenge(req.params.challengeId);
    if (!challenge || challenge.user_id !== getUserId(req)) {
      res.status(404).json({ error: 'Push challenge not found' });
      return;
    }

    res.json({
      id: challenge.id,
      status: challenge.status,
      requestingDeviceName: challenge.requesting_device_name,
      requestingIp: challenge.requesting_ip,
      requestingCountry: challenge.requesting_country,
      expiresAt: challenge.expires_at,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load push challenge' });
  }
});

router.post('/auth/push-mfa/challenge/:challengeId/approve', requireAuth, async (req, res) => {
  try {
    const userId = getUserId(req);
    const approved = await approvePushChallenge({
      challengeId: req.params.challengeId,
      userId,
      pushDeviceId: req.body?.pushDeviceId,
      approvingSessionId: req.auth?.sessionId || null,
    });

    if (!approved) {
      res.status(409).json({ error: 'This approval request is invalid, expired, or completed.' });
      return;
    }

    await mfaStore.writeAuditEvent(pool, userId, 'PUSH_MFA_APPROVED', 'INFO', { challengeId: req.params.challengeId });
    res.json({ approved: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to approve push challenge' });
  }
});

router.post('/auth/push-mfa/challenge/:challengeId/deny', requireAuth, async (req, res) => {
  try {
    const userId = getUserId(req);
    const denied = await denyPushChallenge({ challengeId: req.params.challengeId, userId });

    if (!denied) {
      res.status(409).json({ error: 'This approval request is invalid, expired, or completed.' });
      return;
    }

    await mfaStore.writeAuditEvent(pool, userId, 'PUSH_MFA_DENIED', 'WARNING', { challengeId: req.params.challengeId });
    res.json({ denied: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to deny push challenge' });
  }
});

// Polled by the unauthenticated requesting device. Once approved, the first
// poll to observe that status claims it and receives a full session.
router.get('/auth/push-mfa/challenge/:challengeId/status', async (req, res) => {
  try {
    const challenge = await getChallenge(req.params.challengeId);

    // The requesting device must present the secret it received when the sign-in started. Knowing the challenge id (which is
    // sent to the approving device) is not enough; a missing or wrong secret looks exactly like an unknown challenge.
    if (!challenge || !challengeSecretMatches(challenge, req.get('x-push-challenge-token'))) {
      res.status(404).json({ status: 'NOT_FOUND' });
      return;
    }

    const expired = new Date(challenge.expires_at).getTime() <= Date.now();
    if (expired && (challenge.status === 'PENDING' || (challenge.status === 'APPROVED' && !challenge.session_issued_at))) {
      res.json({ status: 'EXPIRED' });
      return;
    }

    if (challenge.status !== 'APPROVED') {
      res.json({ status: challenge.status });
      return;
    }

    const claim = await claimApprovedChallengeForSessionIssuance(challenge.id);
    if (!claim) {
      // Already claimed by an earlier poll; tell the client it's done
      // without minting a second session.
      res.json({ status: 'APPROVED' });
      return;
    }

    const user = await authModule.loadAuthUserById(claim.user_id);
    if (!user) {
      res.status(401).json({ status: 'APPROVED', error: 'Account is no longer available' });
      return;
    }

    const session = await authModule.issueAuthResponse(user, req);
    await mfaStore.writeAuditEvent(pool, claim.user_id, 'MFA_VERIFICATION_SUCCEEDED', 'INFO', { method: 'PUSH_APPROVAL' });

    res.json({ status: 'APPROVED', requiresMfa: false, ...session });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load push challenge status' });
  }
});

module.exports = router;
