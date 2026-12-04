'use strict';
// R8.5 ownership transfer routes (service: services/device-transfer.js). Every state-changing call needs a Bearer session (no ambient credentials) and,
// for starting and accepting, an MFA verification within the last five minutes. Mounted once on both API prefixes.
//   POST /devices/:deviceId/transfers          owner starts a transfer to a recipient's e-mail (returns the one-time link ONCE)
//   GET  /devices/:deviceId/transfers          owner's view of this device's transfers
//   POST /device-transfers/accept              recipient accepts with the secret
//   POST /device-transfers/decline             recipient declines with the secret
//   POST /device-transfers/:id/cancel          owner cancels before completion
// Completion is NOT a route: it happens inside the recipient's R6 enrollment of the device (see r6/router.cjs onEnrollInTransaction).
const { Router } = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireRecentAuthentication } = require('../lib/recent-auth');
const { csrf } = require('../idrims/integration');
const service = require('../services/device-transfer');

const router = Router();
const respond = (res, error) => {
  if (error instanceof service.TransferError) return res.status(error.status).json({ code: error.code, error: error.message });
  console.error(`[device-transfer] ${String(error?.message || error).slice(0, 200)}`);
  return res.status(503).json({ code: 'TRANSFER_UNAVAILABLE', error: 'The transfer could not be processed.' });
};

/** MFA within five minutes, always. An account without MFA cannot send or receive a device and is told to enable it (never silently downgraded to a password). */
async function requireFreshMfa(req, res, next) {
  try {
    const userId = String(req.auth?.userId || '');
    const mfa = (await pool.query(`SELECT enabled FROM user_mfa_settings WHERE user_id = $1`, [userId]).catch(() => ({ rows: [] }))).rows[0];
    if (!mfa || mfa.enabled !== true) return res.status(403).json({ code: 'MFA_ENROLLMENT_REQUIRED', error: 'Turn on two-step verification to transfer or receive a device.' });
    const row = (await pool.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`, [req.auth?.sessionId, userId])).rows[0];
    const at = new Date(row?.mfa_verified_at || 0).getTime();
    if (!Number.isFinite(at) || at > Date.now() || Date.now() - at > 5 * 60 * 1000) return res.status(403).json({ code: 'MFA_STEP_UP_REQUIRED', error: 'Verify your two-step code to continue.' });
    return next();
  } catch { return res.status(503).json({ code: 'STEP_UP_UNAVAILABLE' }); }
}

const secretOf = (req) => (typeof req.body?.secret === 'string' && req.body.secret.length >= 20 && req.body.secret.length <= 200 ? req.body.secret : null);

router.post('/devices/:deviceId/transfers', requireAuth, csrf, requireRecentAuthentication, requireFreshMfa, async (req, res) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ code: 'CONFIRMATION_REQUIRED', error: 'Confirm that you understand what a transfer does.' });
    const { transfer, secret } = await service.initiate(pool, { ownerId: String(req.auth.userId), deviceId: req.params.deviceId, recipientEmail: req.body?.recipientEmail });
    res.set('Cache-Control', 'no-store');
    return res.status(201).json({
      transfer, link: `isavecloud://accept-transfer?secret=${encodeURIComponent(secret)}`, secret,
      consequences: [
        'The recipient becomes the owner only after they accept AND enroll this device themselves.',
        'Your photos, location records for this device and its pending commands are removed or revoked; your backups, files, reports and contacts stay with you.',
        'The device key is replaced and the recipient starts with a new trust record.',
        'A completed transfer is not reversed automatically.',
      ],
    });
  } catch (error) { return respond(res, error); }
});

router.get('/devices/:deviceId/transfers', requireAuth, async (req, res) => {
  try { return res.json(await service.listForDevice(pool, { ownerId: String(req.auth.userId), deviceId: req.params.deviceId })); } catch (error) { return respond(res, error); }
});

router.post('/device-transfers/accept', requireAuth, csrf, requireRecentAuthentication, requireFreshMfa, async (req, res) => {
  try {
    const secret = secretOf(req);
    if (!secret) return res.status(404).json({ code: 'TRANSFER_NOT_FOUND', error: 'This invitation is not valid.' });
    const transfer = await service.accept(pool, { userId: String(req.auth.userId), userEmail: req.user?.email, secret });
    return res.json({ transfer, next: 'ENROLL_DEVICE', message: 'Now enroll this device from the device itself to finish the transfer.' });
  } catch (error) { return respond(res, error); }
});

router.post('/device-transfers/decline', requireAuth, csrf, async (req, res) => {
  try {
    const secret = secretOf(req);
    if (!secret) return res.status(404).json({ code: 'TRANSFER_NOT_FOUND', error: 'This invitation is not valid.' });
    return res.json({ transfer: await service.decline(pool, { userId: String(req.auth.userId), userEmail: req.user?.email, secret }) });
  } catch (error) { return respond(res, error); }
});

router.post('/device-transfers/:id/cancel', requireAuth, csrf, async (req, res) => {
  try { return res.json({ transfer: await service.cancel(pool, { id: req.params.id, ownerId: String(req.auth.userId) }) }); } catch (error) { return respond(res, error); }
});

router.get('/device-transfers/notifications', requireAuth, async (req, res) => {
  try { return res.json({ notifications: await service.listNotifications(pool, { userId: String(req.auth.userId) }) }); } catch (error) { return respond(res, error); }
});

// Deliver queued notifications now and then on a timer (retryable; a failure never changes ownership).
function startNotificationDelivery(everyMs = 15000) {
  const { publishUserEvent } = require('./events');
  const timer = setInterval(() => { service.deliverPending(pool, (user, name, payload) => publishUserEvent(user, name, payload)).catch(() => undefined); }, everyMs);
  timer.unref();
  service.emitter.on('revoked', () => service.deliverPending(pool, (user, name, payload) => publishUserEvent(user, name, payload)).catch(() => undefined));
  return timer;
}
router.startNotificationDelivery = startNotificationDelivery;

module.exports = router;
