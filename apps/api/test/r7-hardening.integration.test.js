'use strict';
/**
 * Anti-theft hardening policy on the real R7 schema (throwaway PostgreSQL database). Proves the server keeps requested, applied-unconfirmed,
 * read-back-confirmed, failed, changed-after-confirmation and removal apart, and never reports a restriction active because a request was sent.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {Pool} = require('pg');
const hardening = require('../src/r7/hardening.cjs');
const {evaluateHardening, evaluate} = require('../src/r7/policy.cjs');

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;

describe('hardening policy rules (no database)', () => {
  const device = {owner_id: 'o1', state: 'verified', r6_key_id: 'k', attested_at: new Date(), last_verified_at: new Date(), risk_score: 0, device_id: 'd'};
  const mfa = {verifiedAt: new Date(), method: 'mfa'};
  test('needs the owner, an attested device and a fresh MFA step-up; is not a queue command', () => {
    expect(evaluateHardening({actor: {id: 'o1'}, device, action: 'SET_THEFT_HARDENING', stepUp: mfa}).allow).toBe(true);
    expect(evaluateHardening({actor: {id: 'o1'}, device, action: 'SET_THEFT_HARDENING', stepUp: {verifiedAt: new Date(), method: 'password-only'}}).code).toBe('MFA_STEP_UP_REQUIRED');
    expect(evaluateHardening({actor: {id: 'o2'}, device, action: 'SET_THEFT_HARDENING', stepUp: mfa}).code).toBe('OWNER_REQUIRED');
    expect(evaluateHardening({actor: {id: 'o1'}, device: {...device, state: 'revoked'}, action: 'SET_THEFT_HARDENING', stepUp: mfa}).code).toBe('ATTESTATION_REQUIRED');
    expect(evaluate({actor: {id: 'o1'}, device, action: 'SET_THEFT_HARDENING', stepUp: mfa}).code).toBe('ACTION_UNSUPPORTED'); // cannot be queued as a command
  });
  test('requests accept only the four named restrictions and plain account identifiers', () => {
    expect(hardening.cleanRequest({restrictions: ['DISALLOW_SAFE_BOOT', 'DISALLOW_SAFE_BOOT']}).restrictions).toEqual(['DISALLOW_SAFE_BOOT']);
    for (const bad of [{restrictions: ['DISALLOW_WIPE_DATA']}, {restrictions: 'x'}, {restrictions: [], frpAccounts: ['a b']}, {restrictions: [], frpAccounts: new Array(11).fill('a')}])
      expect(() => hardening.cleanRequest(bad)).toThrow();
  });
});

// CREATE DATABASE and DROP DATABASE each force a PostgreSQL checkpoint. Measured on this machine: 2-14 s each when idle and up to ~60 s under load, so a hook that drops several
// databases cannot fit the 30 s default. The limit is explicit here because the cost is in the database server, not in the code under test.
suite('hardening policy: requested, applied, read back, changed, removed', () => {
  let admin, pool, dbName;
  const owner = {id: 'H1'}; const mfa = () => ({verifiedAt: new Date(), method: 'mfa'});
  const report = (version, restrictions, extra = {}) => ({version, managementMode: 'DEVICE_OWNER', apiLevel: 33, observedAt: new Date().toISOString(), restrictions, frp: {state: 'not_configured', readBack: false}, ...extra});
  const ok = {accepted: true, readBack: true};
  let n = 0;
  async function device(user = 'H1') {
    const id = `hd-${++n}`;
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,'Phone')`, [id, user]);
    await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES($1,$2,'verified','key-1',NOW(),NOW(),0)`, [id, user]);
    return id;
  }
  const ask = (deviceId, restrictions, extra = {}) => hardening.request({pool, actor: owner, deviceId, restrictions, stepUp: mfa(), ...extra});
  const state = (deviceId) => hardening.status({pool, actor: owner, deviceId});
  const send = (deviceId, rep) => hardening.recordReport({pool, deviceId, report: rep, verifiedKeyId: 'key-1'});

  beforeAll(async () => {
    admin = new Pool({connectionString: baseUrl, max: 1});
    dbName = `hardening_${crypto.randomBytes(5).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(baseUrl); url.pathname = `/${dbName}`;
    pool = new Pool({connectionString: url.toString(), max: 4});
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT)`);
    for (const file of ['20261124_r7_zero_trust.sql', '20261209_r7_device_hardening.sql']) await pool.query(fs.readFileSync(path.join(__dirname, '../db/migrations', file), 'utf8'));
  }, 120000);
  afterAll(async () => { await pool.end(); await admin.query(`DROP DATABASE ${dbName}`); await admin.end(); });

  test('a request alone is only "requested"; nothing is active', async () => {
    const d = await device();
    await ask(d, ['DISALLOW_FACTORY_RESET', 'DISALLOW_SAFE_BOOT']);
    const s = await state(d);
    expect(s.restrictions).toEqual({DISALLOW_FACTORY_RESET: 'requested', DISALLOW_SAFE_BOOT: 'requested'});
    expect(Object.values(s.restrictions)).not.toContain('readback_confirmed');
    expect(s.note).toMatch(/cannot prevent every recovery-mode/);
    expect(await hardening.forAgent({pool, deviceId: d})).toMatchObject({version: 1, apply: ['DISALLOW_FACTORY_RESET', 'DISALLOW_SAFE_BOOT'], remove: []});
  }, 120000);

  test('accepted without a read-back is not confirmed; a signed read-back is; a refusal is a failure', async () => {
    const d = await device();
    await ask(d, ['DISALLOW_FACTORY_RESET', 'DISALLOW_SAFE_BOOT', 'DISALLOW_ADD_USER']);
    await send(d, report(1, {DISALLOW_FACTORY_RESET: ok, DISALLOW_SAFE_BOOT: {accepted: true, readBack: false}, DISALLOW_ADD_USER: {accepted: false, readBack: false}}));
    expect((await state(d)).restrictions).toEqual({DISALLOW_FACTORY_RESET: 'readback_confirmed', DISALLOW_SAFE_BOOT: 'applied_unconfirmed', DISALLOW_ADD_USER: 'failed'});
  });

  test('only a Device Owner report can confirm; a device admin report cannot', async () => {
    const d = await device();
    await ask(d, ['DISALLOW_FACTORY_RESET']);
    await send(d, report(1, {DISALLOW_FACTORY_RESET: ok}, {managementMode: 'DEVICE_ADMIN'}));
    expect((await state(d)).restrictions.DISALLOW_FACTORY_RESET).toBe('failed');
  });

  test('a restriction confirmed and later read back as not set is reported as changed', async () => {
    const d = await device();
    await ask(d, ['DISALLOW_FACTORY_RESET']);
    await send(d, report(1, {DISALLOW_FACTORY_RESET: ok}));
    expect((await state(d)).restrictions.DISALLOW_FACTORY_RESET).toBe('readback_confirmed');
    await send(d, report(1, {DISALLOW_FACTORY_RESET: {accepted: true, readBack: false}}));
    expect((await state(d)).restrictions.DISALLOW_FACTORY_RESET).toBe('changed_after_confirmation');
  });

  test('dropping a restriction asks the device to remove it, and only a read-back as unset confirms removal', async () => {
    const d = await device();
    await ask(d, ['DISALLOW_FACTORY_RESET', 'DISALLOW_SAFE_BOOT']);
    await send(d, report(1, {DISALLOW_FACTORY_RESET: ok, DISALLOW_SAFE_BOOT: ok}));
    await ask(d, ['DISALLOW_FACTORY_RESET']);
    expect(await hardening.forAgent({pool, deviceId: d})).toMatchObject({version: 2, apply: ['DISALLOW_FACTORY_RESET'], remove: ['DISALLOW_SAFE_BOOT']});
    expect((await state(d)).restrictions).toEqual({DISALLOW_FACTORY_RESET: 'requested', DISALLOW_SAFE_BOOT: 'removal_pending'});
    await send(d, report(2, {DISALLOW_FACTORY_RESET: ok, DISALLOW_SAFE_BOOT: {accepted: true, readBack: true}}));
    expect((await state(d)).restrictions.DISALLOW_SAFE_BOOT).toBe('removal_pending'); // still set on the device
    await send(d, report(2, {DISALLOW_FACTORY_RESET: ok, DISALLOW_SAFE_BOOT: {accepted: true, readBack: false}}));
    expect((await state(d)).restrictions).toEqual({DISALLOW_FACTORY_RESET: 'readback_confirmed', DISALLOW_SAFE_BOOT: 'removed_confirmed'});
  });

  test('a report for an old version, a stale or future report, and a malformed report are refused', async () => {
    const d = await device();
    await ask(d, ['DISALLOW_FACTORY_RESET']);
    await ask(d, ['DISALLOW_FACTORY_RESET', 'DISALLOW_SAFE_BOOT']);
    await expect(send(d, report(1, {DISALLOW_FACTORY_RESET: ok}))).rejects.toMatchObject({code: 'STALE_VERSION'}); // an old report cannot confirm the new policy
    await expect(send(d, report(2, {}, {observedAt: new Date(Date.now() - 3600_000).toISOString()}))).rejects.toMatchObject({code: 'REPORT_NOT_RECENT'});
    await expect(send(d, report(2, {}, {observedAt: new Date(Date.now() + 3600_000).toISOString()}))).rejects.toMatchObject({code: 'REPORT_NOT_RECENT'});
    for (const bad of [report(2, {DISALLOW_WIPE_DATA: ok}), report(2, {DISALLOW_FACTORY_RESET: {accepted: 'yes', readBack: true}}), {...report(2, {}), extra: 1}, report(2, {}, {managementMode: 'ROOT'})])
      await expect(send(d, bad)).rejects.toMatchObject({code: 'BAD_REPORT'});
    expect((await state(d)).restrictions).toEqual({DISALLOW_FACTORY_RESET: 'requested', DISALLOW_SAFE_BOOT: 'requested'});
  });

  test('Factory Reset Protection is separate: unsupported below Android 11, confirmed only by read-back, not_configured without accounts', async () => {
    const d = await device(); const e = await device(); const f = await device();
    await ask(d, [], {frpAccounts: ['123456789012345678901']});
    await send(d, report(1, {}, {apiLevel: 29}));
    expect((await state(d)).frp).toBe('unsupported');
    await ask(e, [], {frpAccounts: ['123456789012345678901']});
    await send(e, report(1, {}, {frp: {state: 'applied', readBack: false}}));
    expect((await state(e)).frp).toBe('applied_unconfirmed');
    await send(e, report(1, {}, {frp: {state: 'applied', readBack: true}}));
    expect((await state(e)).frp).toBe('readback_confirmed');
    await ask(f, ['DISALLOW_FACTORY_RESET']);
    await send(f, report(1, {DISALLOW_FACTORY_RESET: ok}));
    expect((await state(f)).frp).toBe('not_configured');
  });

  test('the owner gates apply, another owner sees nothing, and reports are append-only and audited', async () => {
    const d = await device();
    await expect(hardening.request({pool, actor: {id: 'H2'}, deviceId: d, restrictions: [], stepUp: mfa()})).rejects.toMatchObject({code: 'OWNER_REQUIRED'});
    await expect(hardening.request({pool, actor: owner, deviceId: d, restrictions: [], stepUp: {verifiedAt: new Date(), method: 'password-only'}})).rejects.toMatchObject({code: 'MFA_STEP_UP_REQUIRED'});
    await expect(hardening.status({pool, actor: {id: 'H2'}, deviceId: d})).rejects.toMatchObject({status: 404});
    await ask(d, ['DISALLOW_FACTORY_RESET']);
    await send(d, report(1, {DISALLOW_FACTORY_RESET: ok}));
    await expect(pool.query(`UPDATE r7.hardening_reports SET verdict='{}'::jsonb WHERE device_id=$1`, [d])).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM r7.hardening_reports WHERE device_id=$1`, [d])).rejects.toThrow(/append-only/);
    const audit = (await pool.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1 ORDER BY id`, [d])).rows.map(r => r.event_type);
    expect(audit).toEqual(['HARDENING_REQUESTED', 'HARDENING_REPORTED']);
    expect((await pool.query(`SELECT count(*)::int c FROM r7.commands WHERE device_id=$1`, [d])).rows[0].c).toBe(0); // never a queued command
  });

  test('every device-side call is scoped to the key\'s device: no device can read or report another device\'s policy', async () => {
    const a = await device(); const b = await device();
    await ask(a, ['DISALLOW_FACTORY_RESET']);
    expect((await hardening.forAgent({pool, deviceId: b})).apply).toEqual([]);
    await expect(send(b, report(1, {DISALLOW_FACTORY_RESET: ok}))).rejects.toMatchObject({code: 'NO_POLICY'});
  });
});
