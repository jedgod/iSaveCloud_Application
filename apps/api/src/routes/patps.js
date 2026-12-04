'use strict';
// PATPS owner routes (service: services/patps.js). Commands are NOT here: Lock, Locate, Lost Mode and Backup keep using POST /devices/:id/commands.
//   GET  /patps/devices/:deviceId                  ownership state, the recovery case it follows, capability evidence (reported vs verified), evidence snapshots
//   POST /patps/devices/:deviceId/evidence-snapshot  seal the cloud-side evidence now (recent MFA)
//   POST /patps/devices/:deviceId/revoke-agent       revoke the device's key and trust and cancel its waiting commands (recent MFA, { confirm: true })
// The device agent reports capability claims over the R6-signed agent route in r7/router.cjs (POST /agent/capabilities).
const { Router } = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { getCurrentDeviceId } = require('../lib/same-device');
const service = require('../services/patps');

const router = Router();
const respond = (res, error) => {
  if (error instanceof service.PatpsError) return res.status(error.status).json({ code: error.code, error: error.message });
  console.error(`[patps] ${String(error?.message || error).slice(0, 200)}`);
  return res.status(503).json({ code: 'PATPS_UNAVAILABLE', error: 'The request could not be processed.' });
};

/** Recent MFA or passkey verification (not just a recent password), the same session field the rest of the app uses. */
async function requireRecentMfa(req, res, next) {
  const sessionId = String(req.auth?.sessionId || '');
  const userId = String(req.auth?.userId || '');
  if (!sessionId || !userId) return res.status(401).json({ error: 'An authenticated session is required' });
  try {
    const row = (await pool.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`, [sessionId, userId])).rows[0];
    const at = new Date(row?.mfa_verified_at || 0).getTime();
    if (!Number.isFinite(at) || at > Date.now() || Date.now() - at > 5 * 60 * 1000) {
      return res.status(403).json({ code: 'MFA_STEP_UP_REQUIRED', message: 'Verify using MFA or a registered passkey before continuing.', maxAgeSeconds: 300 });
    }
    return next();
  } catch (error) { return respond(res, error); }
}

router.get('/patps/devices/:deviceId', requireAuth, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await service.overview(pool, { userId: String(req.auth.userId), deviceId: req.params.deviceId }));
  } catch (error) { return respond(res, error); }
});

router.post('/patps/devices/:deviceId/evidence-snapshot', requireAuth, requireRecentMfa, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.status(201).json(await service.createEvidenceSnapshot(pool, { userId: String(req.auth.userId), deviceId: req.params.deviceId, sessionId: req.auth.sessionId }));
  } catch (error) { return respond(res, error); }
});

router.post('/patps/devices/:deviceId/revoke-agent', requireAuth, requireRecentMfa, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await service.revokeAgent(pool, { userId: String(req.auth.userId), deviceId: req.params.deviceId, currentDeviceId: getCurrentDeviceId(req), confirm: req.body?.confirm }));
  } catch (error) { return respond(res, error); }
});

module.exports = router;
