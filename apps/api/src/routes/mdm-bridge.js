'use strict';
/**
 * Receiver for events from the iSaveCloud MDM service (isavecloud-mdm), POST /api/internal/mdm/events.
 *
 * Authentication is service-to-service, not a user session: an HMAC-SHA256 over `${timestamp}.${nonce}.${sha256(body)}` with MDM_SERVICE_SECRET.
 * Stale timestamps (> 5 minutes) and reused nonces are refused, and every event is de-duplicated by its dedupeKey, so a retried delivery is harmless.
 * The service is NEVER trusted for who owns what: every effect below re-checks that the device/case belongs to the user named in the event.
 *
 * Effects (all forward-only, never backwards):
 *   recovery.command_result  Lost Mode becomes ACTIVE/STOPPED only when the DEVICE (via MDM) acknowledged the command; evidence is appended either way.
 *   device.trust             devices.device_owner_verified / compliance_state follow provider READBACK, not a claim.
 */
const crypto = require('crypto');
const express = require('express');

const MAX_SKEW_MS = 5 * 60 * 1000;
let schemaReady;

function secret() {
  const value = process.env.MDM_SERVICE_SECRET;
  if (!value || value.length < 32) return null;
  return value;
}

async function ensureSchema(pool) {
  schemaReady ||= pool
    .query(`CREATE TABLE IF NOT EXISTS mdm_bridge_nonces (nonce text PRIMARY KEY, seen_at timestamptz NOT NULL DEFAULT now());
            CREATE TABLE IF NOT EXISTS mdm_bridge_events (dedupe_key text PRIMARY KEY, topic text NOT NULL, received_at timestamptz NOT NULL DEFAULT now());
            -- The same definitions the platform's own routes create lazily (format-policy-v2.js, production-readiness.js); IF NOT EXISTS makes this a no-op there.
            ALTER TABLE devices ADD COLUMN IF NOT EXISTS device_owner_verified BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE devices ADD COLUMN IF NOT EXISTS compliance_state TEXT NOT NULL DEFAULT 'UNKNOWN';`)
    .catch(error => {
      schemaReady = undefined;
      throw error;
    });
  return schemaReady;
}

/** Exported for tests and for the MDM service's own signer to agree on. */
function expectedSignature(sharedSecret, timestamp, nonce, rawBody) {
  const digest = crypto.createHash('sha256').update(rawBody).digest('hex');
  return crypto.createHmac('sha256', sharedSecret).update(`${timestamp}.${nonce}.${digest}`).digest('hex');
}

function verifyRequest(req, now = Date.now()) {
  const key = secret();
  if (!key) return {ok: false, status: 503, code: 'BRIDGE_NOT_CONFIGURED'};
  const timestamp = Number(req.headers['x-mdm-timestamp']);
  const nonce = String(req.headers['x-mdm-nonce'] || '');
  const signature = String(req.headers['x-mdm-signature'] || '');
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > MAX_SKEW_MS || !/^[0-9a-f]{16,64}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(signature)) {
    return {ok: false, status: 401, code: 'BAD_SIGNATURE'};
  }
  const raw = req.rawBody || Buffer.from(JSON.stringify(req.body ?? {}));
  const expected = Buffer.from(expectedSignature(key, timestamp, nonce, raw), 'hex');
  const given = Buffer.from(signature, 'hex');
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return {ok: false, status: 401, code: 'BAD_SIGNATURE'};
  return {ok: true, nonce};
}

async function applyCommandResult(client, event) {
  const {legacyDeviceId, userId, recoveryCaseId, commandType, status, commandUuid, errorCode} = event;
  if (!recoveryCaseId || !legacyDeviceId || !userId) return {applied: false, reason: 'no_case'};
  // Object-level check: the case must belong to this user AND to this device.
  const owned = await client.query(
    `SELECT c.id, c."deviceId" FROM recovery_cases c WHERE c.id = $1 AND c."userId" = $2 AND c."deviceId" = $3`,
    [recoveryCaseId, userId, legacyDeviceId],
  );
  if (!owned.rowCount) return {applied: false, reason: 'not_owned'};

  const ok = status === 'ACKNOWLEDGED';
  const evidenceType = ok ? `MDM_${commandType.toUpperCase()}_CONFIRMED` : `MDM_${commandType.toUpperCase()}_${status === 'EXPIRED' ? 'EXPIRED' : 'FAILED'}`;
  await client.query(
    `INSERT INTO recovery_evidence (id, "recoveryCaseId", "deviceId", type, title, description, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      crypto.randomUUID(), recoveryCaseId, legacyDeviceId, evidenceType,
      ok ? `${commandType} confirmed by the device` : `${commandType} did not complete`,
      ok ? 'The managed device reported that the command ran.' : `The managed device or provider reported: ${errorCode || status}.`,
      JSON.stringify({commandUuid, source: 'mdm', status}),
    ],
  );
  // Status is compared as text so this keeps working on a database that has not yet applied the PENDING/STOPPING lifecycle migration.
  // Forward-only: PENDING -> ACTIVE on a confirmed EnableLostMode; ACTIVE/STOPPING -> STOPPED on a confirmed DisableLostMode. Never the reverse.
  if (ok && commandType === 'EnableLostMode') {
    await client.query(`UPDATE lost_mode_sessions SET status = 'ACTIVE', "activatedAt" = COALESCE("activatedAt", NOW()), "updatedAt" = NOW() WHERE "recoveryCaseId" = $1 AND "userId" = $2 AND status::text = 'PENDING'`, [recoveryCaseId, userId]);
  } else if (ok && commandType === 'DisableLostMode') {
    await client.query(`UPDATE lost_mode_sessions SET status = 'STOPPED', "stoppedAt" = COALESCE("stoppedAt", NOW()), "updatedAt" = NOW() WHERE "recoveryCaseId" = $1 AND "userId" = $2 AND status::text IN ('ACTIVE','STOPPING')`, [recoveryCaseId, userId]);
  } else if (!ok && commandType === 'EnableLostMode') {
    // A failed attempt through MDM does not fail the session: the on-device agent path may still confirm it. Only the evidence is recorded.
  }
  return {applied: true};
}

async function applyDeviceTrust(client, event) {
  const {legacyDeviceId, userId, enrollmentState, deviceOwnerVerified} = event;
  if (!legacyDeviceId || !userId) return {applied: false, reason: 'no_device'};
  const compliance = enrollmentState === 'POLICY_VERIFIED' ? 'COMPLIANT' : enrollmentState === 'DEGRADED' || enrollmentState === 'REVOKED' ? 'NONCOMPLIANT' : 'PENDING';
  const result = await client.query(
    `UPDATE devices SET device_owner_verified = $3, compliance_state = $4, "updatedAt" = NOW() WHERE id = $1 AND "userId" = $2`,
    [legacyDeviceId, userId, deviceOwnerVerified === true, compliance],
  );
  return {applied: result.rowCount > 0};
}

function createMdmBridgeRouter({pool}) {
  const router = express.Router();

  router.post('/events', async (req, res) => {
    const check = verifyRequest(req);
    if (!check.ok) return res.status(check.status).json({code: check.code});
    const {topic, payload} = req.body || {};
    if (typeof topic !== 'string' || !payload || typeof payload !== 'object') return res.status(400).json({code: 'BAD_EVENT'});
    const client = await pool.connect();
    try {
      await ensureSchema(pool);
      await client.query('BEGIN');
      const nonce = await client.query('INSERT INTO mdm_bridge_nonces (nonce) VALUES ($1) ON CONFLICT DO NOTHING', [check.nonce]);
      if (!nonce.rowCount) {
        await client.query('ROLLBACK');
        return res.status(401).json({code: 'REPLAYED'});
      }
      const dedupe = String(payload.dedupeKey || '');
      if (dedupe) {
        const first = await client.query('INSERT INTO mdm_bridge_events (dedupe_key, topic) VALUES ($1, $2) ON CONFLICT DO NOTHING', [dedupe, topic]);
        if (!first.rowCount) {
          await client.query('COMMIT');
          return res.json({ok: true, duplicate: true});
        }
      }
      let outcome;
      if (topic === 'recovery.command_result') outcome = await applyCommandResult(client, payload);
      else if (topic === 'device.trust') outcome = await applyDeviceTrust(client, payload);
      else outcome = {applied: false, reason: 'unknown_topic'};
      await client.query('COMMIT');
      return res.json({ok: true, ...outcome});
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error(`[mdm-bridge] ${String(error?.message || error).slice(0, 200)}`);
      return res.status(500).json({code: 'BRIDGE_ERROR'}); // MDM retries with backoff; nothing was committed
    } finally {
      client.release();
    }
  });
  return router;
}

/**
 * Recovery -> MDM. When a recovery case's device is also an MDM-managed device, ask the MDM service to run the real device command using the
 * caller's OWN bearer token, so identity, step-up and plan checks happen there exactly as they would for the user. Returns {managed:false} (and does
 * nothing) for devices MDM does not manage, so existing recovery behaviour is unchanged. Failure here never fails the recovery request.
 */
async function requestMdmLostMode({pool, req, userId, legacyDeviceId, recoveryCaseId, enable, message, phoneNumber}) {
  const base = process.env.MDM_SERVICE_URL;
  if (!base) return {managed: false};
  try {
    const found = await pool.query(
      `SELECT id::text AS id FROM mdm.device WHERE legacy_device_id = $1 AND user_id = $2 AND status IN ('ACTIVE','LOST','NONCOMPLIANT') AND enrollment_state IN ('OWNER_VERIFIED','POLICY_PENDING','POLICY_VERIFIED') LIMIT 1`,
      [legacyDeviceId, userId],
    ).catch(() => ({rowCount: 0, rows: []}));
    if (!found.rowCount) return {managed: false};
    const response = await fetch(`${base.replace(/\/$/, '')}/api/mdm/commands`, {
      method: 'POST',
      headers: {'content-type': 'application/json', authorization: req.headers.authorization || '', 'idempotency-key': `recovery:${recoveryCaseId}:${enable ? 'on' : 'off'}`.slice(0, 80), ...(req.headers['x-current-device-id'] ? {'x-current-device-id': String(req.headers['x-current-device-id'])} : {})},
      body: JSON.stringify({deviceId: found.rows[0].id, type: enable ? 'EnableLostMode' : 'DisableLostMode', recoveryCaseId, params: enable ? {message: message || 'This device is lost. Please contact the owner.', ...(phoneNumber ? {phoneNumber} : {})} : undefined}),
      signal: AbortSignal.timeout(8000),
    });
    const body = await response.json().catch(() => ({}));
    return response.ok ? {managed: true, queued: true, commandId: body.id, status: body.status} : {managed: true, queued: false, code: body.code || body.message || `HTTP ${response.status}`};
  } catch (error) {
    return {managed: true, queued: false, code: 'MDM_UNAVAILABLE'};
  }
}

async function requestMdmDeviceLock({pool, req, userId, legacyDeviceId}) {
  const base = String(process.env.MDM_SERVICE_URL || '').trim();
  if (!base) return {managed: false, queued: false, code: 'MDM_NOT_CONFIGURED'};
  try {
    const found = await pool.query(
      `SELECT id::text AS id FROM mdm.device WHERE legacy_device_id = $1 AND user_id = $2 AND status IN ('ACTIVE','LOST','NONCOMPLIANT') AND enrollment_state IN ('OWNER_VERIFIED','POLICY_PENDING','POLICY_VERIFIED') LIMIT 1`,
      [legacyDeviceId, userId],
    ).catch(() => ({rowCount: 0, rows: []}));
    if (!found.rowCount) return {managed: false, queued: false, code: 'MDM_ENROLLMENT_REQUIRED'};
    const response = await fetch(`${base.replace(/\/$/, '')}/api/mdm/commands`, {
      method: 'POST',
      headers: {'content-type':'application/json', authorization:req.headers.authorization || '', 'idempotency-key':String(req.headers['idempotency-key'] || `legacy-lock:${legacyDeviceId}:${crypto.randomUUID()}`).slice(0,80), ...(req.headers['x-current-device-id'] ? {'x-current-device-id':String(req.headers['x-current-device-id'])} : {})},
      body: JSON.stringify({deviceId:found.rows[0].id, type:'DeviceLock', params:{}}),
      signal:AbortSignal.timeout(8000),
    });
    const body = await response.json().catch(() => ({}));
    return response.ok ? {managed:true, queued:true, commandId:body.id, status:body.status} : {managed:true, queued:false, code:body.code || body.message || `HTTP ${response.status}`};
  } catch { return {managed:true, queued:false, code:'MDM_UNAVAILABLE'}; }
}

module.exports = {createMdmBridgeRouter, requestMdmLostMode, requestMdmDeviceLock, expectedSignature, verifyRequest};
