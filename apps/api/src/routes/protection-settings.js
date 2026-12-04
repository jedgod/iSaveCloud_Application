'use strict';
// Device Protection Settings (service: services/protection-settings.js). Owner routes; the enrolled device agent uses the R6-signed routes in r7/router.cjs.
//   GET  /devices/:deviceId/protection-settings           current settings, version and the per-switch state
//   PUT  /devices/:deviceId/protection-settings           { expectedVersion, settings: { ...partial } }
//   POST /devices/:deviceId/protection-settings/restore   { expectedVersion } back to the supported defaults
// A change to recovery controls, trusted networks or the location consent needs a recent sign-in check; every change is written to the device audit trail.
const { Router } = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireRecentAuthentication } = require('../lib/recent-auth');
const service = require('../services/protection-settings');

const router = Router();
class Responded extends Error {}

const respond = (res, error) => {
  if (error instanceof Responded) return undefined; // the step-up check already answered
  if (error instanceof service.SettingsError) return res.status(error.status).json({ code: error.code, error: error.message });
  console.error(`[protection-settings] ${String(error?.message || error).slice(0, 200)}`);
  return res.status(503).json({ code: 'SETTINGS_UNAVAILABLE', error: 'The settings could not be processed.' });
};

/** Runs the shared recent-authentication check for a sensitive change; it answers the request itself when it refuses. */
const stepUpFor = (req, res) => async (changed) => {
  if (!service.touchesSensitive(changed)) return;
  let passed = false;
  await requireRecentAuthentication(req, res, () => { passed = true; });
  if (!passed) throw new Responded();
};

router.get('/devices/:deviceId/protection-settings', requireAuth, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await service.get(pool, { userId: String(req.auth.userId), deviceId: req.params.deviceId }));
  } catch (error) { return respond(res, error); }
});

router.put('/devices/:deviceId/protection-settings', requireAuth, async (req, res) => {
  try {
    const out = await service.save(pool, {
      userId: String(req.auth.userId), deviceId: req.params.deviceId, change: req.body?.settings, expectedVersion: req.body?.expectedVersion, authorize: stepUpFor(req, res),
    });
    res.set('Cache-Control', 'no-store');
    return res.json({ ...out.view, changed: out.changed });
  } catch (error) { return respond(res, error); }
});

router.post('/devices/:deviceId/protection-settings/restore', requireAuth, async (req, res) => {
  try {
    const out = await service.save(pool, {
      userId: String(req.auth.userId), deviceId: req.params.deviceId, expectedVersion: req.body?.expectedVersion, restore: true,
      authorize: async () => stepUpFor(req, res)(['remoteLock']), // restoring defaults can switch recovery controls off, so it always needs the recent-sign-in check
    });
    res.set('Cache-Control', 'no-store');
    return res.json({ ...out.view, changed: out.changed });
  } catch (error) { return respond(res, error); }
});

module.exports = router;
