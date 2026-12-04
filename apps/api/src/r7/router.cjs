'use strict';
/**
 * R7 zero-trust API (mounted at /api/v1/r7 and /api/r7).
 *
 *   Owner (session):  POST /devices/:id/commands   GET /devices/:id/trust   GET /incidents   POST /incidents/:id/resolve
 *                     POST /incidents/:id/evidence GET /alerts
 *   Device (R6-signed, always strict): POST /agent/commands/pull   POST /agent/commands/:id/ack   POST /agent/risk-events
 *                     POST /agent/push-token (the agent's Firebase token, so new work can wake it)
 *                     POST /agent/management-state (signed, agent-reported Device Owner / admin / credential state; gates ANDROID_DEVICE_OWNER_LOCK)
 *   Owner (session):  GET /commands/:id (live status; only server-verified evidence is execution_confirmed)
 *   Staff:            GET /audit/verify
 *
 * A device is trusted only through R6; nothing here can mark a device verified. An owner command needs the owner session, a verified
 * and fresh device, MFA step-up for sensitive actions, no ownership dispute, a low risk score, and a different current device.
 */
const express = require('express');
const { enqueue, pull, acknowledge } = require('./commands.cjs');
const { recordCommandResult } = require('./command-results.cjs');
const hardening = require('./hardening.cjs');
const { reportDeviceRisk } = require('./trust.cjs');
const { verifyChain, appendAudit } = require('./audit.cjs');
const { newId, httpError, transaction } = require('./util.cjs');
const checkpoints = require('./checkpoints.cjs');
const androidLock = require('./android-lock.cjs');
const { createWakeOutbox, setCurrent: setCurrentWakeOutbox } = require('./wake-outbox.cjs');
const { commandStatus } = require('./command-status.cjs');
const protectionSettings = require('../services/protection-settings');
const patps = require('../services/patps');
const { createPatpsService } = require('../patps/service');
const { createRealAdapters } = require('../patps/real-adapters');
const engineRoutes = require('../patps-engines/routes');
const arpeRoutes = require('../patps-engines/arpe-routes');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v));
const CLASSIFICATIONS = new Set(['evidence', 'telemetry', 'ownership', 'police-report']);

// Maps the live auth session onto the policy's step-up input. Never blocks: the policy decides which actions need MFA.
function createStepUpResolver(pool) {
  return async (req, _res, next) => {
    try {
      req.stepUp = undefined;
      if (req.auth?.sessionId) {
        const r = await pool.query(`SELECT last_step_up_at, mfa_verified_at FROM auth_sessions WHERE id=$1 AND "userId"=$2 AND revoked_at IS NULL`, [req.auth.sessionId, req.auth.userId]);
        const row = r.rows[0];
        if (row?.mfa_verified_at && row.last_step_up_at && new Date(row.mfa_verified_at).getTime() >= new Date(row.last_step_up_at).getTime() - 1000) req.stepUp = { verifiedAt: row.mfa_verified_at, method: 'mfa' };
        else if (row?.last_step_up_at) req.stepUp = { verifiedAt: row.last_step_up_at, method: 'password-only' };
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

function createR7({ pool, requireUser, requireSignedAgent, requireDeviceAgent = requireSignedAgent, resolveStepUp, rateLimit, requireStaff, getCurrentDeviceId, checkpointKey = null, push = require('../services/push-fcm'), wakeOutbox = null }) {
  for (const [k, v] of Object.entries({ pool, requireUser, requireSignedAgent, resolveStepUp, rateLimit, requireStaff })) if (!v) throw new Error(`Missing R7 integration dependency: ${k}`);
  const r = express.Router();
  r.use(rateLimit);

  // New work for a device sends it a data-only "check in" push (services/push-fcm). The push carries no command: the agent still pulls over the
  // signed API, so a forged or replayed push can at most make it ask. Best effort and after the commit: a push problem never fails the request.
  const wake = (ownerId, deviceId, reason) => { Promise.resolve().then(() => push.wakeDevice(ownerId, deviceId, reason)).catch(() => {}); };
  // Queued commands are woken through the durable outbox (committed with the command); the caller starts its timer (r.wakeOutbox.start()).
  const outbox = wakeOutbox || createWakeOutbox({ pool, push });
  setCurrentWakeOutbox(outbox);
  r.wakeOutbox = outbox;
  const wakeForCommand = (out, ownerId, deviceId) => {
    if (out.wake === 'outbox') outbox.kick();
    else if (out.wake === 'direct') wake(ownerId, deviceId, 'COMMAND'); // outbox table not installed yet
  };

  const actorOf = (req) => ({
    id: String(req.user.id),
    suspended: Boolean(req.user.operations_suspended),
    deleted: Boolean(req.user.account_deleted_at),
    // Client-supplied (the same hint the existing same-device rule uses): a safety rule for the owner's own devices, not an authentication boundary.
    currentDeviceId: getCurrentDeviceId ? getCurrentDeviceId(req) : '',
  });

  r.post('/devices/:deviceId/commands', requireUser, resolveStepUp, express.json({ limit: '8kb' }), wrap(async (req, res) => {
    const out = await enqueue({ pool, actor: actorOf(req), deviceId: req.params.deviceId, action: req.body?.action, requestKey: req.get('Idempotency-Key'), stepUp: req.stepUp, payload: req.body?.payload });
    wakeForCommand(out, String(req.user.id), req.params.deviceId);
    res.status(202).json({ id: out.id, status: out.state, expiresAt: out.expires_at });
  }));

  // Anti-theft hardening: the owner requests (MFA step-up, attested device); the signed device reports what Android returned. See r7/hardening.cjs.
  r.put('/devices/:deviceId/hardening', requireUser, resolveStepUp, express.json({ limit: '4kb' }), wrap(async (req, res) => {
    const out = await hardening.request({ pool, actor: actorOf(req), deviceId: req.params.deviceId, restrictions: req.body?.restrictions, frpAccounts: req.body?.frpAccounts, stepUp: req.stepUp });
    wake(String(req.user.id), req.params.deviceId, 'HARDENING');
    res.status(202).json(out);
  }));
  r.get('/devices/:deviceId/hardening', requireUser, wrap(async (req, res) => {
    res.json(await hardening.status({ pool, actor: actorOf(req), deviceId: req.params.deviceId }));
  }));

  r.get('/devices/:deviceId/trust', requireUser, wrap(async (req, res) => {
    const q = await pool.query('SELECT device_id,state,risk_score,attested_at,last_verified_at FROM r7.device_trust WHERE device_id=$1 AND owner_id=$2', [req.params.deviceId, String(req.user.id)]);
    if (!q.rowCount) return res.status(404).json({ code: 'NOT_FOUND' });
    return res.json(q.rows[0]);
  }));

  r.get('/commands/:commandId', requireUser, wrap(async (req, res) => {
    if (!isUuid(req.params.commandId)) throw httpError(404, 'NOT_FOUND');
    const status = await commandStatus(pool, { ownerId: String(req.user.id), commandId: req.params.commandId });
    if (!status) throw httpError(404, 'NOT_FOUND');
    res.set('Cache-Control', 'no-store').json(status);
  }));

  r.get('/devices/:deviceId/commands', requireUser, wrap(async (req, res) => {
    const q = await pool.query(`SELECT id,action,state,expires_at,acknowledged_at,result_code,created_at FROM r7.commands WHERE device_id=$1 AND owner_id=$2 ORDER BY created_at DESC LIMIT 50`, [req.params.deviceId, String(req.user.id)]);
    res.json({ commands: q.rows });
  }));

  // ---- device side: every route requires the R6 signature (req.verifiedDevice is set only by that check)
  const needDevice = (req) => {
    if (!req.verifiedDevice?.deviceId || !req.verifiedDevice?.keyId) throw httpError(403, 'ATTESTATION_REQUIRED', 'Unverified device');
    return req.verifiedDevice;
  };
  r.post('/agent/commands/pull', requireDeviceAgent, wrap(async (req, res) => {
    const device = needDevice(req);
    res.json({ commands: await pull({ pool, deviceId: device.deviceId, keyId: device.keyId, agentApp: req.auth?.deviceAuthenticated === true }) });
  }));
  r.post('/agent/commands/:commandId/ack', requireDeviceAgent, express.json({ limit: '4kb' }), wrap(async (req, res) => {
    const device = needDevice(req);
    if (!isUuid(req.params.commandId)) throw httpError(404, 'NOT_FOUND');
    res.json(await acknowledge({ pool, deviceId: device.deviceId, commandId: req.params.commandId, receiptHash: req.body?.receiptHash, outcome: req.body?.outcome, resultCode: req.body?.resultCode, verifiedKeyId: device.keyId }));
  }));
  // Signed execution evidence for a command the device already acknowledged (R6 signature, hardware-attested key). The server judges the
  // evidence; only a "verified" verdict can complete an automation that asked for the lock. A failure to tell automations never hides the result.
  r.post('/agent/commands/:commandId/result', requireDeviceAgent, express.json({ limit: '4kb' }), wrap(async (req, res) => {
    const device = needDevice(req);
    if (!isUuid(req.params.commandId)) throw httpError(404, 'NOT_FOUND');
    const out = await recordCommandResult({ pool, deviceId: device.deviceId, commandId: req.params.commandId, evidence: req.body?.evidence, verifiedKeyId: device.keyId });
    if (!out.duplicate) {
      try {
        const { createEngine } = require('../automation/user-automation-engine');
        await createEngine({ database: pool }).recordDeviceEvidence({ commandId: req.params.commandId, verified: out.outcome === 'verified', reasons: out.reasons });
      } catch (error) { console.error('[r7] automation was not told about the command result:', error.message); }
    }
    res.json({ outcome: out.outcome, reasons: out.reasons });
  }));
  // The agent registers (or rotates) its Firebase token. The owner comes from the device's trust record, never from the request.
  r.post('/agent/push-token', requireDeviceAgent, express.json({ limit: '6kb' }), wrap(async (req, res) => {
    const device = needDevice(req);
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (token.length < 20 || token.length > 4096 || !/^[A-Za-z0-9_:.\-]+$/.test(token)) throw httpError(400, 'BAD_TOKEN', 'A valid push token is required');
    const trust = (await pool.query('SELECT owner_id, state FROM r7.device_trust WHERE device_id=$1', [device.deviceId])).rows[0];
    if (trust?.state !== 'verified') throw httpError(403, 'DEVICE_NOT_VERIFIED', 'Device is not verified');
    await push.registerToken({ userId: trust.owner_id, deviceId: device.deviceId, token, platform: 'android' });
    res.json({ registered: true, pushEnabled: push.enabled() });
  }));
  // The agent's own signed observation of its management state. ANDROID_DEVICE_OWNER_LOCK is queued only after a fresh DEVICE_OWNER report from the current key.
  r.post('/agent/management-state', requireDeviceAgent, express.json({ limit: '2kb' }), wrap(async (req, res) => {
    const device = needDevice(req);
    res.json(await androidLock.recordManagementState({ pool, deviceId: device.deviceId, verifiedKeyId: device.keyId, report: req.body?.report }));
  }));
  r.post('/agent/hardening/pull', requireDeviceAgent, wrap(async (req, res) => {
    res.json(await hardening.forAgent({ pool, deviceId: needDevice(req).deviceId }));
  }));
  r.post('/agent/hardening/report', requireDeviceAgent, express.json({ limit: '4kb' }), wrap(async (req, res) => {
    const device = needDevice(req);
    res.json({ verdict: await hardening.recordReport({ pool, deviceId: device.deviceId, report: req.body?.report, verifiedKeyId: device.keyId }) });
  }));
  // Device protection settings: the device fetches what the owner chose and reports what it really applied (only a report for the current version confirms anything).
  r.post('/agent/protection-settings/pull', requireSignedAgent, wrap(async (req, res) => {
    res.json(await protectionSettings.forAgent(pool, { deviceId: needDevice(req).deviceId }));
  }));
  r.post('/agent/protection-settings/ack', requireSignedAgent, express.json({ limit: '4kb' }), wrap(async (req, res) => {
    res.json(await protectionSettings.recordAgentReport(pool, { deviceId: needDevice(req).deviceId, version: req.body?.version, applied: req.body?.applied }));
  }));
  // PATPS capability evidence: what the device agent claims. The server never treats a claim as verified; verification comes only from the R7 trust record.
  // PATPS managed theft protection: the device collects Prevent Wipe / Remote Wipe commands and answers with a receipt signed by its hardware key.
  const wipeService = createPatpsService({ pool, adapters: createRealAdapters({ pool }) });
  r.post('/agent/patps/commands/pull', requireSignedAgent, wrap(async (req, res) => {
    res.json({ commands: await wipeService.pull({ deviceId: needDevice(req).deviceId }) });
  }));
  r.post('/agent/patps/commands/:commandId/receipt', requireSignedAgent, express.json({ limit: '8kb' }), wrap(async (req, res) => {
    if (!isUuid(req.params.commandId)) throw httpError(404, 'NOT_FOUND');
    res.json(await wipeService.receipt({ deviceId: needDevice(req).deviceId, commandId: req.params.commandId, body: req.body }));
  }));
  // PATPS Real-Time Endpoint Protection: signed endpoint events and disk-encryption posture from the enrolled device (one transaction per request).
  r.post('/agent/rep/events', requireSignedAgent, express.json({ limit: '64kb' }), (req, res) => { needDevice(req); return engineRoutes.repIngest()(req, res); });
  // PATPS ARPE: device-reported management signals (never reset/attestation claims about itself) and signed policy receipts.
  r.post('/agent/arpe/signals', requireSignedAgent, express.json({ limit: '8kb' }), (req, res) => { needDevice(req); return arpeRoutes.agentSignal()(req, res); });
  r.post('/agent/arpe/commands/pull', requireSignedAgent, express.json({ limit: '1kb' }), (req, res) => { needDevice(req); return arpeRoutes.agentPull()(req, res); });
  r.post('/agent/arpe/policy-receipt', requireSignedAgent, express.json({ limit: '8kb' }), (req, res) => { needDevice(req); return arpeRoutes.agentPolicyReceipt()(req, res); });
  r.post('/agent/rep/disk-posture', requireSignedAgent, express.json({ limit: '16kb' }), (req, res) => { needDevice(req); return engineRoutes.repDiskPosture()(req, res); });
  r.post('/agent/capabilities', requireSignedAgent, express.json({ limit: '4kb' }), wrap(async (req, res) => {
    res.json(await patps.reportCapabilities(pool, { deviceId: needDevice(req).deviceId, input: req.body }));
  }));
  r.post('/agent/risk-events', requireSignedAgent, express.json({ limit: '4kb' }), wrap(async (req, res) => {
    const out = await reportDeviceRisk({ pool, deviceId: needDevice(req).deviceId, signals: req.body?.signals });
    res.status(202).json({ accepted: true, score: out.score, level: out.level });
  }));

  // ---- owner side: incidents, alerts, evidence metadata
  r.get('/incidents', requireUser, wrap(async (req, res) => {
    const q = await pool.query('SELECT id,device_id,severity,status,category,created_at,resolved_at FROM r7.incidents WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 50', [String(req.user.id)]);
    res.json({ incidents: q.rows });
  }));
  r.get('/alerts', requireUser, wrap(async (req, res) => {
    const q = await pool.query('SELECT id,incident_id,severity,title,status,created_at FROM r7.security_alerts WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 50', [String(req.user.id)]);
    res.json({ alerts: q.rows });
  }));
  r.post('/incidents/:id/resolve', requireUser, wrap(async (req, res) => {
    if (!isUuid(req.params.id)) throw httpError(404, 'NOT_FOUND');
    await transaction(pool, async (c) => {
      const q = await c.query(`UPDATE r7.incidents SET status='resolved', resolved_at=now() WHERE id=$1 AND owner_id=$2 AND status<>'resolved' RETURNING id`, [req.params.id, String(req.user.id)]);
      if (!q.rowCount) throw httpError(404, 'NOT_FOUND');
      await c.query(`UPDATE r7.security_alerts SET status='closed' WHERE incident_id=$1`, [req.params.id]);
      await appendAudit(c, { ownerId: String(req.user.id), type: 'INCIDENT_RESOLVED', objectId: req.params.id });
    });
    res.json({ resolved: true });
  }));
  r.post('/incidents/:id/evidence', requireUser, express.json({ limit: '8kb' }), wrap(async (req, res) => {
    const b = req.body || {};
    if (!isUuid(req.params.id)) throw httpError(404, 'NOT_FOUND');
    if (typeof b.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(b.sha256) || typeof b.objectRef !== 'string' || !/^vault:[a-zA-Z0-9/_-]{1,256}$/.test(b.objectRef) || !CLASSIFICATIONS.has(b.classification)) throw httpError(400, 'INVALID_EVIDENCE');
    const days = b.retentionDays == null ? null : Number(b.retentionDays);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) throw httpError(400, 'INVALID_EVIDENCE');
    const owner = String(req.user.id);
    const out = await transaction(pool, async (c) => {
      const incident = await c.query('SELECT 1 FROM r7.incidents WHERE id=$1 AND owner_id=$2', [req.params.id, owner]);
      if (!incident.rowCount) throw httpError(404, 'NOT_FOUND');
      const id = newId();
      await c.query(`INSERT INTO r7.evidence(id,owner_id,incident_id,object_ref,sha256,classification,retention_until) VALUES($1,$2,$3,$4,$5,$6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(days => $7::int) END)`, [id, owner, req.params.id, b.objectRef, b.sha256, b.classification, days]);
      await appendAudit(c, { ownerId: owner, type: 'EVIDENCE_REGISTERED', objectId: id, details: { incidentId: req.params.id, sha256: b.sha256 } });
      return { id };
    });
    res.status(201).json(out);
  }));

  // ---- staff: tamper check of the audit chain
  r.get('/audit/verify', requireUser, requireStaff, wrap(async (_req, res) => { res.json(await verifyChain(pool)); }));
  // Signed checkpoints of the audit chain (needs R7_CHECKPOINT_PRIVATE_KEY_PEM / _FILE). Export them, with the public key, to storage this API cannot rewrite.
  r.post('/audit/checkpoint', requireUser, requireStaff, wrap(async (_req, res) => { res.status(201).json(await checkpoints.createCheckpoint(pool, checkpointKey)); }));
  r.get('/audit/checkpoints/verify', requireUser, requireStaff, wrap(async (_req, res) => {
    if (!checkpointKey) throw httpError(503, 'CHECKPOINT_KEY_UNAVAILABLE', 'No checkpoint signing key is configured');
    res.json(await checkpoints.verifyCheckpoints(pool, checkpointKey.publicKey));
  }));
  r.get('/audit/checkpoints/export', requireUser, requireStaff, wrap(async (_req, res) => {
    if (!checkpointKey) throw httpError(503, 'CHECKPOINT_KEY_UNAVAILABLE', 'No checkpoint signing key is configured');
    res.json(await checkpoints.exportCheckpoints(pool, checkpointKey));
  }));

  r.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
    return res.status(status).json({ code: status === 500 ? 'INTERNAL_ERROR' : err.code || 'BAD_REQUEST', message: status === 500 ? 'Request could not be completed' : err.message || 'Request rejected' });
  });
  return r;
}

module.exports = { createR7, createStepUpResolver };
