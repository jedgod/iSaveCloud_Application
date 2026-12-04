'use strict';
/**
 * Fixtures for ANDROID_DEVICE_OWNER_LOCK, the agent-reported Device Owner lock, on a throwaway database that already has the R7 base migrations.
 * The device gets what the server requires before it will queue the lock: an active R6 key from an approved agent application, verified R7 trust
 * bound to that key, and a fresh DEVICE_OWNER management report signed by that key. The R6 signature itself is proven by the R6 suites.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const r7 = require('../../src/r7/commands.cjs');

const LOCK = 'ANDROID_DEVICE_OWNER_LOCK';
const AGENT_LOCK_MIGRATIONS = ['20261123_r6_device_attestation.sql', '20261208_r6_agent_applications.sql', '20261210_r7_android_lock_delivery.sql'];

/** Applies the R6 key, agent application and agent-lock migrations (after 20261124 and 20261207). Returns the id of one approved agent application. */
async function installAgentLock(pool) {
  for (const file of AGENT_LOCK_MIGRATIONS) await pool.query(fs.readFileSync(path.join(__dirname, '../../db/migrations', file), 'utf8'));
  return (await pool.query(`INSERT INTO r6_agent_applications(platform,package_name,cert_digests) VALUES('android',$1,ARRAY[$2]) RETURNING id`,
    [`com.isavecloud.agent.t${crypto.randomBytes(3).toString('hex')}`, 'b'.repeat(64)])).rows[0].id;
}

/** Makes an existing devices row an enrolled agent-reported Device Owner phone. Returns its R6 key id. */
async function enrollAgent(pool, {deviceId, ownerId, appId}) {
  const keyId = (await pool.query(`INSERT INTO r6_device_keys(user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash,application_id)
    VALUES($1,$2,'android','pem',$3,$4,$5) RETURNING id::text`, [ownerId, deviceId, crypto.randomBytes(16).toString('hex'), 'a'.repeat(64), appId])).rows[0].id;
  await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES($1,$2,'verified',$3,NOW(),NOW(),10)
    ON CONFLICT (device_id) DO UPDATE SET owner_id=EXCLUDED.owner_id, state='verified', r6_key_id=EXCLUDED.r6_key_id`, [deviceId, ownerId, keyId]);
  await pool.query(`INSERT INTO r7.agent_management_state(device_id,management_mode,admin_active,device_secure,api_level,verified_key_id,observed_at)
    VALUES($1,'DEVICE_OWNER',TRUE,TRUE,34,$2,NOW())`, [deviceId, keyId]);
  return keyId;
}

/** Queues the lock as its owner (MFA step-up) and lets the agent collect it with its key. Returns the command row and the nonce the device received. */
async function deliveredAgentLock(pool, {deviceId, ownerId, keyId}) {
  const command = await r7.enqueue({pool, actor: {id: ownerId, currentDeviceId: ''}, deviceId, action: LOCK, requestKey: crypto.randomBytes(16).toString('hex'),
    stepUp: {verifiedAt: new Date(), method: 'mfa'}, payload: {}});
  const delivered = (await r7.pull({pool, deviceId, agentApp: true, keyId})).find(c => c.id === command.id);
  if (!delivered) throw new Error('the agent lock was not delivered');
  return {command, nonce: delivered.nonce};
}

/** The same, then acknowledged by that key: the device now owes its evidence. */
async function acknowledgedAgentLock(pool, options) {
  const out = await deliveredAgentLock(pool, options);
  await r7.acknowledge({pool, deviceId: options.deviceId, commandId: out.command.id, receiptHash: crypto.randomBytes(32).toString('hex'), outcome: 'executed', verifiedKeyId: options.keyId});
  return out;
}

/** Lock evidence as the agent sends it: Android's observation plus the command id and the nonce it was delivered with. */
const lockEvidence = ({commandId, nonce} = {}, extra = {}) => ({
  ...(commandId ? {commandId} : {}), ...(nonce ? {nonce} : {}),
  method: 'DevicePolicyManager.lockNow', managementMode: 'DEVICE_OWNER', adminActive: true, deviceSecure: true, deviceLockedAfter: true, observedAt: new Date().toISOString(), ...extra,
});

/**
 * A LOCK_DEVICE command written the way R7 stored it before Tenant MDM took over device locks (existing production rows). R7 can no longer create one.
 * state: 'pending' | 'leased' | 'acknowledged' | 'failed' | 'expired'.
 */
async function legacyLockRow(pool, {deviceId, ownerId, state = 'acknowledged', keyId = 'key-1'}) {
  const id = crypto.randomUUID();
  const leased = state !== 'pending' && state !== 'expired';
  await pool.query(`INSERT INTO r7.commands(id,owner_id,device_id,action,request_key,payload,expires_at,state,leased_at,lease_until,acknowledged_at,result_code)
    VALUES($1,$2,$3,'LOCK_DEVICE',$4,'{}'::jsonb,NOW()+INTERVAL '5 minutes',$5,$6,$6,$7,$8)`,
    [id, ownerId, deviceId, crypto.randomBytes(16).toString('hex'), state, leased ? new Date() : null, state === 'acknowledged' || state === 'failed' ? new Date() : null, state === 'failed' ? 'LOCK_UNSUPPORTED' : null]);
  if (state === 'acknowledged' || state === 'failed') {
    await pool.query('INSERT INTO r7.command_receipts(command_id,device_id,receipt_hash,verified_key_id) VALUES($1,$2,$3,$4)', [id, deviceId, crypto.randomBytes(32).toString('hex'), keyId]);
  }
  return id;
}

module.exports = {LOCK, AGENT_LOCK_MIGRATIONS, installAgentLock, enrollAgent, deliveredAgentLock, acknowledgedAgentLock, lockEvidence, legacyLockRow};
