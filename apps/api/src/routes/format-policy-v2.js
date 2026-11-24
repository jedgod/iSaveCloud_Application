'use strict';
const crypto = require('crypto');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {ensureOnce} = require('../lib/schema-once');
const {createStepUpResolver} = require('../r7/router.cjs');
const id = () => crypto.randomUUID();
const fail = (status, code) => Object.assign(new Error(code), {status, code});
const BASIS = 'attested-agent-os-readback';
function platformFor(device) {
  const os = `${device.os_family || ''} ${device.type || ''}`;
  return /ios|iphone|ipad/i.test(os) ? 'ios' : /android/i.test(os) ? 'android' : 'unsupported';
}
function freshTimestamp(value, now = Date.now()) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) && Math.abs(now - time) <= 300000;
}
function policyResponse(device, policy) {
  const platform = platformFor(device), verified = Boolean(policy?.verified_at && policy?.proof_basis === BASIS);
  const verifiedTime = new Date(policy?.verified_at || 0).getTime();
  const fresh = verified && Number.isFinite(verifiedTime) && verifiedTime <= Date.now() && Date.now()-verifiedTime <= 86400000;
  return {requestId: policy?.request_id || '', policyId: policy?.id || null, deviceId: device.id, platform,
    status: policy?.status || (platform === 'android' ? 'enrollment_required' : 'not_supported'),
    requirements: {deviceOwnerRequired: platform === 'android' && !device.device_owner_verified},
    enrollmentVerified: Boolean(device.device_owner_verified), policyInstalled: verified && ['active', 'removal_pending'].includes(policy?.status),
    serverVerified: fresh && device.device_owner_verified === true && policy?.status === 'active', verificationBasis: verified ? BASIS : null,
    lastVerifiedAt: policy?.verified_at?.toISOString?.() || null,
    acknowledgedAt: policy?.acknowledged_at?.toISOString?.() || null,
    failureReason: policy?.failure_reason || (platform !== 'android' ? 'No verified management connector is deployed for this platform.' : null),
    updatedAt: (policy?.updated_at || new Date()).toISOString()};
}
function createFormatProtectionRouter({database = pool, authenticate = requireAuth, enabled = () => process.env.ANDROID_FORMAT_POLICY_DELIVERY_ENABLED === 'true'} = {}) {
  const router = Router(), stepUp = createStepUpResolver(database);
  const ensure = () => ensureOnce('format-policy-v2', async c => {
    await c.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS device_owner_verified BOOLEAN NOT NULL DEFAULT FALSE`);
    await c.query(`CREATE TABLE IF NOT EXISTS format_protection_policies(id TEXT PRIMARY KEY,"deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,"userId" TEXT NOT NULL,request_id TEXT UNIQUE NOT NULL,status TEXT NOT NULL,delivery_status TEXT NOT NULL DEFAULT 'queued',platform TEXT NOT NULL,failure_reason TEXT,acknowledged_at TIMESTAMP(3),verified_at TIMESTAMP(3),created_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),updated_at TIMESTAMP(3) NOT NULL DEFAULT NOW())`);
    await c.query(`ALTER TABLE format_protection_policies ADD COLUMN IF NOT EXISTS proof_basis TEXT`);
    await c.query(`CREATE TABLE IF NOT EXISTS format_protection_idempotency(key TEXT PRIMARY KEY,"userId" TEXT NOT NULL,request_hash TEXT NOT NULL,response JSONB NOT NULL,expires_at TIMESTAMP(3) NOT NULL,created_at TIMESTAMP(3) NOT NULL DEFAULT NOW())`);
  }, database);
  const wrap = fn => async (req, res, next) => { try { await ensure(); await fn(req, res); } catch (error) { next(error); } };
  const owned = async (c, req) => (await c.query(`SELECT * FROM devices WHERE id=$1 AND "userId"=$2`, [req.params.deviceId, String(req.auth.userId)])).rows[0];
  const agent = async (req, _res, next) => {
    if (!req.r6Device?.deviceId || !req.r6Device?.keyId || !req.auth?.userId) return next(fail(401, 'SIGNED_DEVICE_REQUIRED'));
    try {
      const owned = await database.query(`SELECT 1 FROM devices WHERE id=$1 AND "userId"=$2`, [req.r6Device.deviceId, String(req.auth.userId)]);
      return owned.rowCount ? next() : next(fail(403, 'DEVICE_OWNER_CHANGED'));
    } catch (error) {return next(error);}
  };
  router.get('/devices/:deviceId/protection/format-wipe', authenticate, wrap(async (req, res) => {
    const device = await owned(database, req);
    if (!device) throw fail(404, 'DEVICE_NOT_FOUND');
    const policy = (await database.query(`SELECT * FROM format_protection_policies WHERE "deviceId"=$1 ORDER BY created_at DESC LIMIT 1`, [device.id])).rows[0];
    res.json(policyResponse(device, policy));
  }));
  for (const action of ['activate', 'deactivate']) router.post(`/devices/:deviceId/protection/format-wipe/${action}`, authenticate, stepUp, wrap(async (req, res) => {
    const time = new Date(req.stepUp?.verifiedAt || 0).getTime();
    if (req.stepUp?.method !== 'mfa' || !Number.isFinite(time) || Date.now()-time > 300000 || time > Date.now()) throw fail(403, 'MFA_STEP_UP_REQUIRED');
    const key = String(req.get('Idempotency-Key') || '');
    if (key.length < 16 || key.length > 128) throw fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const userId = String(req.auth.userId), requestHash = crypto.createHash('sha256').update(`${userId}:${req.params.deviceId}:${action}`).digest('hex');
    const scopedKey = crypto.createHash('sha256').update(`${userId}:${key}`).digest('hex'), c = await database.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`format-key:${scopedKey}`]);
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`format-device:${req.params.deviceId}`]);
      const device = await owned(c, req);
      if (!device) throw fail(404, 'DEVICE_NOT_FOUND');
      const trust = (await c.query('SELECT * FROM r7.device_trust WHERE device_id=$1 FOR UPDATE', [device.id])).rows[0];
      const dispute = await c.query(`SELECT 1 FROM device_ownership_disputes WHERE "existingDeviceId"=$1 AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`, [device.id]);
      // Managed settings may be changed locally. They still require the same owner, MFA, trust, risk and dispute checks as a lock.
      const decision = require('../r7/policy.cjs').evaluate({actor:{id:userId,suspended:Boolean(req.user?.operations_suspended),deleted:Boolean(req.user?.account_deleted_at)},device:trust,action:'LOCK_DEVICE',stepUp:req.stepUp,disputed:dispute.rowCount>0});
      if (!decision.allow) throw fail(403, decision.code);
      const cached = (await c.query(`SELECT * FROM format_protection_idempotency WHERE key=$1 AND expires_at>NOW()`, [scopedKey])).rows[0];
      if (cached) {
        if (cached.request_hash !== requestHash) throw fail(409, 'IDEMPOTENCY_KEY_REUSED');
        await c.query('COMMIT'); return res.status(202).json(cached.response);
      }
      if (platformFor(device) !== 'android') throw fail(501, 'MANAGEMENT_CONNECTOR_UNAVAILABLE');
      if (action === 'activate' && !enabled()) throw fail(503, 'ANDROID_POLICY_DELIVERY_DISABLED');
      if (!device.device_owner_verified) throw fail(409, 'DEVICE_OWNER_ENROLLMENT_REQUIRED');
      const existing = (await c.query(`SELECT * FROM format_protection_policies WHERE "deviceId"=$1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [device.id])).rows[0];
      let policy;
      if (action === 'deactivate') {
        if (!existing || !['active', 'policy_pending', 'removal_pending', 'failed'].includes(existing.status)) throw fail(409, 'NO_POLICY_TO_REMOVE');
        policy = (await c.query(`UPDATE format_protection_policies SET status='removal_pending',delivery_status='queued',request_id=$2,updated_at=NOW() WHERE id=$1 RETURNING *`, [existing.id, id()])).rows[0];
      } else if (existing?.status === 'policy_pending' || (existing?.status === 'active' && policyResponse(device, existing).serverVerified)) policy = existing;
      else policy = (await c.query(`INSERT INTO format_protection_policies(id,"deviceId","userId",request_id,status,platform) VALUES($1,$2,$3,$4,'policy_pending','android') RETURNING *`, [id(), device.id, userId, id()])).rows[0];
      const response = policyResponse(device, policy);
      await c.query(`INSERT INTO format_protection_idempotency(key,"userId",request_hash,response,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '24 hours') ON CONFLICT(key) DO UPDATE SET request_hash=EXCLUDED.request_hash,response=EXCLUDED.response,expires_at=EXCLUDED.expires_at`, [scopedKey, userId, requestHash, response]);
      await c.query('COMMIT'); res.status(202).json(response);
    } catch (error) { await c.query('ROLLBACK'); throw error; } finally { c.release(); }
  }));
  // A report is authenticated release-agent evidence, not an independent OS attestation.
  router.post('/device-agent/policies/capabilities', agent, wrap(async (req, res) => {
    if (req.body?.platform !== 'android' || typeof req.body?.deviceOwner !== 'boolean') throw fail(400, 'BAD_CAPABILITIES');
    await database.query(`UPDATE devices SET device_owner_verified=$2 WHERE id=$1`, [req.r6Device.deviceId, req.body.deviceOwner]);
    res.json({accepted: true, verificationBasis: 'attested-agent-report'});
  }));
  router.get('/device-agent/policies/pending', agent, wrap(async (req, res) => {
    const result = await database.query(`SELECT id,request_id AS "requestId",status FROM format_protection_policies WHERE "deviceId"=$1 AND status=ANY($2) AND id=(SELECT id FROM format_protection_policies WHERE "deviceId"=$1 ORDER BY created_at DESC LIMIT 1)`, [req.r6Device.deviceId, enabled() ? ['policy_pending', 'removal_pending'] : ['removal_pending']]);
    res.json({policies: result.rows.map(row => ({...row, action: row.status === 'removal_pending' ? 'remove' : 'apply'}))});
  }));
  router.post('/device-agent/policies/:policyId/acknowledge', agent, wrap(async (req, res) => {
    if (!freshTimestamp(req.body?.timestamp)) throw fail(400, 'INVALID_POLICY_TIMESTAMP');
    const c = await database.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`format-device:${req.r6Device.deviceId}`]);
      const policy = (await c.query(`SELECT * FROM format_protection_policies WHERE id=$1 AND "deviceId"=$2 AND id=(SELECT id FROM format_protection_policies WHERE "deviceId"=$2 ORDER BY created_at DESC LIMIT 1) FOR UPDATE`, [req.params.policyId, req.r6Device.deviceId])).rows[0];
      if (!policy || !['policy_pending', 'removal_pending'].includes(policy.status) || policy.request_id !== req.body?.requestId) throw fail(409, 'INVALID_POLICY_TRANSITION');
      const removing = policy.status === 'removal_pending', expected = !removing;
      const verified = req.body?.deviceOwner === true && ['factoryResetBlocked', 'safeBootBlocked', 'addUserBlocked'].every(name => req.body?.restrictions?.[name] === expected);
      const status = verified ? removing ? 'removed' : 'active' : 'failed';
      await c.query(`UPDATE format_protection_policies SET status=$2,delivery_status=$3,proof_basis=$4,acknowledged_at=NOW(),verified_at=$5,failure_reason=$6,updated_at=NOW() WHERE id=$1`, [policy.id, status, verified ? 'verified' : 'failed', verified ? BASIS : null, verified ? new Date() : null, verified ? null : 'Device OS policy readback did not match.']);
      await c.query('COMMIT'); res.status(verified ? 200 : 422).json({policyId: policy.id, verified, status, verificationBasis: verified ? BASIS : null});
    } catch (error) { await c.query('ROLLBACK'); throw error; } finally { c.release(); }
  }));
  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error.status || 503).json({code: error.code || 'POLICY_UNAVAILABLE', error: error.status ? error.code : 'Managed policy service is unavailable.'});
  });
  return router;
}
module.exports = {createFormatProtectionRouter, platformFor, freshTimestamp, policyResponse};
