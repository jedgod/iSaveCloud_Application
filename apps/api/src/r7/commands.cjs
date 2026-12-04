'use strict';
const crypto = require('crypto');
const { newId, stable, httpError, transaction } = require('./util.cjs');
const { evaluate } = require('./policy.cjs');
const { appendAudit } = require('./audit.cjs');
const androidLock = require('./android-lock.cjs');

const COMMAND_TTL = "interval '5 minutes'";
const LEASE = "interval '45 seconds'";
const REPORT_WINDOW = "interval '24 hours'";
const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_OPEN_PER_DEVICE = 10;
const OUTCOMES = new Set(['executed', 'failed']);
const MDM_OWNED_ACTIONS = new Set(['LOCK_DEVICE', 'ENABLE_LOST_MODE', 'STOP_LOST_MODE']);
// Delivered only to a request authenticated by the device key alone from an approved agent application (never to a session-signed app).
const AGENT_ONLY_ACTIONS = new Set([androidLock.ANDROID_LOCK]);
const WAKE_OUTBOX = 'r7.command_wake_outbox';

// Only these payload fields are ever stored or delivered to a device; anything else is rejected, not ignored.
function cleanPayload(action, payload) {
  const input = payload ?? {};
  if (typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'BAD_PAYLOAD');
  const allowed = action === 'ENABLE_LOST_MODE' ? { message: 200, callbackNumber: 32 } : {};
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!(key in allowed) || typeof value !== 'string' || value.length > allowed[key]) throw httpError(400, 'BAD_PAYLOAD', `Unsupported or oversized field: ${key}`);
    out[key] = value;
  }
  return out;
}

async function openDispute(client, deviceId) {
  // The live ownership-dispute table (R3) is authoritative: an open dispute freezes remote commands on the device.
  const exists = await client.query("SELECT to_regclass('device_ownership_disputes') AS t");
  if (!exists.rows[0].t) return false;
  const r = await client.query(`SELECT 1 FROM device_ownership_disputes WHERE "existingDeviceId"=$1 AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`, [deviceId]);
  return r.rowCount > 0;
}

async function enqueue({ pool, actor, deviceId, action, requestKey, stepUp, payload }) {
  if (MDM_OWNED_ACTIONS.has(action)) throw httpError(410, 'MDM_COMMAND_REQUIRED', 'Device lock and Lost Mode actions are owned by Tenant MDM Command Center');
  if (typeof requestKey !== 'string' || requestKey.length < 16 || requestKey.length > 128) throw httpError(400, 'BAD_REQUEST_KEY', 'Invalid idempotency key');
  if (typeof deviceId !== 'string' || !deviceId || deviceId.length > 128) throw httpError(400, 'BAD_DEVICE');
  let denial = null;
  try {
    return await transaction(pool, async (c) => {
      const d = await c.query('SELECT * FROM r7.device_trust WHERE device_id=$1 FOR UPDATE', [deviceId]);
      const decision = evaluate({ actor, device: d.rows[0], action, stepUp, disputed: await openDispute(c, deviceId) });
      if (!decision.allow) { denial = decision.code; throw httpError(403, decision.code, 'Denied'); }
      if (action === androidLock.ANDROID_LOCK) {
        const refused = await androidLock.eligibility(c, { deviceId, ownerId: actor.id, trust: d.rows[0] });
        if (refused) { denial = refused; throw httpError(refused === 'ANDROID_LOCK_NOT_INSTALLED' ? 503 : 409, refused, 'This device cannot receive an agent-reported Device Owner lock'); }
      }
      const clean = cleanPayload(action, payload);
      const open = await c.query(`SELECT count(*)::int AS n FROM r7.commands WHERE device_id=$1 AND state IN ('pending','leased') AND expires_at>now()`, [deviceId]);
      const id = newId();
      // The agent lock carries a one-time random challenge that its execution evidence must echo (rule: evidence bound to this command, not replayable).
      // Its columns come with the same migration eligibility() requires, so other actions insert exactly as before.
      const agentLock = action === androidLock.ANDROID_LOCK;
      const q = await c.query(
        `INSERT INTO r7.commands(id,owner_id,device_id,action,request_key,payload,expires_at${agentLock ? ',nonce' : ''})
         VALUES($1,$2,$3,$4,$5,$6::jsonb,now()+${COMMAND_TTL}${agentLock ? ',$7' : ''})
         ON CONFLICT(owner_id,request_key) DO NOTHING RETURNING *`,
        [id, actor.id, deviceId, action, requestKey, JSON.stringify(clean), ...(agentLock ? [crypto.randomBytes(32).toString('hex')] : [])]);
      if (!q.rowCount) {
        const old = (await c.query('SELECT * FROM r7.commands WHERE owner_id=$1 AND request_key=$2', [actor.id, requestKey])).rows[0];
        if (!old || old.action !== action || old.device_id !== deviceId || stable(old.payload) !== stable(clean)) throw httpError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was used for a different request');
        const { nonce: _n, ...replay } = old;
        return replay;
      }
      if (open.rows[0].n >= MAX_OPEN_PER_DEVICE) throw httpError(429, 'QUEUE_FULL', 'Too many commands are already waiting for this device');
      await appendAudit(c, { ownerId: actor.id, type: 'COMMAND_QUEUED', objectId: id, details: { deviceId, action } });
      // The wake-up is committed with the command, so a process exit between the two cannot lose it (r7/wake-outbox.cjs sends it).
      let wake = 'direct';
      if ((await c.query('SELECT to_regclass($1) AS t', [WAKE_OUTBOX])).rows[0].t !== null) {
        await c.query('INSERT INTO r7.command_wake_outbox(id,command_id,device_id,owner_id) VALUES($1,$2,$3,$4)', [newId(), id, deviceId, actor.id]);
        wake = 'outbox';
      }
      const { nonce: _nonce, ...created } = q.rows[0]; // the challenge goes to the device only, never back to the browser
      return { ...created, wake };
    });
  } catch (error) {
    if (denial) {
      // The refusal itself is evidence: record it outside the rolled-back transaction.
      await transaction(pool, (c) => appendAudit(c, { ownerId: actor.id, type: 'COMMAND_DENIED', objectId: deviceId, details: { action, code: denial } })).catch(() => {});
    }
    throw error;
  }
}

/**
 * agentApp: the request was authenticated by the device key alone, from an approved agent application (req.auth.deviceAuthenticated).
 * keyId: the R6 key that signed this pull. An agent lock is handed only to the device's current trusted key, and remembers it (delivered_key_id).
 */
async function pull({ pool, deviceId, agentApp = false, keyId = null }) {
  return transaction(pool, async (c) => {
    const trust = await c.query('SELECT state, owner_id, r6_key_id FROM r7.device_trust WHERE device_id=$1', [deviceId]);
    if (trust.rows[0]?.state !== 'verified') throw httpError(403, 'DEVICE_NOT_VERIFIED', 'Device is not verified');
    // A collected (leased) command stays open for its report for a day: the device may have acted and be waiting for the network to acknowledge.
    await c.query(`UPDATE r7.commands SET state='expired' WHERE device_id=$1 AND ((state='pending' AND expires_at<=now()) OR (state='leased' AND leased_at < now()-${REPORT_WINDOW}))`, [deviceId]);
    // A command queued by a previous owner (the device has since been transferred) is never delivered.
    const stale = await c.query(`UPDATE r7.commands SET state='cancelled', result_code='OWNER_CHANGED' WHERE device_id=$1 AND state IN ('pending','leased') AND owner_id<>$2 RETURNING id, owner_id`, [deviceId, trust.rows[0].owner_id]);
    for (const row of stale.rows) await appendAudit(c, { ownerId: row.owner_id, type: 'COMMAND_CANCELLED', objectId: row.id, details: { deviceId, reason: 'OWNER_CHANGED' } });
    const currentKey = agentApp && typeof keyId === 'string' && keyId !== '' && keyId === String(trust.rows[0].r6_key_id);
    const excluded = [...MDM_OWNED_ACTIONS, ...(currentKey ? [] : AGENT_ONLY_ACTIONS)];
    const q = await c.query(
      `SELECT * FROM r7.commands WHERE device_id=$1 AND action <> ALL($2::text[]) AND expires_at>now()
         AND (state='pending' OR (state='leased' AND lease_until<now()))
       ORDER BY created_at ASC LIMIT 10 FOR UPDATE SKIP LOCKED`, [deviceId, excluded]);
    for (const row of q.rows) {
      await c.query(`UPDATE r7.commands SET state='leased', lease_until=now()+${LEASE}, leased_at=now() WHERE id=$1`, [row.id]);
      if (AGENT_ONLY_ACTIONS.has(row.action)) await c.query('UPDATE r7.commands SET delivered_key_id=$2 WHERE id=$1', [row.id, keyId]);
    }
    return q.rows.map((r) => ({ id: r.id, action: r.action, payload: r.payload, expiresAt: r.expires_at, ...(r.nonce ? { nonce: r.nonce } : {}) }));
  });
}

/**
 * Before an acknowledgment or a result is accepted: the device still belongs to the owner who issued the command, its trust is still verified and,
 * for the agent lock, the signing key is the one the command was delivered to AND still the device's current, active key. A transfer, a revoked
 * or rotated key, or a cancelled command therefore cannot produce a new success. Runs inside the caller's transaction, after the command row is locked.
 */
async function assertStillBound(c, row, verifiedKeyId) {
  const trust = (await c.query('SELECT state, owner_id, r6_key_id FROM r7.device_trust WHERE device_id=$1', [row.device_id])).rows[0];
  if (!trust || trust.state !== 'verified') throw httpError(409, 'DEVICE_NOT_VERIFIED', 'The device is no longer verified');
  if (trust.owner_id !== row.owner_id) throw httpError(409, 'OWNER_CHANGED', 'The device now belongs to another account');
  if (!AGENT_ONLY_ACTIONS.has(row.action)) return;
  if (!verifiedKeyId || verifiedKeyId !== row.delivered_key_id || verifiedKeyId !== String(trust.r6_key_id)) throw httpError(409, 'DEVICE_KEY_MISMATCH', 'Signed by a key this command was not delivered to');
  const key = await c.query(`SELECT 1 FROM r6_device_keys WHERE id::text=$1 AND device_id=$2 AND status='active'`, [verifiedKeyId, row.device_id]);
  if (!key.rowCount) throw httpError(409, 'DEVICE_KEY_MISMATCH', 'The signing key is no longer active');
}

// The caller (R6 middleware) has already verified the device key and the signed request. An acknowledgement proves the
// device said it handled the command; it is NOT proof the operating system carried it out.
async function acknowledge({ pool, deviceId, commandId, receiptHash, outcome = 'executed', resultCode = null, verifiedKeyId }) {
  if (typeof receiptHash !== 'string' || !/^[a-f0-9]{64}$/.test(receiptHash)) throw httpError(400, 'BAD_RECEIPT');
  if (!OUTCOMES.has(outcome)) throw httpError(400, 'BAD_OUTCOME');
  if (resultCode != null && (typeof resultCode !== 'string' || resultCode.length > 64)) throw httpError(400, 'BAD_RESULT_CODE');
  return transaction(pool, async (c) => {
    const row = (await c.query('SELECT * FROM r7.commands WHERE id=$1 AND device_id=$2 FOR UPDATE', [commandId, deviceId])).rows[0];
    if (!row) throw httpError(404, 'NOT_FOUND');
    if (MDM_OWNED_ACTIONS.has(row.action)) throw httpError(410, 'MDM_COMMAND_REQUIRED', 'This command is no longer dispatched by R7');
    if (row.state === 'acknowledged' || row.state === 'failed') {
      const receipt = (await c.query('SELECT receipt_hash FROM r7.command_receipts WHERE command_id=$1', [commandId])).rows[0];
      if (receipt && receipt.receipt_hash !== receiptHash) throw httpError(409, 'RECEIPT_CONFLICT', 'A different receipt was already recorded');
      return { status: row.state };
    }
    // The device that collected the command may acknowledge it late (it acted, then lost the network). Only this device can, and only for a day.
    if (row.state !== 'leased' || !row.leased_at || Date.now() - new Date(row.leased_at).getTime() > REPORT_WINDOW_MS) throw httpError(409, 'COMMAND_NOT_ACTIVE', 'Command is not active');
    await assertStillBound(c, row, verifiedKeyId);
    const state = outcome === 'executed' ? 'acknowledged' : 'failed';
    await c.query('INSERT INTO r7.command_receipts(command_id,device_id,receipt_hash,verified_key_id) VALUES($1,$2,$3,$4)', [commandId, deviceId, receiptHash, verifiedKeyId]);
    await c.query('UPDATE r7.commands SET state=$2, acknowledged_at=now(), result_code=$3 WHERE id=$1', [commandId, state, resultCode]);
    await appendAudit(c, { ownerId: row.owner_id, type: state === 'acknowledged' ? 'COMMAND_ACKNOWLEDGED' : 'COMMAND_FAILED', objectId: commandId, details: { deviceId, verifiedKeyId, resultCode } });
    return { status: state };
  });
}

module.exports = { enqueue, pull, acknowledge, assertStillBound, cleanPayload, MAX_OPEN_PER_DEVICE, AGENT_ONLY_ACTIONS };
