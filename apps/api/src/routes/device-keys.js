'use strict';
/**
 * Device key enrollment and challenges (cryptographic proof-of-possession). See lib/device-proof.js.
 *
 *   POST   /devices/:deviceId/challenges   issue a single-use challenge for an action
 *   POST   /devices/:deviceId/keys         enroll (or rotate) the device's public key
 *   GET    /devices/:deviceId/keys         key status (no key material)
 *   DELETE /devices/:deviceId/keys         revoke the key (lost-device path, from the web with step-up)
 *
 * Enrollment requires: a signed-in owner, fresh step-up, and a signature made with the NEW private key over a fresh
 * challenge (the device proves it holds the key it is registering). Replacing an existing key additionally requires a
 * signature from the OLD key, so a stolen session cannot swap the owner's key. The private key never reaches the server.
 */
const crypto = require('crypto');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {requireRecentAuthentication} = require('../lib/recent-auth');
const {ACTIONS, ProofError, activeKey, issueChallenge, parsePublicKey, verifyAndConsume} = require('../lib/device-proof');
const {recordSecurityEvent} = require('../lib/security-audit');

const router = Router();
const STEP_UP_ACTIONS = new Set(['enroll_key', 'rotate_key']);

const sendProofError = (res, error) => res.status(error.status || 403).json({code: error.code, error: 'Device proof was rejected.'});

async function ownedDevice(deviceId, userId) {
  const result = await pool.query(`SELECT id FROM devices WHERE id = $1 AND "userId" = $2`, [String(deviceId), String(userId)]);
  return result.rows[0] || null;
}

function stepUpForKeyActions(req, res, next) {
  return STEP_UP_ACTIONS.has(String(req.body?.action || '')) ? requireRecentAuthentication(req, res, next) : next();
}

router.post('/devices/:deviceId/challenges', requireAuth, stepUpForKeyActions, async (req, res) => {
  const userId = String(req.auth.userId);
  const deviceId = String(req.params.deviceId);
  const action = String(req.body?.action || '');
  try {
    if (!ACTIONS.has(action)) return res.status(400).json({code: 'UNSUPPORTED_ACTION', error: 'Unsupported challenge action'});
    if (!req.auth.sessionId) return res.status(401).json({code: 'SESSION_REQUIRED', error: 'An active session is required.'});
    if (!(await ownedDevice(deviceId, userId))) {
      await recordSecurityEvent(pool, {userId, action: 'DEVICE_CHALLENGE_DENIED:NOT_OWNED', severity: 'WARNING', metadata: {deviceId: deviceId.slice(0, 64), action}});
      return res.status(404).json({error: 'Device not found'});
    }
    // Everything except first-time enrollment needs a key to sign with.
    if (action !== 'enroll_key' && !(await activeKey(pool, deviceId, userId))) {
      return res.status(409).json({code: 'NO_DEVICE_KEY', error: 'This device has no enrolled key.'});
    }
    const challenge = await issueChallenge(pool, {userId, sessionId: req.auth.sessionId, deviceId, action});
    return res.status(201).json(challenge);
  } catch (error) {
    if (error instanceof ProofError) return res.status(error.status).json({code: error.code, error: error.message});
    return res.status(500).json({error: 'Unable to issue challenge'});
  }
});

router.post('/devices/:deviceId/keys', requireAuth, requireRecentAuthentication, async (req, res) => {
  const userId = String(req.auth.userId);
  const deviceId = String(req.params.deviceId);
  const {challengeId, publicKey, signature, algorithm} = req.body || {};
  try {
    if (algorithm !== 'ES256') return res.status(400).json({code: 'UNSUPPORTED_ALGORITHM', error: 'Only ES256 is supported.'});
    try {
      parsePublicKey(publicKey);
    } catch (error) {
      return res.status(400).json({code: 'INVALID_PUBLIC_KEY', error: error.message});
    }
    if (!(await ownedDevice(deviceId, userId))) return res.status(404).json({error: 'Device not found'});

    // Replacing an existing key needs the OLD key's signature (a stolen session must not be able to swap the key).
    const existing = await activeKey(pool, deviceId, userId);
    if (existing) {
      const rotationChallenge = String(req.header('x-device-challenge') || '');
      const rotationSignature = String(req.header('x-device-signature') || '');
      if (!rotationChallenge || !rotationSignature) {
        return res.status(403).json({code: 'KEY_ROTATION_PROOF_REQUIRED', error: 'Replacing a device key requires a signature from the current key.'});
      }
      await verifyAndConsume(pool, {
        challengeId: rotationChallenge, userId, sessionId: req.auth.sessionId, deviceId, action: 'rotate_key',
        method: 'POST', path: req.originalUrl, body: req.body, signature: rotationSignature, publicKey: existing.public_key,
      });
    }

    // Proof that the device holds the NEW private key: it signed this enrollment challenge with it.
    await verifyAndConsume(pool, {
      challengeId, userId, sessionId: req.auth.sessionId, deviceId, action: 'enroll_key',
      method: 'POST', path: req.originalUrl, body: {algorithm, challengeId, publicKey}, signature, publicKey,
    });

    const keyId = crypto.randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (existing) {
        await client.query(`UPDATE device_keys SET status = 'REVOKED', revoked_at = NOW(), revoked_reason = 'rotated' WHERE id = $1`, [existing.id]);
      }
      await client.query(`INSERT INTO device_keys (id, device_id, user_id, public_key, algorithm) VALUES ($1,$2,$3,$4,'ES256')`, [keyId, deviceId, userId, publicKey]);
      await client.query(
        `UPDATE auth_sessions SET device_id = $1, binding_strength = 'key' WHERE id = $2 AND "userId" = $3 AND revoked_at IS NULL`,
        [deviceId, String(req.auth.sessionId), userId],
      );
      await recordSecurityEvent(client, {userId, deviceId, action: existing ? 'DEVICE_KEY_ROTATED' : 'DEVICE_KEY_ENROLLED', severity: 'CRITICAL', metadata: {keyId}}, {strict: true});
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return res.status(201).json({keyId, deviceId, bound: true});
  } catch (error) {
    if (error instanceof ProofError) {
      await recordSecurityEvent(pool, {userId, deviceId, action: `DEVICE_KEY_ENROLL_DENIED:${error.code}`, severity: 'WARNING'}).catch(() => {});
      return sendProofError(res, error);
    }
    if (error.code === '23505') return res.status(409).json({code: 'KEY_ALREADY_ENROLLED', error: 'A key was enrolled concurrently.'});
    return res.status(500).json({error: 'Unable to enroll device key'});
  }
});

router.get('/devices/:deviceId/keys', requireAuth, async (req, res) => {
  const userId = String(req.auth.userId);
  if (!(await ownedDevice(req.params.deviceId, userId))) return res.status(404).json({error: 'Device not found'});
  const rows = await pool.query(
    `SELECT id, status, algorithm, enrolled_at AS "enrolledAt", revoked_at AS "revokedAt" FROM device_keys WHERE device_id = $1 AND user_id = $2 ORDER BY enrolled_at DESC LIMIT 10`,
    [String(req.params.deviceId), userId],
  );
  return res.json({keys: rows.rows});
});

// Lost-device path: the owner revokes the key from ANY session (typically the web) with fresh step-up. Sessions that were
// bound to the device by that key are signed out; the caller's own session, if it was bound, is unbound instead.
router.delete('/devices/:deviceId/keys', requireAuth, requireRecentAuthentication, async (req, res) => {
  const userId = String(req.auth.userId);
  const deviceId = String(req.params.deviceId);
  const reason = String(req.body?.reason || 'owner revoked').slice(0, 200);
  if (!(await ownedDevice(deviceId, userId))) return res.status(404).json({error: 'Device not found'});
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const revoked = await client.query(
      `UPDATE device_keys SET status = 'REVOKED', revoked_at = NOW(), revoked_reason = $3 WHERE device_id = $1 AND user_id = $2 AND status = 'ACTIVE' RETURNING id`,
      [deviceId, userId, reason],
    );
    if (!revoked.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({code: 'NO_DEVICE_KEY', error: 'This device has no active key.'});
    }
    const signedOut = await client.query(
      `UPDATE auth_sessions SET revoked_at = NOW() WHERE device_id = $1 AND binding_strength = 'key' AND revoked_at IS NULL AND id <> $2 RETURNING id`,
      [deviceId, String(req.auth.sessionId || '')],
    );
    await client.query(
      `UPDATE auth_sessions SET device_id = NULL, binding_strength = 'none' WHERE id = $1 AND device_id = $2`,
      [String(req.auth.sessionId || ''), deviceId],
    );
    await recordSecurityEvent(client, {userId, deviceId, action: 'DEVICE_KEY_REVOKED', severity: 'CRITICAL', metadata: {reason, sessionsSignedOut: signedOut.rowCount}}, {strict: true});
    await client.query('COMMIT');
    return res.json({revoked: true, sessionsSignedOut: signedOut.rowCount});
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return res.status(500).json({error: 'Unable to revoke device key'});
  } finally {
    client.release();
  }
});

module.exports = router;
