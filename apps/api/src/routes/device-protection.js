'use strict';
// IDPCS read routes for the Protection Center (service: services/device-protection.js). Read-only and owner-only: the actions themselves keep using the existing
// routes (POST /devices/:id/commands, rename, security-scan, remove), so there is exactly one authorization path for each.
//   GET /devices/:deviceId/protection                 evidence-based snapshot: status, trust, controls, score (null = Unverified), last scan, capabilities
//   GET /devices/:deviceId/security/capabilities      what each action can do now, with the reason when it cannot
//   GET /devices/:deviceId/protection/events          device-scoped security events (ordinary preference changes are not included)
//   GET /devices/:deviceId/security/events            same list
//   GET /devices/:deviceId/security/report            device-specific report, as a download
const { Router } = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const service = require('../services/device-protection');

const router = Router();
const respond = (res, error) => {
  if (error instanceof service.ProtectionError) return res.status(error.status).json({ code: error.code, error: error.message });
  console.error(`[device-protection] ${String(error?.message || error).slice(0, 200)}`);
  return res.status(503).json({ code: 'PROTECTION_UNAVAILABLE', error: 'Protection details are unavailable right now.' });
};
const ctx = (req) => ({ userId: String(req.auth.userId), deviceId: req.params.deviceId });
const noStore = (res) => res.set('Cache-Control', 'no-store');

router.get('/devices/:deviceId/protection', requireAuth, async (req, res) => {
  try { noStore(res); return res.json(await service.snapshot(pool, ctx(req))); } catch (error) { return respond(res, error); }
});
router.get('/devices/:deviceId/security/capabilities', requireAuth, async (req, res) => {
  try { noStore(res); return res.json(await service.capabilities(pool, ctx(req))); } catch (error) { return respond(res, error); }
});
const listEvents = async (req, res) => {
  try { noStore(res); return res.json({ items: await service.events(pool, { ...ctx(req), limit: req.query.limit }) }); } catch (error) { return respond(res, error); }
};
router.get('/devices/:deviceId/protection/events', requireAuth, listEvents);
router.get('/devices/:deviceId/security/events', requireAuth, listEvents);
router.get('/devices/:deviceId/security/report', requireAuth, async (req, res) => {
  try {
    noStore(res);
    const body = await service.report(pool, ctx(req));
    res.set('Content-Disposition', `attachment; filename="${body.device.secureDeviceId}-security-report.json"`);
    return res.json(body);
  } catch (error) { return respond(res, error); }
});

module.exports = router;
