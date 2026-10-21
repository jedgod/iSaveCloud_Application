const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireRecentAuthentication } = require('../lib/recent-auth');
const { registerTrustedDevice, revokeTrustedDevice } = require('../lib/trusted-device-store');
const mfaStore = require('../lib/mfa-store');

const router = Router();

function getUserId(req) {
  return String(req.auth?.userId || req.user?.id || '');
}

router.get('/auth/trusted-devices', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT id, device_id, public_name, platform, trust_level, approved_at, last_seen_at
        FROM trusted_devices
        WHERE user_id = $1 AND revoked_at IS NULL
        ORDER BY approved_at DESC NULLS LAST
      `,
      [getUserId(req)]
    );

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load trusted devices' });
  }
});

router.post('/auth/trusted-devices/register', requireAuth, requireRecentAuthentication, async (req, res) => {
  const installationId = String(req.body?.installationId || '').trim();
  const publicName = String(req.body?.publicName || '').trim();
  const platform = String(req.body?.platform || '').trim();

  if (!installationId || !publicName || !platform) {
    res.status(400).json({ error: 'installationId, publicName, and platform are required' });
    return;
  }

  try {
    const userId = getUserId(req);
    const trusted = await registerTrustedDevice({
      userId,
      deviceId: req.body?.deviceId || null,
      installationId,
      publicName,
      platform,
      trustLevel: req.body?.trustLevel === 'HIGH' ? 'HIGH' : 'STANDARD',
    });

    await mfaStore.writeAuditEvent(pool, userId, 'TRUSTED_DEVICE_REGISTERED', 'INFO', { publicName, platform });

    res.status(201).json({
      id: trusted.id,
      deviceId: trusted.device_id,
      publicName: trusted.public_name,
      platform: trusted.platform,
      trustLevel: trusted.trust_level,
      approvedAt: trusted.approved_at,
      lastSeenAt: trusted.last_seen_at,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to register trusted device' });
  }
});

router.delete('/auth/trusted-devices/:trustedDeviceId', requireAuth, requireRecentAuthentication, async (req, res) => {
  try {
    const userId = getUserId(req);
    const revoked = await revokeTrustedDevice(userId, req.params.trustedDeviceId);

    if (revoked) {
      await mfaStore.writeAuditEvent(pool, userId, 'TRUSTED_DEVICE_REVOKED', 'WARNING', { trustedDeviceId: req.params.trustedDeviceId });
    }

    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to revoke trusted device' });
  }
});

// Foundational primitive for peer-approved trust promotion: records that a
// new installation is requesting to become trusted. Consuming this request
// (an existing trusted device reviewing and approving it) is intentionally
// out of scope here — today trust is granted directly via step-up on
// /register above, which is the path the mobile app actually uses.
router.post('/auth/trusted-devices/approval/request', requireAuth, async (req, res) => {
  try {
    const userId = getUserId(req);
    const approvalToken = crypto.randomBytes(32).toString('base64url');
    const approvalHash = crypto.createHash('sha256').update(approvalToken).digest('hex');
    const id = crypto.randomUUID();
    const ttl = Number(process.env.TRUSTED_DEVICE_APPROVAL_TTL_SECONDS || 180);

    await pool.query(
      `
        INSERT INTO trusted_device_approval_requests (
          id, user_id, requesting_session_id, requesting_device_name, requesting_ip, requesting_country, approval_token_hash, expires_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() + ($8 * INTERVAL '1 second'))
      `,
      [id, userId, req.auth?.sessionId || null, req.body?.requestingDeviceName || null, req.ip, req.get('x-country-code') || null, approvalHash, ttl]
    );

    res.json({ requestId: id, approvalToken, expiresInSeconds: ttl });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to create approval request' });
  }
});

module.exports = router;
