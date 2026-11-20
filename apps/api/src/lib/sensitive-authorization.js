'use strict';
/**
 * Authorization gate for sensitive actions (remote lock / lost mode, recovery reports, backup transfer / restore /
 * download). Replaces the bare step-up check on those routes.
 *
 * Order of checks:
 *   1. Fresh authentication (existing step-up: lib/recent-auth.js).
 *   2. Session posture, read from the SERVER's session row:
 *        binding_strength = 'key'  -> the session is cryptographically bound to an enrolled device: a valid, single-use
 *                                     signature from that device's private key over THIS request is required
 *                                     (headers x-device-challenge + x-device-signature, see lib/device-proof.js).
 *        client_kind      = 'mobile' (no key binding) -> refused: an unbound mobile session keeps only low-risk
 *                                     functionality until it enrolls and proves a device key (DEVICE_BINDING_REQUIRED).
 *        client_kind      = 'web'  -> step-up only (the web has no device key; the recovery path for a lost device).
 *        client_kind      = NULL   -> a session created before client kinds existed: sign in again (SESSION_UPGRADE_REQUIRED).
 *                                     SENSITIVE_LEGACY_SESSIONS=allow is an explicit, temporary rollout switch (default deny).
 *   3. Every denial is audited; success leaves the action's own audit record.
 *
 * Deploy order: if migration 20261122 has not been applied yet (columns missing) the gate behaves as before (step-up
 * only) instead of locking everyone out. Apply the migration first.
 */
const {pool} = require('../db');
const {requireRecentAuthentication} = require('./recent-auth');
const {ProofError, activeKey, verifyAndConsume} = require('./device-proof');
const {recordSecurityEvent} = require('./security-audit');

async function loadSessionPosture(req, db = pool) {
  try {
    const result = await db.query(
      `SELECT binding_strength, client_kind, device_id FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL`,
      [String(req.auth.sessionId), String(req.auth.userId)],
    );
    return result.rows[0] ? {...result.rows[0], schemaReady: true} : null;
  } catch (error) {
    if (error.code === '42703') return {schemaReady: false}; // migration not applied yet
    throw error;
  }
}

function deny(req, res, {status = 403, code, message, action, metadata = {}}) {
  recordSecurityEvent(pool, {
    userId: req.auth?.userId, action: `SENSITIVE_ACTION_DENIED:${code}`, severity: 'WARNING', metadata: {sensitiveAction: action, ...metadata},
  }).catch(() => {});
  return res.status(status).json({code, error: message});
}

function runStepUp(req, res) {
  return new Promise((resolve, reject) => {
    let nextCalled = false;
    Promise.resolve(requireRecentAuthentication(req, res, error => {
      nextCalled = true;
      if (error) reject(error);
      else resolve(true);
    })).then(() => {
      if (!nextCalled) resolve(false); // the middleware already answered (403/401)
    }, reject);
  });
}

function requireSensitiveAuthorization(action) {
  return async (req, res, next) => {
    try {
      if (!(await runStepUp(req, res))) return undefined;

      const posture = await loadSessionPosture(req);
      if (!posture) return deny(req, res, {status: 401, code: 'SESSION_REQUIRED', message: 'An active session is required.', action});
      if (posture.schemaReady === false) return next();

      if (posture.binding_strength === 'key' && posture.device_id) {
        const key = await activeKey(pool, posture.device_id, req.auth.userId);
        const challengeId = String(req.header('x-device-challenge') || '');
        const signature = String(req.header('x-device-signature') || '');
        if (!key || !challengeId || !signature) {
          return deny(req, res, {code: 'DEVICE_PROOF_REQUIRED', message: 'This action must be signed by your enrolled device.', action, metadata: {deviceId: posture.device_id}});
        }
        try {
          await verifyAndConsume(pool, {
            challengeId, userId: req.auth.userId, sessionId: req.auth.sessionId, deviceId: posture.device_id, action,
            method: req.method, path: req.originalUrl, body: req.body, signature, publicKey: key.public_key,
          });
        } catch (error) {
          if (!(error instanceof ProofError)) throw error;
          return deny(req, res, {status: error.status, code: error.code, message: 'Device proof was rejected.', action, metadata: {deviceId: posture.device_id}});
        }
        req.deviceProof = {deviceId: posture.device_id, keyId: key.id};
        return next();
      }

      if (posture.client_kind === 'mobile') {
        return deny(req, res, {code: 'DEVICE_BINDING_REQUIRED', message: 'Enroll and verify this device before using this feature.', action});
      }
      if (posture.client_kind === 'web') return next();

      if (String(process.env.SENSITIVE_LEGACY_SESSIONS || '').toLowerCase() === 'allow') return next();
      return deny(req, res, {code: 'SESSION_UPGRADE_REQUIRED', message: 'Please sign in again to use this feature.', action});
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {requireSensitiveAuthorization, loadSessionPosture};
