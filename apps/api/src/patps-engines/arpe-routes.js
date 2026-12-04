'use strict';
/**
 * ARPE routes (anti-reset protection). The package's service runs inside ONE transaction per request (the package router answers before any commit, so it is not mounted);
 * the paths and bodies follow the package router.
 *   POST /arpe/devices/:id/enrollment/start      { ownerProof: { serialLast4 | imeiLast4 } }   step-up
 *   POST /arpe/devices/:id/enrollment/complete   { proof, attestation }                        managed proof is unavailable, so this cannot succeed yet
 *   POST /arpe/devices/:id/anti-reset/enable                                                   needs a verified managed device (none can exist yet)
 *   POST /arpe/devices/:id/reset-recovery        { ownerProof, newEnrollmentProof: { kind: 'HARDWARE_KEY', keyFingerprint }, newAttestation }
 *   GET  /arpe/devices/:id                       trust state, anti-reset status, recent signals, backup hold
 *   POST /arpe/devices/:id/report-reset          the owner reports a suspected reset or tamper: quarantine (step-up)
 *   POST /r7/agent/arpe/signals, /r7/agent/arpe/policy-receipt   device (R6-signed; mounted in r7/router.cjs)
 */
const crypto = require('crypto');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {verifyP256} = require('../r6/crypto.cjs');
const {getCurrentDeviceId} = require('../lib/same-device');
const engines = require('./load');
const {fail, inTransaction, appendEngineAudit} = require('./shared');
const {createArpePorts, arpeStatus} = require('./arpe-ports');
const {respond} = require('./routes');
const {releaseBackupHold} = require('./arpe-phase4');
const management = require('./arpe-management');
const {createGoogleProvider} = require('./arpe-google-amapi');

const STATUS = {
  FRESH_STEP_UP_REQUIRED: 403, OWNER_MISMATCH: 403, OWNERSHIP_VERIFICATION_FAILED: 403, OWNER_VERIFICATION_FAILED: 403, INVALID_ENROLLMENT_PROOF: 403, ATTESTATION_FAILED: 403,
  FRESH_ENROLLMENT_REQUIRED: 403, FRESH_ATTESTATION_REQUIRED: 403, R6_R7_RECOVERY_AUTHORIZATION_REQUIRED: 403, DEVICE_ALREADY_REPORTED_STOLEN: 409, MANAGED_ENROLLMENT_REQUIRED: 409,
  DEVICE_NOT_TRUSTED: 409, PLATFORM_MANAGEMENT_NOT_BOUND: 409,
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

// The management provider. Unless a test injects one, it is the Android Management API provider built from the environment, and it does not exist (null) unless that is fully
// configured, in which case every enrollment and policy request fails closed. Apple has no provider.
let override; // undefined = use the environment; anything else (including null) was set explicitly
const setPlatformProvider = (p) => { override = p; };
const currentProvider = () => (override !== undefined ? override : management.createManagementProvider(createGoogleProvider()));

const send = (res, error) => {
  const code = String(error?.code || error?.message || '');
  if (!error.status && STATUS[code]) error.status = STATUS[code];
  return respond(res, error);
};
const tenantOf = (req) => String(req.auth.userId);

/** Runs `work` with a fresh service over one transaction. `mode` tells the credential-revocation port whether it is quarantining or recovering. */
function withArpe(req, mode, work) {
  return inTransaction(pool, async (client) => {
    const ports = createArpePorts({client, req, provider: currentProvider()});
    ports.state.mode = mode;
    const service = new (engines.arpe().service.ArpeService)(ports);
    return work({client, ports, service});
  });
}
const guard = (fn) => async (req, res) => { try { res.set('Cache-Control', 'no-store'); return await fn(req, res); } catch (e) { return send(res, e); } };
const ids = (req) => ({actorId: tenantOf(req), tenantId: tenantOf(req), deviceId: req.params.deviceId});

const router = Router();

router.post('/arpe/devices/:deviceId/enrollment/start', requireAuth, guard(async (req, res) => res.status(202).json(await withArpe(req, 'enrollment', ({service}) => service.beginEnrollment({...ids(req), ownerProof: req.body?.ownerProof})))));
router.post('/arpe/devices/:deviceId/enrollment/complete', requireAuth, guard(async (req, res) => {
  await withArpe(req, 'enrollment', ({service}) => service.completeEnrollment({...ids(req), proof: req.body?.proof, attestation: req.body?.attestation}));
  return res.json({status: 'MANAGED_ACTIVE'});
}));
router.post('/arpe/devices/:deviceId/anti-reset/enable', requireAuth, guard(async (req, res) => res.status(202).json(await withArpe(req, 'policy', ({service}) => service.applyAntiResetPolicy(ids(req))))));
router.post('/arpe/devices/:deviceId/reset-recovery', requireAuth, guard(async (req, res) => res.status(202).json(await withArpe(req, 'recovery', ({service}) => service.recoverAfterReset({
  ...ids(req), ownerProof: req.body?.ownerProof, newEnrollmentProof: req.body?.newEnrollmentProof, newAttestation: req.body?.newAttestation,
})))));

router.get('/arpe/devices/:deviceId', requireAuth, guard(async (req, res) => res.json(await withArpe(req, 'status', ({client, ports}) => arpeStatus(client, ports, tenantOf(req), req.params.deviceId)))));

// The owner says the device was reset or tampered with (it was stolen and wiped, or the agent was removed). That is a quarantine: old credentials go, backups are held, trust is rebuilt only through recovery.
router.post('/arpe/devices/:deviceId/report-reset', requireAuth, guard(async (req, res) => {
  const note = String(req.body?.note || 'owner report').slice(0, 500);
  const out = await withArpe(req, 'signal', async ({ports, service}) => {
    if (!(await ports.verifyFreshStepUp(tenantOf(req)))) throw fail(403, 'FRESH_STEP_UP_REQUIRED', 'Verify using MFA or a registered passkey before continuing.');
    const current = getCurrentDeviceId(req);
    if (current && current === req.params.deviceId) throw fail(403, 'SAME_DEVICE_RESTRICTED', 'Report this from a different device, not the one you are reporting.');
    const device = await ports.loadDevice(tenantOf(req), req.params.deviceId); // 404 unless it is the owner's
    await ports.appendImmutableAudit({tenantId: device.tenantId, deviceId: device.id, actorId: tenantOf(req), event: 'ARPE_OWNER_REPORTED_RESET', outcome: 'ACCEPTED', detail: 'Owner reported a suspected reset or tamper'});
    await service.reportSignal({tenantId: device.tenantId, deviceId: device.id, signal: 'RESET_SUSPECTED', confidence: 'MEDIUM', evidenceDigest: sha256(`owner:${note}`)});
    return {quarantined: true, next: 'Recover the device from Recovery once it is back in your hands. Its old credentials no longer work.'};
  });
  return res.status(202).json(out);
}));

// Release needs: fresh step-up, recovery finished, a new device key, and a verified completed encrypted backup. Staff legal holds are not touched.
router.post('/arpe/devices/:deviceId/backup-hold/release', requireAuth, guard(async (req, res) => {
  const out = await withArpe(req, 'release', async ({client, ports}) => {
    const device = await ports.loadDevice(tenantOf(req), req.params.deviceId);
    return releaseBackupHold(client, {tenantId: device.tenantId, deviceId: device.id, actorId: tenantOf(req), stepUpFresh: await ports.verifyFreshStepUp(tenantOf(req)), note: req.body?.note});
  });
  return res.json(out);
}));

// ---------------------------------------------------------------------------------------------------------------- device side
const DEVICE_SIGNALS = new Set(['HEARTBEAT', 'MANAGEMENT_REMOVED', 'POLICY_CHANGED', 'DEVICE_REENROLLED']); // a device may not assert RESET_SUSPECTED or ATTESTATION_FAILED about itself
const CONFIDENCE = new Set(['LOW', 'MEDIUM', 'HIGH']);

/** Verifies the device's own signature over the exact raw text, then returns the parsed content. */
async function signedBody(client, deviceId, req) {
  const raw = req.body?.rawBody; const signature = String(req.header('x-event-signature') || '');
  const key = (await client.query(`SELECT public_key_pem FROM r6_device_keys WHERE device_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [deviceId])).rows[0];
  if (!key || typeof raw !== 'string' || !raw || !signature || !verifyP256(key.public_key_pem, raw, signature)) throw fail(401, 'INVALID_EVENT_SIGNATURE');
  try { return JSON.parse(raw); } catch { throw fail(400, 'INVALID_REQUEST', 'rawBody must be JSON.'); }
}

function agentSignal() {
  return async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const deviceId = req.verifiedDevice.deviceId;
      const out = await inTransaction(pool, async (client) => {
        const body = await signedBody(client, deviceId, req);
        const owner = (await client.query('SELECT "userId" FROM devices WHERE id = $1', [deviceId])).rows[0];
        if (!owner) throw fail(404, 'DEVICE_NOT_FOUND');
        const {signalId, signal, confidence, evidenceDigest} = body || {};
        if (typeof signalId !== 'string' || !signalId || signalId.length > 128 || !DEVICE_SIGNALS.has(signal) || !CONFIDENCE.has(confidence) || !/^[a-f0-9]{64}$/.test(String(evidenceDigest))) {
          throw fail(DEVICE_SIGNALS.has(signal) || !signal ? 400 : 403, DEVICE_SIGNALS.has(signal) || !signal ? 'INVALID_REQUEST' : 'SIGNAL_NOT_DEVICE_REPORTABLE', 'A device may report HEARTBEAT, MANAGEMENT_REMOVED, POLICY_CHANGED and DEVICE_REENROLLED only.');
        }
        const reserved = await client.query('INSERT INTO arpe_signal_reservations (tenant_id, device_id, signal_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [String(owner.userId), deviceId, signalId]);
        if (reserved.rowCount !== 1) throw fail(409, 'EVENT_REPLAY_DETECTED');
        const ports = createArpePorts({client, req, provider: currentProvider()}); ports.state.mode = 'signal';
        await new (engines.arpe().service.ArpeService)(ports).reportSignal({tenantId: String(owner.userId), deviceId, signal, confidence, evidenceDigest});
        return {accepted: true};
      });
      return res.status(202).json(out);
    } catch (e) { return send(res, e); }
  };
}

/** The device confirms a queued policy. Only this (a signed receipt) moves a policy from queued to applied or failed. */
function agentPolicyReceipt() {
  return async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const deviceId = req.verifiedDevice.deviceId;
      const out = await inTransaction(pool, async (client) => {
        const body = await signedBody(client, deviceId, req);
        const {receiptId, status, evidenceDigest} = body || {};
        if (!UUID.test(String(receiptId)) || !['ACKNOWLEDGED', 'APPLIED', 'FAILED', 'UNSUPPORTED'].includes(status) || !/^[a-f0-9]{64}$/.test(String(evidenceDigest))) throw fail(400, 'INVALID_REQUEST');
        const row = (await client.query(
          `UPDATE arpe_platform_policy_receipts SET status = $3, evidence_digest = $4, received_at = now() WHERE id = $1 AND device_id = $2 AND status IN ('QUEUED','ACKNOWLEDGED') RETURNING tenant_id`, [receiptId, deviceId, status, evidenceDigest])).rows[0];
        if (!row) throw fail(409, 'RECEIPT_STATE', 'That policy is not waiting for a receipt.');
        await appendEngineAudit(client, {tenantId: row.tenant_id, actorId: `device:${deviceId}`, deviceId, action: 'ARPE_POLICY_RECEIPT', outcome: status, reason: `receipt ${receiptId}`, payloadHash: evidenceDigest});
        return {receiptId, status};
      });
      return res.json(out);
    } catch (e) { return send(res, e); }
  };
}

module.exports = router;
module.exports.agentSignal = agentSignal;
/**
 * The signed device pulls its queued ARPE commands. The signature proves possession of the device key only; the commands returned are bound to the verified device id. A device that
 * is quarantined (or whose trust is being rebuilt) pulls nothing.
 */
function agentPull() {
  return async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const deviceId = req.verifiedDevice.deviceId;
      const out = await inTransaction(pool, async (client) => {
        const owner = (await client.query('SELECT "userId" FROM devices WHERE id = $1', [deviceId])).rows[0];
        if (!owner) throw fail(404, 'DEVICE_NOT_FOUND');
        const state = (await client.query('SELECT new_state FROM arpe_trust_history WHERE tenant_id = $1 AND device_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1', [String(owner.userId), deviceId])).rows[0]?.new_state;
        if (['QUARANTINED', 'RESET_SUSPECTED', 'TAMPERED', 'STOLEN'].includes(state)) throw fail(403, 'DEVICE_QUARANTINED', 'This device is quarantined and receives no commands.');
        return {commands: await management.pullCommands(client, deviceId)};
      });
      return res.json(out);
    } catch (e) { return send(res, e); }
  };
}

module.exports.agentPolicyReceipt = agentPolicyReceipt;
module.exports.agentPull = agentPull;
module.exports.currentProvider = currentProvider;
module.exports.setPlatformProvider = setPlatformProvider;
