'use strict';
// PATPS managed theft protection routes (service: patps/service.js). Owner side only; the device collects commands and sends receipts over the R6-signed agent
// routes in r7/router.cjs. Remote Wipe stays disabled unless PATPS_REMOTE_WIPE_ENABLED=true, and cannot be queued at all without a verified managed enrollment.
//   GET  /devices/:deviceId/patps/status
//   POST /devices/:deviceId/patps/prevent-wipe   Idempotency-Key header
//   POST /devices/:deviceId/patps/remote-wipe    Idempotency-Key header, { typedConfirmation, recoveryCaseId }
const {Router} = require('express');
const {requireAuth} = require('../middleware/auth');
const {pool} = require('../db');
const {createPatpsService} = require('./service');
const {createRealAdapters} = require('./real-adapters');

const service = createPatpsService({pool, adapters: createRealAdapters({pool})});
const router = Router();
const uid = (req) => String(req.auth.userId);
const respond = (res, e) => {
  if (e && e.status) return res.status(e.status).json({code: e.code || 'PATPS_ERROR', error: e.message});
  console.error(`[patps] ${String(e?.message || e).slice(0, 200)}`);
  return res.status(503).json({code: 'PATPS_UNAVAILABLE', error: 'The security operation is unavailable.'});
};
const guarded = (fn) => async (req, res) => { try { res.set('Cache-Control', 'no-store'); return await fn(req, res); } catch (e) { return respond(res, e); } };
const keyOf = (req) => String(req.header('idempotency-key') || '');

router.get('/devices/:deviceId/patps/status', requireAuth, guarded(async (req, res) => res.json(await service.status({userId: uid(req), deviceId: req.params.deviceId}))));
router.post('/devices/:deviceId/patps/prevent-wipe', requireAuth, guarded(async (req, res) => res.status(202).json(await service.preventWipe({userId: uid(req), deviceId: req.params.deviceId, key: keyOf(req), session: req}))));
router.post('/devices/:deviceId/patps/remote-wipe', requireAuth, guarded(async (req, res) => res.status(202).json(await service.remoteWipe({
  userId: uid(req), deviceId: req.params.deviceId, key: keyOf(req), typedConfirmation: String(req.body?.typedConfirmation || ''), recoveryCaseId: String(req.body?.recoveryCaseId || ''), session: req,
}))));

module.exports = router;
module.exports.service = service;
