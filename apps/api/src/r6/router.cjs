'use strict';
/**
 * R6 device attestation + signed device-agent requests for the live Express/pg app.
 *
 *   POST /device-agent/attestation/challenge   owner session + device ownership -> single-use challenge (5 min)
 *   POST /device-agent/attestation/enroll      owner step-up + platform attestation -> device key (rotation revokes the old key)
 *   POST /device-agent/attestation/revoke      owner step-up -> device must re-enroll (lost-device / compromise recovery)
 *   GET  /device-agent/attestation/status      is this device enrolled
 *
 * enforceAgentSignature() guards every other /device-agent/* endpoint. Modes (R6_AGENT_SIGNING):
 *   off       no enforcement (local development only)
 *   enrolled  DEFAULT. A device with an active key MUST sign every request (no downgrade); unenrolled devices still pass
 *   required  every device-agent request must come from an enrolled device
 */
const crypto = require('node:crypto');
const { hash, canonical, verifyP256, spkiFingerprint } = require('./crypto.cjs');
const { createConfiguredVerifiers } = require('./providers.cjs');
const { verifyAppleAssertion } = require('./appleAppAttest.cjs');
const { externalTarget } = require('./path.cjs');
const { createPgLimiter, rateLimit } = require('./limits.cjs');
const agentApplications = require('./agent-applications.cjs');

const CHALLENGE_TTL_SECONDS = 300;
const AGENT_AUTHORIZATION_TTL_SECONDS = 600;
const SIGNATURE_SKEW_MS = 60000;
const BYPASS = /^\/(attestation|commands|policies|command-status|lock-status)(\/|$)/; // own auth (HMAC proofs) or retired endpoints
const fail = (status, code, message) => Object.assign(new Error(message || code), { status, code });

function createR6({ pool, requireAuth, requireRecentAuthentication, recordSecurityEvent, providerVerifiers, expectedAppIds, mode, hooks = {}, limiter } = {}) {
  if (!pool || !requireAuth || !requireRecentAuthentication) throw new Error('R6 dependencies required');
  // Shared limiter (PostgreSQL by default; pass createRedisLimiter(client) for Redis). Fails closed when unreachable.
  const limits = limiter || createPgLimiter(pool);
  const userKey = (req) => String(req.auth?.userId || req.ip || 'anonymous');
  const limitEnrollment = (name, limit) => rateLimit({ limiter: limits, limit, windowSeconds: 60, keysOf: (req) => [`${name}:user:${userKey(req)}`] }); // per user; the (higher) per-IP limit is applied separately by limitIp
  const limitIp = (name, limit) => rateLimit({ limiter: limits, limit, windowSeconds: 60, keysOf: (req) => [`${name}:ip:${req.ip || 'unknown'}`] });
  // Trust anchors come from configuration; they are re-read per use so rotating a root needs no restart (enrollment is rare).
  const configuration = () => (providerVerifiers ? { providerVerifiers, expectedAppIds: expectedAppIds || {} } : createConfiguredVerifiers());
  const currentMode = () => String(mode || process.env.R6_AGENT_SIGNING || 'enrolled').toLowerCase();
  const userOf = (req) => String(req.auth?.userId || '');
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const audit = (client, userId, deviceId, action, outcome, details = {}) =>
    client.query('INSERT INTO r6_audit(user_id,device_id,action,outcome,details) VALUES($1,$2,$3,$4,$5::jsonb)', [userId, deviceId, action, outcome, JSON.stringify(details)]);

  // allowIncomingTransfer: the accepted recipient of an ownership transfer may start an enrollment for the device before it is theirs; that enrollment (the
  // proof of possession) is what completes the transfer. Nothing else is opened up by it.
  async function ownsDevice(userId, deviceId, { allowIncomingTransfer = false } = {}) {
    const r = await pool.query('SELECT 1 FROM devices WHERE id=$1 AND "userId"=$2', [deviceId, userId]);
    if (r.rowCount === 1) return;
    if (allowIncomingTransfer && hooks.authorizeEnrollee && await hooks.authorizeEnrollee(pool, { userId, deviceId })) return;
    throw fail(404, 'DEVICE_NOT_FOUND', 'Device not found');
  }
  const activeKey = async (deviceId) => (await pool.query(`SELECT * FROM r6_device_keys WHERE device_id=$1 AND status='active'`, [deviceId])).rows[0];

  const router = require('express').Router();
  const json = require('express').json;

  router.post('/device-agent/attestation/challenge', limitIp('r6-challenge-ip', 120), requireAuth, limitEnrollment('r6-challenge', 20), json({ limit: '8kb' }), safe(async (req, res) => {
    const deviceId = req.body?.deviceId;
    if (typeof deviceId !== 'string' || !deviceId || deviceId.length > 128) throw fail(400, 'BAD_DEVICE');
    await ownsDevice(userOf(req), deviceId, { allowIncomingTransfer: true });
    const purpose = (await activeKey(deviceId)) ? 'rotate' : 'enroll';
    const challenge = crypto.randomBytes(32).toString('base64url');
    await pool.query(`INSERT INTO r6_challenges(nonce_hash,user_id,device_id,purpose,expires_at) VALUES($1,$2,$3,$4,now()+($5||' seconds')::interval)`, [hash(challenge), userOf(req), deviceId, purpose, String(CHALLENGE_TTL_SECONDS)]);
    res.json({ challenge, purpose, expiresInSeconds: CHALLENGE_TTL_SECONDS });
  }));

  router.post('/device-agent/attestation/enroll', limitIp('r6-enroll-ip', 120), requireAuth, requireRecentAuthentication, limitEnrollment('r6-enroll', 10), json({ limit: '96kb' }), safe(async (req, res) => {
    const b = req.body || {};
    // Android sends the key it generated (its certificate chain proves it). iOS sends NO key: App Attest keys are not exportable, so the
    // server takes the public key from the verified attestation certificate instead of trusting a self-asserted one.
    if (!['android', 'ios'].includes(b.platform) || typeof b.deviceId !== 'string' || typeof b.challenge !== 'string'
      || typeof b.evidence !== 'string' || b.evidence.length > 65536
      || (b.platform === 'android' && (typeof b.publicKeyPem !== 'string' || b.publicKeyPem.length > 4096))
      || (b.platform === 'ios' && b.publicKeyPem !== undefined)) throw fail(400, 'BAD_ENROLLMENT');
    const userId = userOf(req);
    await ownsDevice(userId, b.deviceId, { allowIncomingTransfer: true });
    let fingerprint;
    if (b.platform === 'android') { try { fingerprint = spkiFingerprint(b.publicKeyPem); } catch { throw fail(400, 'BAD_KEY'); } }

    // Burn the challenge first (one atomic statement, no lock held while the evidence is verified).
    const burned = await pool.query(
      `UPDATE r6_challenges SET consumed_at=now() WHERE nonce_hash=$1 AND user_id=$2 AND device_id=$3 AND consumed_at IS NULL AND expires_at>now() RETURNING id, purpose`,
      [hash(b.challenge), userId, b.deviceId]);
    if (burned.rowCount !== 1) { await audit(pool, userId, b.deviceId, 'enroll', 'challenge_invalid'); throw fail(403, 'CHALLENGE_INVALID'); }
    const purpose = burned.rows[0].purpose;

    let verified;
    try {
      const configured = configuration();
      verified = await configured.providerVerifiers.verify({ platform: b.platform, challenge: b.challenge, deviceId: b.deviceId, publicKeyPem: b.publicKeyPem, keyFingerprint: fingerprint, evidence: b.evidence, expectedAppId: configured.expectedAppIds[b.platform] });
      if (b.platform === 'ios') {
        if (typeof verified.publicKeyPem !== 'string') throw fail(403, 'ATTESTATION_REJECTED');
        b.publicKeyPem = verified.publicKeyPem;
        fingerprint = spkiFingerprint(b.publicKeyPem);
      }
    } catch (error) {
      await audit(pool, userId, b.deviceId, purpose, 'rejected', { code: error.code || 'ERROR' });
      throw error;
    }

    const out = await commitEnrollment({ userId, deviceId: b.deviceId, platform: b.platform, publicKeyPem: b.publicKeyPem, fingerprint, verified, purpose });
    res.status(201).json(out);
  }));

  // Writes the verified key in one transaction. Used by both enrollment paths; applicationId is set only for approved agent applications.
  async function commitEnrollment({ userId, deviceId, platform, publicKeyPem, fingerprint, verified, purpose, applicationId = null }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(`SELECT id FROM r6_device_keys WHERE device_id=$1 AND status='active' FOR UPDATE`, [deviceId]);
      if (existing.rowCount && purpose !== 'rotate') throw fail(409, 'KEY_ALREADY_ENROLLED');
      if (!existing.rowCount && purpose === 'rotate') throw fail(409, 'KEY_STATE_CHANGED');
      if (existing.rowCount) await client.query(`UPDATE r6_device_keys SET status='revoked', revoked_at=now(), revoked_reason='rotated' WHERE id=$1`, [existing.rows[0].id]);
      // Ownership transfer (R8.5): the verified key just proved possession. If this account is the accepted recipient, ownership moves now, in this same transaction.
      if (hooks.onEnrollInTransaction) await hooks.onEnrollInTransaction(client, { userId, deviceId });
      const inserted = await client.query(
        `INSERT INTO r6_device_keys(user_id,device_id,platform,public_key_pem,key_fingerprint,provider_key_id,attestation_evidence_hash,application_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [userId, deviceId, platform, publicKeyPem, fingerprint, verified.providerKeyId || null, verified.evidenceHash, applicationId]);
      await audit(client, userId, deviceId, purpose, 'accepted', { platform, keyId: inserted.rows[0].id, ...(applicationId ? { applicationId } : {}) });
      if (hooks.onKeyEvent) await hooks.onKeyEvent(client, { event: purpose === 'rotate' ? 'rotated' : 'enrolled', deviceId, ownerId: userId, keyId: inserted.rows[0].id });
      if (recordSecurityEvent) await recordSecurityEvent(client, { userId, deviceId, action: `DEVICE_KEY_${purpose === 'rotate' ? 'ROTATED' : 'ENROLLED'}`, severity: 'INFO', metadata: { platform } });
      await client.query('COMMIT');
      return { keyId: inserted.rows[0].id, status: purpose === 'rotate' ? 'rotated' : 'enrolled' };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  // ---- approved agent applications: owner-issued enrollment authorization, then device-only enrollment ----------------------------
  // 1. The signed-in owner (recent authentication required) authorizes ONE enrollment of ONE of their devices for ONE approved application.
  //    The result is a short-lived, single-use code that doubles as the attestation challenge. It is not an account token.
  router.post('/device-agent/enrollment/authorize', limitIp('r6-authz-ip', 120), requireAuth, requireRecentAuthentication, limitEnrollment('r6-authz', 10), json({ limit: '8kb' }), safe(async (req, res) => {
    const { deviceId, packageName } = req.body || {};
    if (typeof deviceId !== 'string' || !deviceId || deviceId.length > 128 || typeof packageName !== 'string') throw fail(400, 'BAD_ENROLLMENT');
    const userId = userOf(req);
    await ownsDevice(userId, deviceId);
    const application = await agentApplications.findActiveByPackage(pool, packageName);
    if (!application) { await audit(pool, userId, deviceId, 'agent_authorize', 'application_not_approved', { packageName: packageName.slice(0, 150) }); throw fail(403, 'AGENT_APPLICATION_NOT_APPROVED', 'This application is not approved'); }
    const current = await activeKey(deviceId);
    if (current && current.application_id !== application.id) throw fail(409, 'KEY_ALREADY_ENROLLED', 'The device already has a key from a different application; revoke it first');
    const purpose = current ? 'rotate' : 'enroll';
    const code = crypto.randomBytes(32).toString('base64url');
    await pool.query(
      `INSERT INTO r6_challenges(nonce_hash,user_id,device_id,purpose,kind,application_id,expires_at) VALUES($1,$2,$3,$4,'agent_authorization',$5,now()+($6||' seconds')::interval)`,
      [hash(code), userId, deviceId, purpose, application.id, String(AGENT_AUTHORIZATION_TTL_SECONDS)]);
    await audit(pool, userId, deviceId, 'agent_authorize', 'issued', { applicationId: application.id });
    res.json({ authorization: code, purpose, packageName: application.package_name, expiresInSeconds: AGENT_AUTHORIZATION_TTL_SECONDS });
  }));

  // 2. The agent app (no account token) presents the code with its Keystore public key and attestation. The owner is whoever the
  //    authorization was issued to; the request cannot name one. The attestation must be for exactly the authorized application.
  router.post('/device-agent/enrollment/enroll', limitIp('r6-agent-enroll-ip', 30), json({ limit: '96kb' }), safe(async (req, res) => {
    const b = req.body || {};
    if (typeof b.deviceId !== 'string' || !b.deviceId || b.deviceId.length > 128 || typeof b.authorization !== 'string' || b.authorization.length > 200
      || typeof b.evidence !== 'string' || b.evidence.length > 65536 || typeof b.publicKeyPem !== 'string' || b.publicKeyPem.length > 4096) throw fail(400, 'BAD_ENROLLMENT');
    let fingerprint;
    try { fingerprint = spkiFingerprint(b.publicKeyPem); } catch { throw fail(400, 'BAD_KEY'); }
    const burned = await pool.query(
      `UPDATE r6_challenges SET consumed_at=now() WHERE nonce_hash=$1 AND device_id=$2 AND kind='agent_authorization' AND consumed_at IS NULL AND expires_at>now() RETURNING user_id, purpose, application_id`,
      [hash(b.authorization), b.deviceId]);
    if (burned.rowCount !== 1) throw fail(403, 'CHALLENGE_INVALID', 'Enrollment authorization is invalid, expired or already used');
    const { user_id: userId, purpose, application_id: applicationId } = burned.rows[0];
    try {
      await ownsDevice(userId, b.deviceId); // the device must still belong to the owner who authorized this
      const application = await agentApplications.findActiveById(pool, applicationId);
      if (!application) throw fail(403, 'AGENT_APPLICATION_NOT_APPROVED', 'This application is no longer approved');
      const current = await activeKey(b.deviceId);
      if (current && current.application_id !== application.id) throw fail(409, 'KEY_ALREADY_ENROLLED');
      const verified = await configuration().providerVerifiers.verify({
        platform: 'android', challenge: b.authorization, deviceId: b.deviceId, publicKeyPem: b.publicKeyPem, keyFingerprint: fingerprint, evidence: b.evidence,
        expectedAppId: application.package_name, allowedCertDigests: application.cert_digests,
      });
      const out = await commitEnrollment({ userId, deviceId: b.deviceId, platform: 'android', publicKeyPem: b.publicKeyPem, fingerprint, verified, purpose, applicationId: application.id });
      res.status(201).json(out);
    } catch (error) {
      await audit(pool, userId, b.deviceId, 'agent_enroll', 'rejected', { code: error.code || 'ERROR', applicationId }).catch(() => {});
      throw error;
    }
  }));

  router.post('/device-agent/attestation/revoke', limitIp('r6-revoke-ip', 120), requireAuth, requireRecentAuthentication, limitEnrollment('r6-revoke', 10), json({ limit: '8kb' }), safe(async (req, res) => {
    const deviceId = req.body?.deviceId;
    if (typeof deviceId !== 'string' || !deviceId || deviceId.length > 128) throw fail(400, 'BAD_DEVICE');
    const userId = userOf(req);
    await ownsDevice(userId, deviceId);
    const client = await pool.connect();
    let revoked;
    try {
      await client.query('BEGIN');
      const r = await client.query(`UPDATE r6_device_keys SET status='revoked', revoked_at=now(), revoked_reason='owner_revoked' WHERE device_id=$1 AND user_id=$2 AND status='active' RETURNING id`, [deviceId, userId]);
      revoked = r.rowCount;
      await audit(client, userId, deviceId, 'revoke', r.rowCount ? 'accepted' : 'nothing_to_revoke');
      if (r.rowCount && hooks.onKeyEvent) await hooks.onKeyEvent(client, { event: 'revoked', deviceId, ownerId: userId, keyId: r.rows[0].id });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    if (recordSecurityEvent && revoked) await recordSecurityEvent(pool, { userId, deviceId, action: 'DEVICE_KEY_REVOKED', severity: 'WARNING', metadata: {} });
    res.json({ revoked });
  }));

  router.get('/device-agent/attestation/status', requireAuth, safe(async (req, res) => {
    const deviceId = String(req.query?.deviceId || '');
    if (!deviceId || deviceId.length > 128) throw fail(400, 'BAD_DEVICE');
    await ownsDevice(userOf(req), deviceId);
    const key = await activeKey(deviceId);
    res.json({ enrolled: Boolean(key), keyId: key?.id, platform: key?.platform, enrolledAt: key?.created_at, mode: currentMode() });
  }));

  // ---- signed requests ----------------------------------------------------------------------------------------------------
  async function resolveDeviceId(req, userId) {
    const header = req.get('x-r6-device-id') || '';
    const named = [req.body?.deviceId, req.query?.deviceId].filter((v) => typeof v === 'string' && v);
    if (header && named.some((v) => v !== header)) throw fail(400, 'DEVICE_MISMATCH', 'Device identity does not match the request');
    const candidate = header || named[0] || null;
    const commandId = req.body?.commandId;
    if (typeof commandId === 'string' && commandId) {
      // A command report is bound to the device the command was issued to; another device's key cannot report on it.
      const r = await pool.query('SELECT "deviceId" FROM device_commands WHERE id=$1 AND "userId"=$2', [commandId, userId]);
      const owner = r.rows[0]?.deviceId || null;
      if (owner && candidate && owner !== candidate) throw fail(403, 'DEVICE_MISMATCH', 'This command belongs to a different device');
      return candidate || owner;
    }
    return candidate;
  }

  // Repeated bad signatures from one device (or against one device) are throttled: a pre-check, then a count of each failure.
  const SIGNATURE_FAILURE_LIMIT = 20;
  const failureKey = (deviceId) => `r6-sigfail:${deviceId}`;
  async function verifySigned(req, key, deviceId) {
    try {
      if ((await limits.count(failureKey(deviceId), { windowSeconds: 60 })) >= SIGNATURE_FAILURE_LIMIT) throw fail(429, 'DEVICE_RATE_LIMITED', 'Too many invalid signatures; try again shortly');
    } catch (error) {
      if (error.code === 'DEVICE_RATE_LIMITED') throw error;
      throw fail(503, 'DEVICE_RATE_LIMIT_UNAVAILABLE', 'Rate limiting is unavailable, so the request was refused');
    }
    try {
      await verifySignedUnthrottled(req, key, deviceId);
    } catch (error) {
      if (/^(BAD_DEVICE_SIGNATURE|DEVICE_KEY_REVOKED|APPLE_)/.test(String(error.code))) await limits.consume(failureKey(deviceId), { limit: SIGNATURE_FAILURE_LIMIT, windowSeconds: 60 }).catch(() => {});
      throw error;
    }
  }

  async function verifySignedUnthrottled(req, key, deviceId) {
    const keyId = req.get('x-r6-key-id'), nonce = req.get('x-r6-nonce'), ts = req.get('x-r6-timestamp'), sig = req.get('x-r6-signature');
    if (!keyId || !nonce || !ts || !sig || nonce.length > 128 || sig.length > 4096) throw fail(401, 'DEVICE_SIGNATURE_REQUIRED', 'This device must sign the request');
    if (keyId !== key.id) throw fail(403, 'DEVICE_KEY_REVOKED', 'Device key is not active');
    const epoch = Number(ts);
    if (!Number.isSafeInteger(epoch) || Math.abs(Date.now() - epoch) > SIGNATURE_SKEW_MS) throw fail(401, 'DEVICE_SIGNATURE_EXPIRED', 'Signature timestamp is outside the allowed window');
    const body = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.alloc(0);
    const message = canonical({ method: req.method, target: externalTarget(req), deviceId, nonce, timestamp: epoch, body });
    let counter = null;
    if (key.platform === 'ios') {
      try {
        counter = verifyAppleAssertion({ assertion: sig, message, publicKeyPem: key.public_key_pem, appId: configuration().expectedAppIds.ios, previousCounter: key.sign_counter }).counter;
      } catch (error) {
        // A counter that did not advance is a replay, reported (and fed to the risk engine) like a reused nonce.
        if (error.code === 'APPLE_COUNTER_REPLAY') {
          if (hooks.onReplay) Promise.resolve(hooks.onReplay({ deviceId, keyId: key.id })).catch(() => {});
          throw fail(409, 'REPLAY_DETECTED', 'Assertion counter did not advance');
        }
        throw error;
      }
    } else if (!verifyP256(key.public_key_pem, message, sig)) {
      throw fail(403, 'BAD_DEVICE_SIGNATURE', 'Device signature is invalid');
    }
    try {
      await pool.query('INSERT INTO r6_request_nonces(key_id,nonce_hash) VALUES($1,$2)', [key.id, hash(nonce)]);
    } catch (error) {
      if (error.code === '23505') {
        if (hooks.onReplay) Promise.resolve(hooks.onReplay({ deviceId, keyId: key.id })).catch(() => {});
        throw fail(409, 'REPLAY_DETECTED', 'Request was already used');
      }
      throw error;
    }
    if (counter !== null) {
      const moved = await pool.query('UPDATE r6_device_keys SET sign_counter=$2 WHERE id=$1 AND sign_counter<$2', [key.id, counter]);
      if (moved.rowCount !== 1) throw fail(409, 'REPLAY_DETECTED', 'Assertion counter did not advance');
    }
    // Proof of key possession keeps the device's trust record fresh (best effort; never blocks the request).
    if (hooks.onSignedRequest) Promise.resolve(hooks.onSignedRequest(pool, { deviceId, keyId: key.id })).catch(() => {});
  }

  // Strict variant for endpoints that must NEVER fall back to a bare session (the R7 agent API): always requires an enrolled
  // device, the device named in x-r6-device-id, and a valid signature from that device's key, whatever R6_AGENT_SIGNING says.
  const requireSignedAgent = [
    requireAuth,
    safe(async (req, res, next) => {
      const deviceId = req.get('x-r6-device-id');
      if (!deviceId || deviceId.length > 128) throw fail(401, 'DEVICE_IDENTITY_REQUIRED', 'Device identity is required');
      const key = await activeKey(deviceId);
      if (!key || key.user_id !== userOf(req)) throw fail(403, 'DEVICE_NOT_ENROLLED', 'This device is not enrolled for attested requests');
      await verifySigned(req, key, deviceId);
      req.r6Device = { deviceId, keyId: key.id };
      req.verifiedDevice = { deviceId, keyId: key.id };
      return next();
    }),
  ];

  // Device-only authentication for the narrow agent routes (lock command pull / ack / result). NO account session: the request is proven by the
  // device's hardware key, the key must belong to an approved, still-active agent application, and the owner is read from the trusted device
  // record. Nothing the agent sends (header, body, query) can choose the owner.
  const requireDeviceAgent = safe(async (req, res, next) => {
    const deviceId = req.get('x-r6-device-id');
    if (!deviceId || deviceId.length > 128) throw fail(401, 'DEVICE_IDENTITY_REQUIRED', 'Device identity is required');
    const key = await activeKey(deviceId);
    if (!key) throw fail(403, 'DEVICE_NOT_ENROLLED', 'This device is not enrolled for attested requests');
    if (!(await agentApplications.findActiveById(pool, key.application_id))) throw fail(403, 'AGENT_APPLICATION_NOT_APPROVED', 'This key does not belong to an approved agent application');
    const device = (await pool.query('SELECT "userId" FROM devices WHERE id=$1', [deviceId])).rows[0];
    if (!device || device.userId !== key.user_id) throw fail(403, 'DEVICE_NOT_ENROLLED', 'The device record does not match the key owner');
    await verifySigned(req, key, deviceId);
    req.auth = { userId: device.userId, deviceAuthenticated: true, deviceId };
    req.r6Device = { deviceId, keyId: key.id };
    req.verifiedDevice = { deviceId, keyId: key.id };
    return next();
  });

  // Lock-command routes: an original-app request that still carries an owner session keeps the session+key check unchanged; a request with
  // no Authorization header is a device-only request and must satisfy requireDeviceAgent. There is no way to get past both.
  const runChain = (chain, req, res, next) => { const steps = chain.slice(); const step = (err) => { if (err) return next(err); const fn = steps.shift(); return fn ? fn(req, res, step) : next(); }; step(); };
  const requireAgentOrSession = (req, res, next) => (req.get('authorization') ? runChain(requireSignedAgent, req, res, next) : requireDeviceAgent(req, res, next));

  // Mount ahead of the device-agent routers: app.use(['/api/v1/device-agent', '/api/device-agent'], enforceAgentSignature)
  const enforceAgentSignature = [
    (req, res, next) => (BYPASS.test(req.path) || currentMode() === 'off' ? next() : requireAuth(req, res, next)),
    safe(async (req, res, next) => {
      if (BYPASS.test(req.path) || currentMode() === 'off') return next();
      const userId = userOf(req);
      const deviceId = await resolveDeviceId(req, userId);
      if (!deviceId) {
        if (currentMode() === 'required') throw fail(401, 'DEVICE_IDENTITY_REQUIRED', 'Device identity is required');
        return next(); // nothing to bind a signature to; the route itself rejects a request with no device
      }
      const key = await activeKey(deviceId);
      if (!key) {
        if (currentMode() === 'required') throw fail(403, 'DEVICE_NOT_ENROLLED', 'This device is not enrolled for attested requests');
        return next();
      }
      if (key.user_id !== userId) throw fail(403, 'DEVICE_NOT_ENROLLED', 'Device key belongs to a different owner');
      await verifySigned(req, key, deviceId);
      req.r6Device = { deviceId, keyId: key.id };
      return next();
    }),
  ];

  async function purgeExpired() {
    await pool.query(`DELETE FROM r6_request_nonces WHERE created_at < now() - interval '15 minutes'`);
    await pool.query(`DELETE FROM r6_challenges WHERE expires_at < now() - interval '1 day'`);
    if (limits.purge) await limits.purge();
  }
  const startMaintenance = (everyMs = 10 * 60 * 1000) => { const t = setInterval(() => purgeExpired().catch(() => {}), everyMs); t.unref(); return t; };

  const errorHandler = (error, req, res, next) => {
    if (!error || !error.code || !error.status) return next(error);
    if (!/^(DEVICE_|BAD_|CHALLENGE_|KEY_|REPLAY_|AGENT_|ATTESTATION_|APPLE_|INTEGRITY_|MALFORMED_|TRANSFER_|RECIPIENT_)/.test(error.code)) return next(error);
    // An attestation refusal is rare and needs an operator to see why (which certificate, which check); the message holds no secret.
    if (error.code.startsWith('ATTESTATION_')) console.warn(`[r6] attestation refused: ${error.code}: ${error.message}`);
    res.status(error.status).json({ code: error.code, error: error.message });
  };

  return { router, enforceAgentSignature, requireSignedAgent, requireDeviceAgent: requireAgentOrSession, errorHandler, purgeExpired, startMaintenance };
}

module.exports = { createR6, SIGNATURE_SKEW_MS };
