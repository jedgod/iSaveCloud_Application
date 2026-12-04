'use strict';

/**
 * Signed lock evidence on the real R7 pipeline (throwaway PostgreSQL database; nothing real is touched).
 * The R6 request signature is verified before recordCommandResult is called in production, so these tests call it the way the route does.
 *
 * Two providers, two boundaries:
 *   - ANDROID_DEVICE_OWNER_LOCK (iSaveCloud's agent as agent-reported Device Owner) is the only R7 action that takes lock evidence;
 *   - LOCK_DEVICE belongs to Tenant MDM: R7 refuses to queue it or record evidence for it, including rows written before the switch.
 * Automated locks are paused until a delegated request to Tenant MDM exists (user-automation-device-lock.js), so an approved theft
 * automation must fail honestly and queue nothing.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const r7 = require('../src/r7/commands.cjs');
const {recordCommandResult, cleanLockEvidence, judgeLockEvidence} = require('../src/r7/command-results.cjs');
const {createEngine} = require('../src/automation/user-automation-engine');
const {handlers: baseHandlers} = require('../src/automation/user-automation-handlers');
const {createDeviceLockHandler, createR7LockPort} = require('../src/automation/user-automation-device-lock');
const {installAgentLock, enrollAgent, deliveredAgentLock, acknowledgedAgentLock, lockEvidence, legacyLockRow} = require('./helpers/r7-agent-lock');
const {createUserWorkflowsRouter} = require('../src/routes/user-workflows');
const {createUserAuthorizationsRouter} = require('../src/routes/user-authorizations');
const {createUserHistoryRouter} = require('../src/routes/user-history');
const {createUserDashboardRouter} = require('../src/routes/user-dashboard');

const good = (extra = {}) => ({method: 'DevicePolicyManager.lockNow', managementMode: 'DEVICE_OWNER', adminActive: true, deviceSecure: true, deviceLockedAfter: true, observedAt: new Date().toISOString(), ...extra});

describe('lock evidence rules', () => {
  test('only declared fields and values are accepted', () => {
    expect(cleanLockEvidence(good())).toMatchObject({managementMode: 'DEVICE_OWNER'});
    for (const bad of [null, [], good({method: 'overlay'}), good({managementMode: 'ROOT'}), good({deviceSecure: 'yes'}), good({observedAt: 'later'}), {...good(), extra: 1}]) expect(() => cleanLockEvidence(bad)).toThrow();
  });
  test('the server, not the agent, decides what counts as verified', () => {
    const now = Date.now();
    expect(judgeLockEvidence(cleanLockEvidence(good()), {acknowledgedAt: new Date(now - 5000), now})).toEqual({verified: true, reasons: []});
    expect(judgeLockEvidence(cleanLockEvidence(good({deviceSecure: false})), {now}).reasons.join(' ')).toMatch(/only turns the screen off/);
    expect(judgeLockEvidence(cleanLockEvidence(good({deviceLockedAfter: false})), {now}).verified).toBe(false);
    expect(judgeLockEvidence(cleanLockEvidence(good({adminActive: false})), {now}).verified).toBe(false);
    expect(judgeLockEvidence(cleanLockEvidence(good({managementMode: 'PROFILE_OWNER'})), {now}).reasons.join(' ')).toMatch(/work profile/);
    expect(judgeLockEvidence(cleanLockEvidence(good({observedAt: new Date(now - 10 * 60_000).toISOString()})), {now}).reasons.join(' ')).toMatch(/not recent/);
    expect(judgeLockEvidence(cleanLockEvidence(good({observedAt: new Date(now - 120_000).toISOString()})), {acknowledgedAt: new Date(now - 5000), now}).reasons.join(' ')).toMatch(/before the command was acknowledged/);
    // Evidence freshness is also bounded by when the command was issued and collected, separately from the acknowledgment.
    const early = judgeLockEvidence(cleanLockEvidence(good({observedAt: new Date(now - 90_000).toISOString()})), {acknowledgedAt: new Date(now - 85_000), createdAt: new Date(now - 30_000), leasedAt: new Date(now - 20_000), now});
    expect(early.reasons.join(' ')).toMatch(/before the command was issued/);
    expect(early.reasons.join(' ')).toMatch(/before the phone collected the command/);
  });
  test('the command id and nonce travel with the evidence and nothing else is added', () => {
    expect(cleanLockEvidence({...good(), commandId: 'c-1', nonce: 'n'.repeat(64)})).toMatchObject({commandId: 'c-1', nonce: 'n'.repeat(64)});
    expect(cleanLockEvidence(good())).not.toHaveProperty('nonce');
    expect(() => cleanLockEvidence({...good(), nonce: 5})).toThrow();
  });
});

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;

// CREATE DATABASE and DROP DATABASE each force a PostgreSQL checkpoint. Measured on this machine: 2-14 s each when idle and up to ~60 s under load, so a hook that drops several
// databases cannot fit the 30 s default. The limit is explicit here because the cost is in the database server, not in the code under test.
suite('signed lock evidence on the R7 pipeline', () => {
  let admin; let pool; let dbName; let app; let engine; let appId;
  const uuid = () => crypto.randomUUID();
  const stolen = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_LOCK'}]};
  const headers = user => ({'x-user': user, 'x-session': `s-${user}`, 'x-stepup': '1'});
  const results = async id => (await pool.query('SELECT COUNT(*)::int AS n FROM r7.command_results WHERE command_id=$1', [id])).rows[0].n;

  /** An enrolled agent-reported Device Owner phone belonging to `user`. */
  async function phone(user, deviceId) {
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,'Phone')`, [deviceId, user]);
    return enrollAgent(pool, {deviceId, ownerId: user, appId});
  }
  const report = (deviceId, commandId, evidence, keyId) => recordCommandResult({pool, deviceId, commandId, evidence, verifiedKeyId: keyId});

  beforeAll(async () => {
    admin = new Pool({connectionString: baseUrl, max: 1});
    dbName = `automation_result_${crypto.randomBytes(5).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(baseUrl); url.pathname = `/${dbName}`;
    pool = new Pool({connectionString: url.toString(), max: 8});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, plan_id TEXT DEFAULT 'pro', subscription_status TEXT DEFAULT 'active')`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT, "remoteLockEnabled" BOOLEAN DEFAULT TRUE)`);
    await pool.query(`CREATE TABLE auth_sessions(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, revoked_at TIMESTAMP, last_step_up_at TIMESTAMPTZ, mfa_verified_at TIMESTAMPTZ)`);
    for (const file of ['20261124_r7_zero_trust.sql', '20261207_r7_command_results.sql']) await pool.query(fs.readFileSync(path.join(__dirname, '../db/migrations', file), 'utf8'));
    appId = await installAgentLock(pool);
    await pool.query(`INSERT INTO users(id) SELECT 'E' || n FROM generate_series(1,8) n`);
    engine = createEngine({database: pool, workerId: 'result', handlers: {...baseHandlers, REQUEST_DEVICE_LOCK: createDeviceLockHandler({port: createR7LockPort({pool})})}});
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; req.auth = {userId: req.headers['x-user'], sessionId: req.headers['x-session']}; next(); };
    const stepUp = (_req, _res, next) => next();
    app = express();
    app.use(express.json());
    app.use(createUserWorkflowsRouter(pool, authenticate));
    app.use(createUserAuthorizationsRouter(pool, authenticate, stepUp));
    app.use(createUserHistoryRouter(pool, authenticate));
    app.use(createUserDashboardRouter(pool, authenticate));
    await engine.ready();
  }, 120000);
  afterAll(async () => {
    await pool.end();
    await admin.query(`DROP DATABASE ${dbName}`);
    await admin.end();
  }, 120000);

  test('an approved theft automation queues no lock in R7 while automated locks are paused, and never counts as confirmed', async () => {
    const keyId = await phone('E1', 'dev-auto');
    expect(keyId).toBeTruthy(); // the phone is eligible for an agent lock: automation still must not create one
    await pool.query(`INSERT INTO auth_sessions(id,"userId",last_step_up_at,mfa_verified_at) VALUES('s-E1','E1',NOW(),NOW())`);
    const wf = (await request(app).post('/automation-workflows').set(headers('E1')).send({name: 'Stolen', description: '', definition: stolen}).expect(201)).body.workflow.id;
    await pool.query(`UPDATE user_automation_workflows SET status='ACTIVE',activated_at=NOW()-INTERVAL '1 day',tested_version=version,acknowledged_permissions='[]'::jsonb WHERE id=$1`, [wf]);
    while (await engine.evaluateNextEvent()) { /* clear */ }
    await engine.publishEvent(pool, {userId: 'E1', type: 'DEVICE_REPORTED_STOLEN', payload: {deviceId: 'dev-auto'}, source: 'service', idempotencyKey: `stolen-${uuid()}`});
    await engine.evaluateNextEvent();
    const run = (await pool.query(`SELECT * FROM user_automation_runs WHERE user_id='E1' ORDER BY created_at DESC LIMIT 1`)).rows[0];
    await request(app).post(`/automation-authorizations/${run.approval_id}/decision`).set(headers('E1')).send({decision: 'approve'}).expect(200);
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW() WHERE id=$1`, [run.id]);
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW()+INTERVAL '1 day' WHERE status='PENDING' AND id <> $1`, [run.id]);
    await engine.runNext();

    expect((await pool.query(`SELECT 1 FROM r7.commands WHERE device_id='dev-auto'`)).rowCount).toBe(0);
    expect((await pool.query('SELECT state, result_code FROM user_automation_device_commands WHERE run_id=$1', [run.id])).rows[0]).toEqual({state: 'FAILED', result_code: 'MDM_DELEGATION_REQUIRED'});
    expect((await pool.query('SELECT status FROM user_automation_runs WHERE id=$1', [run.id])).rows[0].status).not.toBe('EXECUTED');
    expect((await request(app).get('/automation-dashboard').set(headers('E1')).expect(200)).body.stats.confirmedActions30d).toBe(0);
    const detail = (await request(app).get(`/automation-history/executions/${run.id}`).set(headers('E1')).expect(200)).body;
    expect(detail.execution.completed).toBe(false);
  });

  test('verified agent-lock evidence is recorded once: duplicates are idempotent, conflicts refused, the record append-only and audited', async () => {
    const keyId = await phone('E2', 'dev-ok');
    const {command, nonce} = await acknowledgedAgentLock(pool, {deviceId: 'dev-ok', ownerId: 'E2', keyId});
    const sent = lockEvidence({commandId: command.id, nonce});
    expect(await report('dev-ok', command.id, sent, keyId)).toEqual({outcome: 'verified', reasons: [], duplicate: false});
    expect((await report('dev-ok', command.id, sent, keyId)).duplicate).toBe(true);
    await expect(report('dev-ok', command.id, {...sent, deviceLockedAfter: false}, keyId)).rejects.toMatchObject({code: 'RESULT_CONFLICT'});
    await expect(pool.query(`UPDATE r7.command_results SET outcome='verified' WHERE command_id=$1`, [command.id])).rejects.toThrow(/append-only/);
    const audit = (await pool.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1 ORDER BY id`, [command.id])).rows.map(row => row.event_type);
    expect(audit).toEqual(['COMMAND_QUEUED', 'COMMAND_ACKNOWLEDGED', 'COMMAND_RESULT_VERIFIED']);
    // A command no automation is waiting on changes nothing in the automation engine.
    expect(await engine.recordDeviceEvidence({commandId: command.id, verified: true})).toEqual({tracked: false});
  });

  test('evidence that cannot confirm the lock is stored as not verified, with the reasons', async () => {
    const keyId = await phone('E3', 'dev-weak');
    const {command, nonce} = await acknowledgedAgentLock(pool, {deviceId: 'dev-weak', ownerId: 'E3', keyId});
    const out = await report('dev-weak', command.id, lockEvidence({commandId: command.id, nonce}, {deviceSecure: false, deviceLockedAfter: false}), keyId);
    expect(out.outcome).toBe('not_verified');
    expect(out.reasons.join(' ')).toMatch(/no secure lock credential/);
    expect(out.reasons.join(' ')).toMatch(/did not report the device as locked/);
    expect((await pool.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1 ORDER BY id`, [command.id])).rows.map(r => r.event_type)).toContain('COMMAND_RESULT_NOT_VERIFIED');
  });

  test('evidence is accepted only from the device and key the lock was delivered to, and only after it acknowledged', async () => {
    const keyId = await phone('E4', 'dev-4');
    const {command, nonce} = await acknowledgedAgentLock(pool, {deviceId: 'dev-4', ownerId: 'E4', keyId});
    const ev = lockEvidence({commandId: command.id, nonce});
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES('dev-other','E5','Other')`);
    await expect(report('dev-other', command.id, ev, keyId)).rejects.toMatchObject({code: 'NOT_FOUND'});
    await expect(report('dev-4', command.id, ev, '')).rejects.toMatchObject({code: 'ATTESTATION_REQUIRED'});
    await expect(report('dev-4', command.id, ev, 'another-key')).rejects.toMatchObject({code: 'DEVICE_KEY_MISMATCH'});
    await expect(report('dev-4', command.id, {...ev, method: 'overlay'}, keyId)).rejects.toMatchObject({code: 'BAD_EVIDENCE'});
    await expect(report('dev-4', command.id, lockEvidence(), keyId)).rejects.toMatchObject({code: 'EVIDENCE_NOT_BOUND'});
    expect(await results(command.id)).toBe(0);

    // Delivered but not acknowledged: nothing to report on yet.
    const pending = await deliveredAgentLock(pool, {deviceId: 'dev-4', ownerId: 'E4', keyId});
    await expect(report('dev-4', pending.command.id, lockEvidence({commandId: pending.command.id, nonce: pending.nonce}), keyId)).rejects.toMatchObject({code: 'COMMAND_NOT_ACKNOWLEDGED'});
    // Only the agent lock carries lock evidence.
    const location = await r7.enqueue({pool, actor: {id: 'E4', currentDeviceId: ''}, deviceId: 'dev-4', action: 'REQUEST_LOCATION', requestKey: crypto.randomBytes(16).toString('hex'), stepUp: undefined, payload: {}});
    await expect(report('dev-4', location.id, lockEvidence({commandId: location.id}), keyId)).rejects.toMatchObject({code: 'RESULT_NOT_APPLICABLE'});
  });

  test('LOCK_DEVICE stays with Tenant MDM: R7 will not queue it, and an old R7 lock row cannot be given a result or acknowledged', async () => {
    const keyId = await phone('E6', 'dev-mdm');
    await expect(r7.enqueue({pool, actor: {id: 'E6', currentDeviceId: ''}, deviceId: 'dev-mdm', action: 'LOCK_DEVICE', requestKey: crypto.randomBytes(16).toString('hex'), stepUp: {verifiedAt: new Date(), method: 'mfa'}, payload: {}}))
      .rejects.toMatchObject({status: 410, code: 'MDM_COMMAND_REQUIRED'});
    const acked = await legacyLockRow(pool, {deviceId: 'dev-mdm', ownerId: 'E6', state: 'acknowledged', keyId});
    await expect(report('dev-mdm', acked, lockEvidence({commandId: acked}), keyId)).rejects.toMatchObject({status: 410, code: 'MDM_COMMAND_REQUIRED'});
    const leased = await legacyLockRow(pool, {deviceId: 'dev-mdm', ownerId: 'E6', state: 'leased', keyId});
    await expect(r7.acknowledge({pool, deviceId: 'dev-mdm', commandId: leased, receiptHash: crypto.randomBytes(32).toString('hex'), outcome: 'executed', verifiedKeyId: keyId}))
      .rejects.toMatchObject({status: 410, code: 'MDM_COMMAND_REQUIRED'});
    expect(await results(acked)).toBe(0);
  });
});
