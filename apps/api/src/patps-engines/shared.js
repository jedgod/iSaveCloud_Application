'use strict';
/**
 * Shared adapter pieces for the three PATPS engines. Tenancy: each iSaveCloud account is its own tenant, so tenantId === the owner's user id.
 * Nothing here trusts a request body for identity: the owner comes from the verified session, the device from the owner's own device list and the R6/R7 records.
 */
const crypto = require('crypto');
const {appendAudit} = require('../r7/audit.cjs');

const fail = (status, code, message) => Object.assign(new Error(code), {status, code, detail: message || code});
const sha256 = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
const DAY = 24 * 3600 * 1000;

async function inTransaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

let savepointCounter = 0;
/**
 * A query that may legitimately hit a table or column that does not exist yet (modules add them lazily). Inside a transaction a failed statement aborts the whole
 * transaction, and COMMIT then silently becomes a ROLLBACK, so on a transaction client the query runs inside a savepoint and only that statement is undone.
 * (A pool has `totalCount`; a transaction client does not.)
 */
async function optionalQuery(db, sql, params, fallback) {
  const inTx = db.totalCount === undefined;
  const name = `opt_${(savepointCounter += 1)}`;
  if (inTx) await db.query(`SAVEPOINT ${name}`);
  try {
    const result = await db.query(sql, params);
    if (inTx) await db.query(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (error) {
    if (inTx) await db.query(`ROLLBACK TO SAVEPOINT ${name}`).catch(() => {});
    if (['42P01', '3F000', '42703'].includes(error.code)) return fallback;
    throw error;
  }
}
const noRows = {rows: [], rowCount: 0};

async function optional(promise, fallback) {
  try { return await promise; } catch (error) { if (['42P01', '3F000', '42703'].includes(error.code)) return fallback; throw error; }
}

/** Platform the REP/DFE engines understand, from what the device reported about its operating system. Unknown stays unknown (never guessed as protected). */
function platformOf(device) {
  const text = `${device.os_family || ''} ${device.type || ''} ${device.model || ''}`.toLowerCase();
  if (/ios|iphone|ipad/.test(text)) return 'IOS';
  if (/android|galaxy|pixel|samsung/.test(text)) return 'ANDROID';
  if (/windows/.test(text)) return 'WINDOWS';
  if (/macos|mac os|macbook|imac/.test(text)) return 'MACOS';
  if (/linux|ubuntu|debian|fedora/.test(text)) return 'LINUX';
  return null;
}

/**
 * The server's own view of a device for the engines: ownership from the owner's device list, "managed" only from a VERIFIED PATPS management enrollment,
 * "attested" only from a fresh R7 trust record, "revoked" from a revoked R7 trust record or key. Returns null when the owner has no such device.
 */
async function loadTrustedDevice(db, tenantId, deviceId) {
  const device = (await db.query('SELECT * FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, String(tenantId)])).rows[0];
  if (!device) return null;
  const trust = (await optionalQuery(db, 'SELECT state, last_verified_at, attested_at FROM r7.device_trust WHERE device_id = $1', [deviceId], noRows)).rows[0] || null;
  await require('./arpe-management').reconcileEnrollment(db, tenantId, deviceId).catch(() => null); // lazy: arpe-management imports this file
  const managed = (await optionalQuery(db, `SELECT management_mode FROM patps_management_enrollments WHERE device_id = $1 AND status = 'VERIFIED' ORDER BY verified_at DESC LIMIT 1`, [deviceId], noRows)).rows[0] || null;
  const key = (await optionalQuery(db, `SELECT key_fingerprint FROM r6_device_keys WHERE device_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`, [deviceId], noRows)).rows[0] || null;
  const stamp = trust && (trust.last_verified_at || trust.attested_at);
  const at = stamp ? new Date(stamp) : null;
  return {
    id: device.id, tenantId: String(tenantId), ownerId: String(device.userId), deviceId: device.id, platform: platformOf(device),
    managed: Boolean(managed), managementPlatform: managed ? (managed.management_mode === 'ANDROID_DEVICE_OWNER' ? 'ANDROID_ENTERPRISE' : 'APPLE_MDM') : undefined,
    attested: Boolean(trust && trust.state === 'verified' && at && Number.isFinite(at.getTime()) && Date.now() - at.getTime() < DAY),
    attestedAt: at && Number.isFinite(at.getTime()) ? at : null,
    revoked: Boolean(trust && trust.state === 'revoked'),
    publicKeyThumbprint: key ? String(key.key_fingerprint) : '',
  };
}

const chainBody = (e) => JSON.stringify({id: e.id, tenantId: String(e.tenantId), actorId: String(e.actorId), deviceId: e.deviceId ?? null, action: e.action, outcome: e.outcome, reason: e.reason, payloadHash: e.payloadHash ?? null});

/**
 * One audit event to BOTH tamper-evident records, in the caller's transaction: the SIL per-tenant hash chain (sil_audit_events) and the R7 chain.
 * Either failing fails the caller, so a sensitive action never completes without its audit.
 */
async function appendEngineAudit(client, event) {
  const {tenantId, actorId, deviceId = null, action, outcome, reason = '', payloadHash = null, eventId = crypto.randomUUID(), objectId = null} = event;
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`sil-audit:${tenantId}`]);
  const previous = (await client.query('SELECT event_hash FROM sil_audit_events WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1', [String(tenantId)])).rows[0]?.event_hash || null;
  const reasonText = reason || '-';
  const eventHash = sha256(`${previous || 'GENESIS'}
${chainBody({id: eventId, tenantId, actorId, deviceId, action, outcome, reason: reasonText, payloadHash})}`);
  await client.query(
    `INSERT INTO sil_audit_events (id, tenant_id, actor_id, device_id, action, outcome, reason, payload_hash, previous_hash, event_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [eventId, String(tenantId), String(actorId), deviceId, action, outcome, reasonText, payloadHash, previous, eventHash]);
  await appendAudit(client, {ownerId: String(tenantId), type: `PATPS_${action}`, objectId: deviceId || objectId, details: {outcome, reason, eventId, payloadHash}});
  return {eventId, eventHash};
}

/** Recomputes the chain for one tenant: every event's hash must match its content and its predecessor, so an edited or removed row is found. */
async function verifySilChain(db, tenantId) {
  const rows = (await db.query('SELECT id, actor_id, device_id, action, outcome, reason, payload_hash, previous_hash, event_hash FROM sil_audit_events WHERE tenant_id = $1 ORDER BY created_at ASC, id ASC', [String(tenantId)])).rows;
  let prev = null;
  for (const row of rows) {
    if ((row.previous_hash || null) !== prev) return {ok: false, brokenAt: row.id, reason: 'previous hash does not match'};
    const expected = sha256(`${prev || 'GENESIS'}
${chainBody({id: row.id, tenantId, actorId: row.actor_id, deviceId: row.device_id, action: row.action, outcome: row.outcome, reason: row.reason, payloadHash: row.payload_hash})}`);
    if (expected !== row.event_hash) return {ok: false, brokenAt: row.id, reason: 'event hash does not match its content'};
    prev = row.event_hash;
  }
  return {ok: true, count: rows.length};
}

module.exports = {fail, sha256, DAY, inTransaction, optional, optionalQuery, noRows, platformOf, loadTrustedDevice, appendEngineAudit, verifySilChain};
