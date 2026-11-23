'use strict';
/**
 * Device trust is provisioned ONLY by the verified R6 enrollment (never by a public R7 call): R6 calls onKeyEvent inside its own
 * transaction when a hardware-attested key is enrolled, rotated or revoked, and onSignedRequest when a request signature verifies.
 * All hooks are no-ops until the R7 migration has been applied, so R6 keeps working on its own.
 */
const { newId, httpError, transaction } = require('./util.cjs');
const { scoreRisk, deviceSignals, combine } = require('./risk.cjs');
const { appendAudit } = require('./audit.cjs');
const { HIGH_RISK } = require('./policy.cjs');

let r7Present = { value: false, checkedAt: 0 };
async function hasR7(db) {
  if (r7Present.value) return true;
  if (Date.now() - r7Present.checkedAt < 30000) return false;
  r7Present = { value: (await db.query("SELECT to_regclass('r7.device_trust') AS t")).rows[0].t !== null, checkedAt: Date.now() };
  return r7Present.value;
}

async function onKeyEvent(client, { event, deviceId, ownerId, keyId }) {
  if (!(await hasR7(client))) return;
  if (event === 'enrolled' || event === 'rotated') {
    await client.query(
      `INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score,risk_updated_at)
       VALUES($1,$2,'verified',$3,now(),now(),0,now())
       ON CONFLICT (device_id) DO UPDATE SET owner_id=EXCLUDED.owner_id, state='verified', r6_key_id=EXCLUDED.r6_key_id,
         attested_at=now(), last_verified_at=now(),
         risk_score=GREATEST(0, r7.device_trust.risk_score - FLOOR(EXTRACT(EPOCH FROM (now()-r7.device_trust.risk_updated_at))/3600*10)::int),
         risk_updated_at=now(), version=r7.device_trust.version+1, updated_at=now()`,
      [deviceId, ownerId, keyId]);
    await appendAudit(client, { ownerId, type: event === 'rotated' ? 'DEVICE_TRUST_ROTATED' : 'DEVICE_TRUST_VERIFIED', objectId: deviceId, details: { keyId } });
  } else if (event === 'revoked') {
    const r = await client.query(`UPDATE r7.device_trust SET state='revoked', version=version+1, updated_at=now() WHERE device_id=$1 AND state<>'revoked' RETURNING device_id`, [deviceId]);
    if (r.rowCount) await appendAudit(client, { ownerId, type: 'DEVICE_TRUST_REVOKED', objectId: deviceId, details: { keyId } });
  }
}

// Throttled: a verified signature proves possession of the attested key, which keeps the trust record fresh.
async function onSignedRequest(db, { deviceId, keyId }) {
  if (!(await hasR7(db))) return;
  await db.query(
    `UPDATE r7.device_trust SET last_verified_at=now() WHERE device_id=$1 AND r6_key_id=$2 AND state='verified'
       AND (last_verified_at IS NULL OR last_verified_at < now()-interval '30 seconds')`, [deviceId, keyId]);
}

// Records a reading, folds it into the device score (never dropping faster than the decay), and opens an incident + alert
// once the score reaches the high-risk threshold. `source` is 'device' (self-reported, filtered) or 'server'.
async function applyRisk(client, trust, { signals, eventType, source }) {
  const clean = source === 'device' ? deviceSignals(signals) : signals;
  const reading = scoreRisk(clean);
  const elapsed = Date.now() - new Date(trust.risk_updated_at).getTime();
  const score = combine(trust.risk_score, elapsed, reading.score, { additive: source === 'server' });
  await client.query('INSERT INTO r7.risk_events(id,owner_id,device_id,event_type,score,signals) VALUES($1,$2,$3,$4,$5,$6::jsonb)', [newId(), trust.owner_id, trust.device_id, eventType, reading.score, JSON.stringify(clean)]);
  await client.query('UPDATE r7.device_trust SET risk_score=$1, risk_updated_at=now(), updated_at=now() WHERE device_id=$2', [score, trust.device_id]);
  await appendAudit(client, { ownerId: trust.owner_id, type: 'RISK_REPORTED', objectId: trust.device_id, details: { source, score, reasons: reading.reasons } });
  let incidentId = null;
  if (score >= HIGH_RISK) {
    const id = newId();
    const created = await client.query(
      `INSERT INTO r7.incidents(id,owner_id,device_id,severity,category) VALUES($1,$2,$3,$4,'DEVICE_RISK')
       ON CONFLICT (device_id) WHERE status <> 'resolved' AND category = 'DEVICE_RISK' DO NOTHING RETURNING id`,
      [id, trust.owner_id, trust.device_id, score >= 90 ? 'critical' : 'high']);
    if (created.rowCount) {
      incidentId = id;
      await client.query('INSERT INTO r7.security_alerts(id,owner_id,incident_id,severity,title) VALUES($1,$2,$3,$4,$5)', [newId(), trust.owner_id, id, score >= 90 ? 'critical' : 'high', 'A device you own shows signs of compromise']);
      await appendAudit(client, { ownerId: trust.owner_id, type: 'INCIDENT_OPENED', objectId: id, details: { deviceId: trust.device_id, score } });
    }
  }
  return { score, level: reading.level, reasons: reading.reasons, incidentId };
}

async function reportDeviceRisk({ pool, deviceId, signals }) {
  if (!signals || typeof signals !== 'object' || Array.isArray(signals)) throw httpError(400, 'INVALID_SIGNALS');
  return transaction(pool, async (c) => {
    const d = await c.query('SELECT * FROM r7.device_trust WHERE device_id=$1 FOR UPDATE', [deviceId]);
    if (!d.rowCount || d.rows[0].state !== 'verified') throw httpError(403, 'DEVICE_NOT_VERIFIED');
    return applyRisk(c, d.rows[0], { signals, eventType: 'DEVICE_SIGNAL', source: 'device' });
  });
}

// Server-observed facts (never accepted from a device): replay, failed attestation, session anomalies.
async function reportServerSignal(pool, { deviceId, signals, eventType }) {
  if (!(await hasR7(pool))) return null;
  return transaction(pool, async (c) => {
    const d = await c.query('SELECT * FROM r7.device_trust WHERE device_id=$1 FOR UPDATE', [deviceId]);
    if (!d.rowCount) return null;
    return applyRisk(c, d.rows[0], { signals, eventType, source: 'server' });
  });
}

module.exports = { onKeyEvent, onSignedRequest, reportDeviceRisk, reportServerSignal, hasR7 };
