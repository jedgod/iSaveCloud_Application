'use strict';
// R8.3 registration location routes (see services/registration-location.js). Mounted on the device router, ahead of its generic /devices/:id routes.
//   POST   /devices/registration-location          record (once, with consent). R6 signature enforced in index.js for a device that has a key
//   GET    /devices/registration-locations         every device of the caller with its registration marker or First Known Location
//   GET    /devices/:deviceId/registration-location
//   DELETE /devices/:deviceId/registration-location  owner only, recent authentication, blocked by legal hold, audited
const { Router } = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireRecentAuthentication } = require('../lib/recent-auth');
const { recordSecurityEvent } = require('../lib/security-audit');
const service = require('../services/registration-location');
const { loadTrust } = require('../security/command-policy');

const router = Router();
const respond = (res, error) => {
  if (error instanceof service.RegistrationLocationError) return res.status(error.status).json({ code: error.code, error: error.message });
  console.error(`[registration-location] ${String(error?.message || error).slice(0, 200)}`);
  return res.status(503).json({ code: 'REGISTRATION_LOCATION_UNAVAILABLE', error: 'The registration location could not be processed.' });
};

// The same handler serves the signed route (the device's own request) and the paired route (a phone that scanned the registration QR).
const recordHandler = (paired) => async (req, res) => {
  const userId = String(req.auth.userId);
  let deviceId = String(req.body?.deviceId || '').trim();
  const pairedMethod = paired && req.body?.method === 'NFC' ? 'NFC' : 'QR';
  if (paired && !req.body?.pairingCode) return res.status(400).json({ code: 'PAIRING_REQUIRED', error: 'pairingCode is required' });
  // An NFC tag holds only an opaque code; the server resolves which of this account's devices it was issued for.
  if (paired && !deviceId && pairedMethod === 'NFC') {
    try { deviceId = await service.resolvePairingDevice(pool, { userId, code: String(req.body.pairingCode), transport: 'NFC' }); } catch (error) { return respond(res, error); }
  }
  if (!deviceId) return res.status(400).json({ code: 'DEVICE_REQUIRED', error: 'deviceId is required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const trust = await loadTrust(client, deviceId).catch(() => null);
    // A paired scan is never treated as the device's own signature: the scanning phone proves the account and presence at the screen, not that it is this device.
    const row = await service.recordRegistrationLocation(client, { userId, deviceId, body: paired ? { ...req.body, deviceId, method: pairedMethod, source: 'DEVICE_GPS' } : req.body, r6Device: paired ? null : req.r6Device || null, trust });
    // Coordinates stay out of the audit trail (it is read by more people than the map is); the row itself holds them.
    await recordSecurityEvent(client, {
      userId, deviceId, action: 'REGISTRATION_LOCATION_RECORDED', severity: 'INFO',
      metadata: { source: row.source, method: row.method, attestation: row.attestation, accuracyM: row.accuracy_m, trustState: row.trust_state, consent: row.consent_version, pairedScan: row.paired_scan },
    }, { strict: true });
    await client.query('COMMIT');
    return res.status(201).json(service.present(row));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof service.RegistrationLocationError) {
      await recordSecurityEvent(pool, { userId, deviceId, action: `REGISTRATION_LOCATION_REFUSED:${error.code}`, severity: 'WARNING', metadata: { status: error.status } });
    }
    return respond(res, error);
  } finally { client.release(); }
};
router.post('/devices/registration-location', requireAuth, recordHandler(false));
router.post('/devices/registration-location/paired', requireAuth, recordHandler(true));

// A one-time code for the QR on the web registration screen (owner only, one live code per device).
router.post('/devices/registration-location/pairing', requireAuth, async (req, res) => {
  const userId = String(req.auth.userId);
  const deviceId = String(req.body?.deviceId || '').trim();
  if (!deviceId) return res.status(400).json({ code: 'DEVICE_REQUIRED', error: 'deviceId is required' });
  try {
    const transport = req.body?.transport === 'NFC' ? 'NFC' : 'QR';
    const created = await service.createPairing(pool, { userId, deviceId, transport });
    await recordSecurityEvent(pool, { userId, deviceId, action: 'REGISTRATION_LOCATION_PAIRING_CREATED', severity: 'INFO', metadata: { expiresAt: created.expiresAt, transport } });
    res.set('Cache-Control', 'no-store');
    // NFC: the tag holds only an opaque, short-lived, single-use code (no device id, serial, IMEI, token or coordinates).
    const link = transport === 'NFC'
      ? `isavecloud://pair?t=${encodeURIComponent(created.code)}`
      : `isavecloud://register-location?deviceId=${encodeURIComponent(deviceId)}&code=${encodeURIComponent(created.code)}`;
    return res.status(201).json({ ...created, link });
  } catch (error) { return respond(res, error); }
});

router.get('/devices/registration-locations', requireAuth, async (req, res) => {
  try { return res.json(await service.markersForUser(pool, String(req.auth.userId))); } catch (error) { return respond(res, error); }
});

router.get('/devices/:deviceId/registration-location', requireAuth, async (req, res) => {
  try {
    const userId = String(req.auth.userId);
    const all = await service.markersForUser(pool, userId);
    const found = all.find((item) => item.deviceId === req.params.deviceId);
    if (!found) return res.status(404).json({ code: 'DEVICE_NOT_FOUND', error: 'Device not found' });
    return res.json(found);
  } catch (error) { return respond(res, error); }
});

router.delete('/devices/:deviceId/registration-location', requireAuth, requireRecentAuthentication, async (req, res) => {
  const userId = String(req.auth.userId);
  try {
    const removed = await service.deleteRegistrationLocation(pool, { userId, deviceId: req.params.deviceId });
    if (!removed) return res.status(404).json({ code: 'NOT_FOUND', error: 'No registration location for this device' });
    await recordSecurityEvent(pool, { userId, deviceId: req.params.deviceId, action: 'REGISTRATION_LOCATION_DELETED', severity: 'INFO', metadata: {} });
    return res.json({ success: true });
  } catch (error) {
    if (error.code === 'LEGAL_HOLD') await recordSecurityEvent(pool, { userId, deviceId: req.params.deviceId, action: 'REGISTRATION_LOCATION_DELETE_BLOCKED_LEGAL_HOLD', severity: 'WARNING', metadata: {} });
    return respond(res, error);
  }
});

module.exports = router;
