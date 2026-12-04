'use strict';
const { httpError, transaction, sha256, stable } = require('./util.cjs');
const { appendAudit } = require('./audit.cjs');
const { evaluateHardening } = require('./policy.cjs');

/**
 * Anti-theft hardening policy for an Android device managed as Device Owner. It makes unauthorized reset and reuse harder. It never wipes,
 * never resets the owner's PIN and cannot stop every recovery-mode or hardware-assisted erase.
 *
 * Five things are kept apart, and a restriction is only ever shown as "readback_confirmed" for the fourth:
 *   requested              the owner asked for it (this table)
 *   applied_unconfirmed    the agent says Android accepted the call but could not read the restriction back as set
 *   readback_confirmed     a report signed by the device's hardware-attested key says Android itself returned the restriction as set,
 *                          and the agent is the Device Owner. The server cannot read the phone: this is the device's signed word, never "proven".
 *   failed                 Android refused, or the agent is not the Device Owner
 *   changed_after_confirmation   it was confirmed for this policy version and a later report no longer reads it back as set
 * Removal is tracked the same way: removal_pending until a report reads it back as NOT set, then removed_confirmed.
 */
const RESTRICTIONS = ['DISALLOW_FACTORY_RESET', 'DISALLOW_SAFE_BOOT', 'DISALLOW_ADD_USER', 'DISALLOW_DEBUGGING_FEATURES'];
const FRP_STATES = new Set(['applied', 'not_configured', 'unsupported', 'failed']);
const MODES = new Set(['DEVICE_OWNER', 'DEVICE_ADMIN', 'PROFILE_OWNER']);
const MAX_REPORT_AGE_MS = 10 * 60 * 1000;
const REPORT_STALE_MS = 24 * 60 * 60 * 1000;
const FRP_ACCOUNT = /^[A-Za-z0-9._-]{1,64}$/;

function cleanRequest({ restrictions, frpAccounts = [] }) {
  if (!Array.isArray(restrictions) || restrictions.length > RESTRICTIONS.length) throw httpError(400, 'BAD_POLICY', 'restrictions must be a list');
  for (const r of restrictions) if (!RESTRICTIONS.includes(r)) throw httpError(400, 'BAD_POLICY', `Unsupported restriction: ${String(r).slice(0, 40)}`);
  if (!Array.isArray(frpAccounts) || frpAccounts.length > 10 || !frpAccounts.every((a) => typeof a === 'string' && FRP_ACCOUNT.test(a))) throw httpError(400, 'BAD_POLICY', 'frpAccounts must be up to 10 account identifiers');
  return { restrictions: [...new Set(restrictions)].sort(), frpAccounts: [...new Set(frpAccounts)].sort() };
}

async function trustRow(client, deviceId, forUpdate = false) {
  return (await client.query(`SELECT * FROM r7.device_trust WHERE device_id=$1${forUpdate ? ' FOR UPDATE' : ''}`, [deviceId])).rows[0];
}

/** Owner asks for a policy. Same gates as a sensitive device command: owner, attested and fresh device, MFA step-up. Nothing is "applied" by this call. */
async function request({ pool, actor, deviceId, restrictions, frpAccounts, stepUp }) {
  const clean = cleanRequest({ restrictions, frpAccounts });
  return transaction(pool, async (c) => {
    const device = await trustRow(c, deviceId, true);
    const decision = evaluateHardening({ actor, device, action: 'SET_THEFT_HARDENING', stepUp });
    if (!decision.allow) throw httpError(403, decision.code, 'Denied');
    const prev = (await c.query('SELECT * FROM r7.hardening_policies WHERE device_id=$1 FOR UPDATE', [deviceId])).rows[0];
    const before = prev ? prev.restrictions : [];
    // Restrictions the agent previously applied and that are no longer wanted must be actively removed and read back as removed.
    const removed = [...new Set([...(prev?.removed || []), ...before])].filter((r) => !clean.restrictions.includes(r));
    const version = (prev?.version || 0) + 1;
    await c.query(
      `INSERT INTO r7.hardening_policies(device_id,owner_id,restrictions,removed,frp_accounts,version,requested_at) VALUES($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6,now())
       ON CONFLICT (device_id) DO UPDATE SET owner_id=EXCLUDED.owner_id, restrictions=EXCLUDED.restrictions, removed=EXCLUDED.removed, frp_accounts=EXCLUDED.frp_accounts, version=EXCLUDED.version, requested_at=now()`,
      [deviceId, actor.id, JSON.stringify(clean.restrictions), JSON.stringify(removed), JSON.stringify(clean.frpAccounts), version]);
    await appendAudit(c, { ownerId: actor.id, type: 'HARDENING_REQUESTED', objectId: deviceId, details: { version, restrictions: clean.restrictions, removed, frpAccounts: clean.frpAccounts.length } });
    return { version, restrictions: clean.restrictions, removed };
  });
}

/** What the device agent must apply. It is identified by its device key, never by a client-supplied owner. */
async function forAgent({ pool, deviceId }) {
  const p = (await pool.query('SELECT restrictions, removed, frp_accounts, version FROM r7.hardening_policies WHERE device_id=$1', [deviceId])).rows[0];
  return { version: p?.version || 0, apply: p?.restrictions || [], remove: p?.removed || [], frpAccounts: p?.frp_accounts || [], managed: RESTRICTIONS };
}

function cleanReport(input) {
  const bad = (m) => httpError(400, 'BAD_REPORT', m);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('report must be an object');
  const allowed = new Set(['version', 'managementMode', 'apiLevel', 'restrictions', 'frp', 'observedAt']);
  for (const k of Object.keys(input)) if (!allowed.has(k)) throw bad(`Unsupported report field: ${k}`);
  if (!Number.isInteger(input.version) || input.version < 0) throw bad('version');
  if (!MODES.has(input.managementMode)) throw bad('managementMode');
  if (!Number.isInteger(input.apiLevel) || input.apiLevel < 21 || input.apiLevel > 100) throw bad('apiLevel');
  const t = Date.parse(input.observedAt);
  if (!Number.isFinite(t)) throw bad('observedAt');
  if (!input.restrictions || typeof input.restrictions !== 'object' || Array.isArray(input.restrictions)) throw bad('restrictions');
  const restrictions = {};
  for (const [name, v] of Object.entries(input.restrictions)) {
    if (!RESTRICTIONS.includes(name)) throw bad(`Unknown restriction: ${name.slice(0, 40)}`);
    if (!v || typeof v.accepted !== 'boolean' || typeof v.readBack !== 'boolean' || Object.keys(v).some((k) => !['accepted', 'readBack'].includes(k))) throw bad(`restriction ${name}`);
    restrictions[name] = { accepted: v.accepted, readBack: v.readBack };
  }
  const frp = input.frp || { state: 'not_configured', readBack: false };
  if (!FRP_STATES.has(frp.state) || typeof frp.readBack !== 'boolean') throw bad('frp');
  return { version: input.version, managementMode: input.managementMode, apiLevel: input.apiLevel, restrictions, frp: { state: frp.state, readBack: frp.readBack }, observedAt: new Date(t).toISOString() };
}

function judge(report, policy) {
  const isOwner = report.managementMode === 'DEVICE_OWNER';
  const states = {};
  for (const name of RESTRICTIONS) {
    const r = report.restrictions[name];
    if (policy.restrictions.includes(name)) {
      if (!isOwner) states[name] = 'failed';
      else if (!r) states[name] = 'requested';
      else if (r.accepted && r.readBack) states[name] = 'readback_confirmed';
      else if (r.accepted) states[name] = 'applied_unconfirmed';
      else states[name] = 'failed';
    } else if ((policy.removed || []).includes(name)) {
      states[name] = r && !r.readBack && isOwner ? 'removed_confirmed' : 'removal_pending';
    } else if (r && r.readBack) states[name] = 'present_but_not_requested';
  }
  let frp = 'not_configured';
  if (policy.frp_accounts.length) frp = report.apiLevel < 30 ? 'unsupported' : !isOwner ? 'failed' : report.frp.state === 'applied' && report.frp.readBack ? 'readback_confirmed' : report.frp.state === 'applied' ? 'applied_unconfirmed' : report.frp.state === 'unsupported' ? 'unsupported' : 'failed';
  return { restrictions: states, frp };
}

/** The signed device report for the CURRENT policy version. A report for any other version is refused, so an old report can never confirm a new policy. */
async function recordReport({ pool, deviceId, report, verifiedKeyId, now = Date.now() }) {
  const clean = cleanReport(report);
  const t = Date.parse(clean.observedAt);
  if (t > now + 60_000 || now - t > MAX_REPORT_AGE_MS) throw httpError(409, 'REPORT_NOT_RECENT', 'The report is not recent');
  return transaction(pool, async (c) => {
    const policy = (await c.query('SELECT * FROM r7.hardening_policies WHERE device_id=$1 FOR UPDATE', [deviceId])).rows[0];
    if (!policy) throw httpError(404, 'NO_POLICY', 'No hardening policy for this device');
    if (clean.version !== policy.version) throw httpError(409, 'STALE_VERSION', 'That is not the current policy version');
    const verdict = judge(clean, policy);
    await c.query('INSERT INTO r7.hardening_reports(device_id,policy_version,management_mode,report,verdict,verified_key_id) VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6)',
      [deviceId, policy.version, clean.managementMode, JSON.stringify(clean), JSON.stringify(verdict), verifiedKeyId]);
    await appendAudit(c, { ownerId: policy.owner_id, type: 'HARDENING_REPORTED', objectId: deviceId, details: { version: policy.version, mode: clean.managementMode, verdict, reportHash: sha256(stable(clean)) } });
    return verdict;
  });
}

/** Owner view: one state per restriction, derived only from the stored requests and signed reports. */
async function status({ pool, actor, deviceId, now = Date.now() }) {
  const trust = await trustRow(pool, deviceId);
  if (!trust || trust.owner_id !== actor.id) throw httpError(404, 'NOT_FOUND');
  const policy = (await pool.query('SELECT * FROM r7.hardening_policies WHERE device_id=$1', [deviceId])).rows[0];
  if (!policy) return { policy: null, restrictions: {}, frp: 'not_configured', note: NOTE };
  const reports = (await pool.query('SELECT verdict, recorded_at FROM r7.hardening_reports WHERE device_id=$1 AND policy_version=$2 ORDER BY id', [deviceId, policy.version])).rows;
  const latest = reports[reports.length - 1];
  const restrictions = {};
  for (const name of RESTRICTIONS) {
    const wanted = policy.restrictions.includes(name);
    const gone = (policy.removed || []).includes(name);
    if (!wanted && !gone) continue;
    let state = latest ? latest.verdict.restrictions[name] : (wanted ? 'requested' : 'removal_pending');
    if (state === undefined) state = wanted ? 'requested' : 'removal_pending';
    // Confirmed once, no longer read back as set: it was removed or changed on the device.
    if (wanted && latest && state !== 'readback_confirmed' && reports.some((r) => r.verdict.restrictions[name] === 'readback_confirmed')) state = 'changed_after_confirmation';
    restrictions[name] = state;
  }
  const ageMs = latest ? now - new Date(latest.recorded_at).getTime() : null;
  return { policy: { version: policy.version, restrictions: policy.restrictions, removed: policy.removed, requestedAt: policy.requested_at }, restrictions, frp: latest ? latest.verdict.frp : (policy.frp_accounts.length ? 'requested' : 'not_configured'),
    lastReportAt: latest ? latest.recorded_at : null, reportStale: ageMs === null ? null : ageMs > REPORT_STALE_MS, note: NOTE };
}
const NOTE = 'readback_confirmed is the device\'s own signed report of what Android returned. It makes a reset harder; it cannot prevent every recovery-mode or hardware-assisted erase, and it never resets or reveals the owner\'s PIN.';

module.exports = { RESTRICTIONS, request, forAgent, recordReport, status, cleanReport, judge, cleanRequest };
