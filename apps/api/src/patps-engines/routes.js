'use strict';
/**
 * Routes for the PATPS engines.
 *   SIL  POST /sil/commands                                package router, as shipped. Signs and queues a device command only after SIL policy and R6/R7 agree;
 *                                                          with no KMS key it cannot sign, and destructive actions stay off.
 *   DFE  POST /dfe/files/:objectId/encrypt                 encrypts an application file and stores only ciphertext + wrapped key (owner session)
 *        GET  /dfe/files/:objectId                         metadata; POST .../decrypt needs a fresh MFA step-up; POST .../verify proves recovery without returning data
 *        POST /dfe/keys/rotate                             re-wraps every object under the current key: a SIL KEY_ROTATION decision, MFA step-up, audited
 *        GET  /dfe/status, GET /dfe/devices/:id/encryption-status
 *   REP  GET  /rep/devices/:id/status, GET /rep/devices/:id/incidents, POST /rep/incidents/:id/status   (owner)
 *        POST /r7/agent/rep/events, POST /r7/agent/rep/disk-posture                                  (R6-signed device; mounted in r7/router.cjs)
 * REP and DFE use the packages' services and rules inside one database transaction per request; the packages' own routers answer before any commit, so they are not mounted.
 */
const crypto = require('crypto');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const engines = require('./load');
const {fail, inTransaction, loadTrustedDevice, appendEngineAudit, verifySilChain} = require('./shared');
const {createRepPorts} = require('./rep-ports');
const {createDfePorts, createKeyWrapper} = require('./dfe-ports');
const {createSilPorts} = require('./sil-ports');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PLAINTEXT = 8 * 1024 * 1024;
const tenantOf = (req) => String(req.auth.userId);
const FORBIDDEN = new Set(['TENANT_MISMATCH', 'DEVICE_REVOKED', 'SERVICE_SCOPE_DENIED', 'MISSING_SECURITY_CONTEXT']);

/** Package services throw plain `new Error("SOME_CODE")`; this turns those and our own errors into a sanitized response. */
function respond(res, error) {
  const code = String(error?.code || error?.message || '');
  let status = error?.status;
  if (!status) {
    if (/^(FRESH_STEP_UP_REQUIRED|MANAGED_ENROLLMENT_REQUIRED|FRESH_ATTESTATION_REQUIRED|SAME_DEVICE_OR_TRUSTED_SESSION_REQUIRED|R6_R7_RECOVERY_APPROVAL_REQUIRED|VERIFIED_BACKUP_REQUIRED|INDEPENDENT_SECOND_APPROVER_REQUIRED|RECOVERY_AUTHORIZATION_REQUIRED)$/.test(code) || FORBIDDEN.has(code)) status = 403;
    else if (code === 'REMOTE_WIPE_DISABLED') status = 503;
    else if (code === 'DEVICE_NOT_TRUSTED_OR_ATTESTATION_STALE' || code === 'INVALID_EVENT_SIGNATURE' || code === 'UNTRUSTED_DISK_POSTURE') status = 401; // specific codes first: INVALID_EVENT_SIGNATURE would otherwise match the generic INVALID_ rule below
    else if (/^(INVALID_|UNSUPPORTED_|MALFORMED_)/.test(code)) status = 400;
    else if (code === 'EVENT_REPLAY_DETECTED' || code === 'COMMAND_REPLAY_DETECTED' || code === 'CIPHERTEXT_AUTHENTICATION_FAILED' || code === 'INVALID_DATA_KEY') status = 409;
    else if (code === 'EVENT_TIMESTAMP_INVALID' || code === 'DISK_POSTURE_STALE') status = 422;
  }
  if (status && status < 500) return res.status(status).json({code: /^[A-Z0-9_]+$/.test(code) ? code : 'REQUEST_REJECTED', error: error.detail || (/^[A-Z0-9_]+$/.test(code) ? code.replace(/_/g, ' ').toLowerCase() : 'The request was rejected.')});
  if (status === 503) return res.status(503).json({code: /^[A-Z0-9_]+$/.test(code) ? code : 'UNAVAILABLE', error: error.detail || 'This security operation is unavailable.'});
  console.error(`[patps-engines] ${String(error?.stack || error).slice(0, 300)}`);
  return res.status(503).json({code: 'PATPS_ENGINE_UNAVAILABLE', error: 'This security operation is unavailable.'});
}
const guard = (fn) => async (req, res) => { try { res.set('Cache-Control', 'no-store'); return await fn(req, res); } catch (e) { return respond(res, e); } };

async function mfaFreshOr403(req) {
  const row = (await pool.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`, [String(req.auth.sessionId || ''), tenantOf(req)])).rows[0];
  const at = new Date(row?.mfa_verified_at || 0).getTime();
  if (!Number.isFinite(at) || at > Date.now() || Date.now() - at > 5 * 60 * 1000) throw fail(403, 'MFA_STEP_UP_REQUIRED', 'Verify using MFA or a registered passkey before continuing.');
}

const wrapper = () => createKeyWrapper(process.env);
const fileService = () => new (engines.dfe().crypto.FileEncryptionService)(wrapper());

// ---------------------------------------------------------------------------------------------------------------- owner router
const router = Router();

// ---- SIL: the package router as shipped, with a per-request service over the real ports
router.use('/sil', requireAuth, (req, res, next) => {
  try {
    req.silIdentity = {sessionId: String(req.auth.sessionId || ''), tenantId: tenantOf(req)};
    const sil = engines.sil();
    const service = new sil.service.SecurityIsolationService(createSilPorts({pool, req}), process.env.SIL_SIGNING_KID || 'unconfigured', process.env.SIL_AUDIENCE || 'isavecloud-device-agent', process.env.SIL_POLICY_VERSION || '1');
    return sil.router.createSilRouter(service, (_q, _s, n) => n())(req, res, next);
  } catch (e) { return respond(res, e); }
}, (error, _req, res, _next) => respond(res, error)); // the package router passes its errors to next(); they get the same sanitized answer
router.get('/sil/audit/verify', requireAuth, guard(async (req, res) => res.json(await verifySilChain(pool, tenantOf(req)))));

// ---- DFE
router.post('/dfe/files/:objectId/encrypt', requireAuth, guard(async (req, res) => {
  const tenantId = tenantOf(req); const objectId = req.params.objectId.toLowerCase();
  if (!UUID.test(objectId)) throw fail(400, 'INVALID_OBJECT_ID', 'The object id must be a UUID.');
  if (typeof req.body?.base64Content !== 'string' || !req.body.base64Content) throw fail(400, 'INVALID_ENCRYPTION_INPUT', 'base64Content is required.');
  const plaintext = Buffer.from(req.body.base64Content, 'base64');
  if (!plaintext.length) throw fail(400, 'INVALID_ENCRYPTION_INPUT', 'The content is empty.');
  if (plaintext.length > MAX_PLAINTEXT) throw fail(413, 'OBJECT_TOO_LARGE_USE_STREAMING', 'Objects over 8 MiB need the streaming path, which is not built yet.');
  const out = await inTransaction(pool, async (client) => {
    const ports = createDfePorts({client, audit: (e) => appendEngineAudit(client, e)});
    await ports.requireOwnerOrAuthorizedAdmin(tenantId, tenantId, objectId);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`dfe:${tenantId}:${objectId}`]);
    if ((await client.query('SELECT 1 FROM dfe_encrypted_objects WHERE tenant_id = $1 AND object_id = $2', [tenantId, objectId])).rowCount) throw fail(409, 'OBJECT_EXISTS', 'An encrypted object with this id already exists. Objects are immutable; use a new id.');
    const enc = await fileService().encrypt({tenantId, objectId, plaintext});
    await client.query(
      `INSERT INTO dfe_encrypted_objects (tenant_id, object_id, algorithm, kid, wrapped_key, nonce, auth_tag, ciphertext, plaintext_bytes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [tenantId, objectId, enc.algorithm, enc.kid, enc.wrappedKey, enc.nonce, enc.authTag, enc.ciphertext, plaintext.length, tenantId]);
    await ports.appendAudit({tenantId, actorId: tenantId, action: 'FILE_ENCRYPTED', objectId, outcome: 'SUCCESS'});
    return {objectId, algorithm: enc.algorithm, kid: enc.kid, plaintextBytes: plaintext.length, wrappedKeyStored: true};
  });
  plaintext.fill(0);
  return res.status(201).json(out);
}));

async function loadObject(db, tenantId, objectId) {
  if (!UUID.test(objectId)) throw fail(400, 'INVALID_OBJECT_ID');
  const row = (await db.query('SELECT * FROM dfe_encrypted_objects WHERE tenant_id = $1 AND object_id = $2', [tenantId, objectId.toLowerCase()])).rows[0];
  if (!row) throw fail(404, 'OBJECT_NOT_FOUND');
  return row;
}
const toEncrypted = (row) => ({version: 1, algorithm: row.algorithm, tenantId: row.tenant_id, objectId: row.object_id, kid: row.kid, wrappedKey: row.wrapped_key, nonce: row.nonce, authTag: row.auth_tag, ciphertext: row.ciphertext});

router.get('/dfe/files/:objectId', requireAuth, guard(async (req, res) => {
  const row = await loadObject(pool, tenantOf(req), req.params.objectId);
  return res.json({objectId: row.object_id, algorithm: row.algorithm, kid: row.kid, plaintextBytes: row.plaintext_bytes, createdAt: row.created_at, rewrappedAt: row.rewrapped_at});
}));

router.post('/dfe/files/:objectId/decrypt', requireAuth, guard(async (req, res) => {
  await mfaFreshOr403(req);
  const tenantId = tenantOf(req);
  const out = await inTransaction(pool, async (client) => {
    const row = await loadObject(client, tenantId, req.params.objectId);
    const plain = await fileService().decrypt(toEncrypted(row));
    await appendEngineAudit(client, {tenantId, actorId: tenantId, action: 'FILE_DECRYPTED', outcome: 'SUCCESS', reason: `object ${row.object_id}`});
    return plain;
  });
  return res.json({objectId: req.params.objectId.toLowerCase(), base64Content: out.toString('base64')});
}));

// Recovery readiness for one object: the data key can be unwrapped and the ciphertext authenticates. Nothing is returned except yes/no.
router.post('/dfe/files/:objectId/verify', requireAuth, guard(async (req, res) => {
  const tenantId = tenantOf(req);
  const out = await inTransaction(pool, async (client) => {
    const row = await loadObject(client, tenantId, req.params.objectId);
    let recoverable = true; let reason = null;
    try { (await fileService().decrypt(toEncrypted(row))).fill(0); } catch (e) { recoverable = false; reason = String(e.code || e.message || 'UNREADABLE').slice(0, 60); }
    await appendEngineAudit(client, {tenantId, actorId: tenantId, action: 'FILE_RECOVERY_VERIFIED', outcome: recoverable ? 'RECOVERABLE' : 'NOT_RECOVERABLE', reason: reason || `object ${row.object_id}`});
    return {objectId: row.object_id, recoverable, reason};
  });
  return res.json(out);
}));

// Key rotation is a SIL decision (fresh step-up, signed audit) and then re-wraps every data key under the current wrapping key. Ciphertext is not touched.
router.post('/dfe/keys/rotate', requireAuth, guard(async (req, res) => {
  const tenantId = tenantOf(req); const requestId = String(req.body?.requestId || '');
  const reason = String(req.body?.reason || '').trim();
  const sil = engines.sil();
  const ports = createSilPorts({pool, req});
  const actor = await ports.loadActorFromTrustedSession(String(req.auth.sessionId || ''));
  const pseudo = {id: `dfe:${tenantId}`, tenantId, ownerId: tenantId, managed: false, attested: false, revoked: false, publicKeyThumbprint: ''}; // not a device: a tenant-wide key operation
  const decision = sil.policy.evaluateSensitiveAction({actor, device: pseudo, action: 'KEY_ROTATION', now: new Date(), requestId, reason});
  await ports.appendImmutableAudit({tenantId, actorId: actor.id, deviceId: null, action: 'KEY_ROTATION', outcome: decision.allowed ? 'AUTHORIZED' : 'DENIED', reason: decision.code});
  if (!decision.allowed) throw fail(403, decision.code);
  const w = wrapper();
  const result = await inTransaction(pool, async (client) => {
    const rows = (await client.query('SELECT * FROM dfe_encrypted_objects WHERE tenant_id = $1 AND kid <> $2 FOR UPDATE', [tenantId, w.currentKid || ''])).rows;
    let rewrapped = 0;
    for (const row of rows) {
      const dek = await w.unwrapDataKey(tenantId, row.object_id, row.kid, Buffer.from(row.wrapped_key, 'base64'));
      try {
        const next = await w.wrapDataKey(tenantId, row.object_id, dek);
        await client.query('UPDATE dfe_encrypted_objects SET kid = $3, wrapped_key = $4, rewrapped_at = now() WHERE tenant_id = $1 AND object_id = $2', [tenantId, row.object_id, next.kid, next.wrappedKey.toString('base64')]);
        rewrapped += 1;
      } finally { dek.fill(0); }
    }
    await appendEngineAudit(client, {tenantId, actorId: actor.id, action: 'KEY_ROTATION', outcome: 'COMPLETED', reason: `rewrapped ${rewrapped} object(s)`});
    return {rewrapped, currentKid: w.currentKid};
  });
  return res.json(result);
}));

router.get('/dfe/status', requireAuth, guard(async (req, res) => {
  const tenantId = tenantOf(req); const w = wrapper();
  const rows = (await pool.query('SELECT kid, count(*)::int AS n FROM dfe_encrypted_objects WHERE tenant_id = $1 GROUP BY kid', [tenantId])).rows;
  return res.json({keyManagement: w.kind, currentKid: w.currentKid, objects: rows.reduce((n, r) => n + r.n, 0), byKid: rows, needsRewrap: rows.filter((r) => r.kid !== w.currentKid).reduce((n, r) => n + r.n, 0),
    notes: ['Full-disk encryption is done by the operating system. iSaveCloud only records what the device reports.', w.kind === 'local-dev' ? 'A local development key is in use. Production needs a KMS key.' : null].filter(Boolean)});
}));

router.get('/dfe/devices/:deviceId/encryption-status', requireAuth, guard(async (req, res) => {
  const tenantId = tenantOf(req);
  const device = await loadTrustedDevice(pool, tenantId, req.params.deviceId);
  if (!device) throw fail(404, 'DEVICE_NOT_FOUND');
  const posture = await createDfePorts({client: pool, audit: async () => {}}).latestDiskPosture(tenantId, device.deviceId);
  return res.json({posture, policy: engines.dfe().policy.evaluateDiskEncryption(posture)});
}));

// ---- REP (owner side)
router.get('/rep/devices/:deviceId/status', requireAuth, guard(async (req, res) => {
  const tenantId = tenantOf(req);
  const device = await loadTrustedDevice(pool, tenantId, req.params.deviceId);
  if (!device) throw fail(404, 'DEVICE_NOT_FOUND');
  const beat = (await pool.query(`SELECT max(occurred_at) AS at FROM endpoint_security_events WHERE tenant_id = $1 AND device_id = $2 AND event_type = 'HEARTBEAT'`, [tenantId, device.deviceId])).rows[0]?.at;
  const last = (await pool.query('SELECT max(received_at) AS at FROM endpoint_security_events WHERE tenant_id = $1 AND device_id = $2', [tenantId, device.deviceId])).rows[0]?.at;
  const open = (await pool.query(`SELECT id, incident_type, severity, status, rationale, created_at, updated_at FROM endpoint_security_incidents WHERE tenant_id = $1 AND device_id = $2 AND status IN ('OPEN','TRIAGED') ORDER BY created_at DESC LIMIT 20`, [tenantId, device.deviceId])).rows;
  const fresh = beat && Date.now() - new Date(beat).getTime() < 15 * 60 * 1000;
  const attestedNow = Boolean(device.attested && device.attestedAt && Date.now() - device.attestedAt.getTime() < 15 * 60 * 1000); // the REP engine's own freshness rule
  // A healthy last report is never enough: monitoring counts only while the device is attested right now and its heartbeat is recent.
  const monitoring = !beat ? 'no_agent' : fresh && attestedNow ? 'active' : 'stale';
  return res.json({deviceId: device.deviceId, platform: device.platform, monitoring, lastHeartbeatAt: beat ? new Date(beat).toISOString() : null, lastEventAt: last ? new Date(last).toISOString() : null, attested: attestedNow, openIncidents: open,
    notes: ['This reflects events a signed agent sent. It is not an antivirus result and not proof the device is clean.']});
}));

router.get('/rep/devices/:deviceId/incidents', requireAuth, guard(async (req, res) => {
  const tenantId = tenantOf(req);
  if (!(await loadTrustedDevice(pool, tenantId, req.params.deviceId))) throw fail(404, 'DEVICE_NOT_FOUND');
  const rows = (await pool.query('SELECT id, incident_type, severity, status, rationale, created_at, updated_at FROM endpoint_security_incidents WHERE tenant_id = $1 AND device_id = $2 ORDER BY created_at DESC LIMIT 50', [tenantId, req.params.deviceId])).rows;
  return res.json({items: rows});
}));

// The owner can acknowledge or close an incident. CONTAINED is not offered: automated containment is disabled until it is separately certified.
router.post('/rep/incidents/:id/status', requireAuth, guard(async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  if (!['TRIAGED', 'RESOLVED'].includes(status)) throw fail(400, 'INVALID_STATUS', 'Status must be TRIAGED or RESOLVED.');
  if (!UUID.test(req.params.id)) throw fail(404, 'INCIDENT_NOT_FOUND');
  const tenantId = tenantOf(req);
  const out = await inTransaction(pool, async (client) => {
    const row = (await client.query('UPDATE endpoint_security_incidents SET status = $3, updated_at = now() WHERE id = $1 AND tenant_id = $2 RETURNING id, device_id, incident_type, status', [req.params.id, tenantId, status])).rows[0];
    if (!row) throw fail(404, 'INCIDENT_NOT_FOUND');
    await appendEngineAudit(client, {tenantId, actorId: tenantId, deviceId: row.device_id, action: 'INCIDENT_STATUS_CHANGED', outcome: status, reason: row.incident_type});
    return row;
  });
  return res.json(out);
}));

// ------------------------------------------------------------------------------------------------------- device (R6-signed) handlers
/** POST /r7/agent/rep/events: { event, rawBody } with the signature of rawBody in the x-event-signature header. One transaction: event, id reservation, incident, audit. */
/** The signed text is the truth: the event or posture is parsed from `rawBody` (what the device signed), never taken from a separate field a caller could vary. */
function signedContent(req) {
  const raw = req.body?.rawBody;
  if (typeof raw !== 'string' || !raw || raw.length > 60000) throw fail(400, 'INVALID_REQUEST', 'rawBody (the signed JSON text) is required.');
  let value;
  try { value = JSON.parse(raw); } catch { throw fail(400, 'INVALID_REQUEST', 'rawBody must be JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail(400, 'INVALID_REQUEST', 'rawBody must be a JSON object.');
  return {raw, value};
}

function repIngest() {
  return async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const deviceId = req.verifiedDevice.deviceId;
      const {raw, value} = signedContent(req);
      const out = await inTransaction(pool, async (client) => {
        const service = new (engines.rep().service.RealTimeProtectionService)(createRepPorts({client, verifiedDeviceId: deviceId}));
        return service.ingest({credential: 'r6-signed', deviceId, event: value, rawBody: raw, signature: String(req.header('x-event-signature') || '')});
      });
      return res.status(202).json(out);
    } catch (e) { return respond(res, e); }
  };
}
function repDiskPosture() {
  return async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const deviceId = req.verifiedDevice.deviceId;
      const {raw, value} = signedContent(req);
      await inTransaction(pool, async (client) => {
        const service = new (engines.rep().service.RealTimeProtectionService)(createRepPorts({client, verifiedDeviceId: deviceId}));
        return service.reportDiskPosture({credential: 'r6-signed', deviceId, posture: value, rawBody: raw, signature: String(req.header('x-event-signature') || '')});
      });
      return res.status(202).json({accepted: true});
    } catch (e) { return respond(res, e); }
  };
}

module.exports = router;
module.exports.repIngest = repIngest;
module.exports.repDiskPosture = repDiskPosture;
module.exports.respond = respond;
