'use strict';
/**
 * The theft lock through the real R7 HTTP routes, the real evidence verification and the real automation engine (throwaway PostgreSQL).
 * Only the cryptographic boundary is replaced: the device-key middleware is a fake that names the device and its key, because R6 signing is proven
 * elsewhere (r6-agent-applications / v84 suites and the physical-device report). Everything the server decides is real.
 *
 * Provider boundaries asserted here:
 *   - a stolen-device automation never locks through R7: automated locks are paused until a delegated request to Tenant MDM exists;
 *   - ANDROID_DEVICE_OWNER_LOCK (agent-reported Device Owner) reaches only the device and key it was queued for (full progression: r7-android-lock-delivery);
 *   - LOCK_DEVICE belongs to Tenant MDM at every R7 route, including rows written before the switch.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const {createR7, createStepUpResolver} = require('../src/r7/router.cjs');
const {LOCK, installAgentLock, enrollAgent, legacyLockRow} = require('./helpers/r7-agent-lock');
const {createEngine} = require('../src/automation/user-automation-engine');
const {handlers: baseHandlers} = require('../src/automation/user-automation-handlers');
const {createDeviceLockHandler, createR7LockPort} = require('../src/automation/user-automation-device-lock');
const {createUserWorkflowsRouter} = require('../src/routes/user-workflows');
const {createUserAuthorizationsRouter} = require('../src/routes/user-authorizations');
const {createUserHistoryRouter} = require('../src/routes/user-history');
const {createUserDashboardRouter} = require('../src/routes/user-dashboard');

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;
const evidence = (extra = {}) => ({method: 'DevicePolicyManager.lockNow', managementMode: 'DEVICE_OWNER', adminActive: true, deviceSecure: true, deviceLockedAfter: true, observedAt: new Date().toISOString(), ...extra});
const receipt = () => crypto.randomBytes(32).toString('hex');

// CREATE/DROP DATABASE each force a PostgreSQL checkpoint (2-60 s measured here), hence the explicit hook limits.
suite('theft lock: queued, delivered, acknowledged, evidence, verified, audited', () => {
  let admin; let pool; let dbName; let app; let engine; let appId;
  const stolen = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_LOCK'}]};
  const owner = user => ({'x-user': user, 'x-session': `s-${user}`});
  // The faked signing boundary: "this request was signed by <id>'s registered key <key>, from the approved agent app alone".
  const device = (id, key = 'key-1') => ({'x-test-device': id, 'x-test-key': key, 'x-agent-app': '1'});

  const runOf = async user => (await pool.query('SELECT * FROM user_automation_runs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [user])).rows[0];
  const link = async runId => (await pool.query('SELECT state, result_code FROM user_automation_device_commands WHERE run_id=$1', [runId])).rows[0];
  const confirmed = async user => (await request(app).get('/automation-dashboard').set(owner(user)).expect(200)).body.stats.confirmedActions30d;
  const timeline = async (user, runId) => (await request(app).get(`/automation-history/executions/${runId}`).set(owner(user)).expect(200)).body;
  const stage = (detail, key) => detail.timeline.find(s => s.key === key)?.state;
  const notYetSuccessful = async (user, run) => {
    expect((await runOf(user)).status).not.toBe('EXECUTED');
    expect(await confirmed(user)).toBe(0);
    const detail = await timeline(user, run.id);
    expect(detail.execution.completed).toBe(false);
    expect(stage(detail, 'verified')).not.toBe('done');
  };


  /** An enrolled agent-reported Device Owner phone and its owner's MFA-verified session. Returns the phone's key id. */
  async function phone(user, deviceId) {
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,'Phone')`, [deviceId, user]);
    await pool.query(`INSERT INTO auth_sessions(id,"userId",last_step_up_at,mfa_verified_at) VALUES($1,$2,NOW(),NOW()) ON CONFLICT (id) DO NOTHING`, [`s-${user}`, user]);
    return enrollAgent(pool, {deviceId, ownerId: user, appId});
  }

  async function approvedLock(user, deviceId) {
    await phone(user, deviceId);
    const wf = (await request(app).post('/automation-workflows').set(owner(user)).send({name: 'Stolen', description: '', definition: stolen}).expect(201)).body.workflow.id;
    await pool.query(`UPDATE user_automation_workflows SET status='ACTIVE',activated_at=NOW()-INTERVAL '1 day',tested_version=version,acknowledged_permissions='[]'::jsonb WHERE id=$1`, [wf]);
    while (await engine.evaluateNextEvent()) { /* clear */ }
    await engine.publishEvent(pool, {userId: user, type: 'DEVICE_REPORTED_STOLEN', payload: {deviceId}, source: 'service', idempotencyKey: `stolen-${crypto.randomUUID()}`});
    await engine.evaluateNextEvent();
    const run = await runOf(user);
    await request(app).post(`/automation-authorizations/${run.approval_id}/decision`).set(owner(user)).send({decision: 'approve'}).expect(200);
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW() WHERE id=$1`, [run.id]);
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW()+INTERVAL '1 day' WHERE status='PENDING' AND id <> $1`, [run.id]);
    await engine.runNext();
    return run;
  }

  beforeAll(async () => {
    admin = new Pool({connectionString: baseUrl, max: 1});
    dbName = `theft_lock_${crypto.randomBytes(5).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(baseUrl); url.pathname = `/${dbName}`;
    pool = new Pool({connectionString: url.toString(), max: 8});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, plan_id TEXT DEFAULT 'pro', subscription_status TEXT DEFAULT 'active')`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT, "remoteLockEnabled" BOOLEAN DEFAULT TRUE)`);
    await pool.query(`CREATE TABLE auth_sessions(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, revoked_at TIMESTAMP, last_step_up_at TIMESTAMPTZ, mfa_verified_at TIMESTAMPTZ)`);
    for (const file of ['20261124_r7_zero_trust.sql', '20261207_r7_command_results.sql']) await pool.query(fs.readFileSync(path.join(__dirname, '../db/migrations', file), 'utf8'));
    appId = await installAgentLock(pool);
    await pool.query(`INSERT INTO users(id) SELECT 'T' || n FROM generate_series(1,6) n`);
    engine = createEngine({database: pool, workerId: 'progression', handlers: {...baseHandlers, REQUEST_DEVICE_LOCK: createDeviceLockHandler({port: createR7LockPort({pool})})}});
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; req.auth = {userId: req.headers['x-user'], sessionId: req.headers['x-session']}; next(); };
    const fakeDeviceKey = (req, res, next) => {
      const deviceId = req.headers['x-test-device'];
      if (!deviceId) return res.status(401).json({code: 'DEVICE_IDENTITY_REQUIRED'});
      req.verifiedDevice = {deviceId, keyId: req.headers['x-test-key']};
      req.auth = {deviceAuthenticated: req.headers['x-agent-app'] === '1', deviceId};
      return next();
    };
    const r7 = createR7({pool, requireUser: authenticate, requireSignedAgent: fakeDeviceKey, requireDeviceAgent: fakeDeviceKey, resolveStepUp: createStepUpResolver(pool),
      rateLimit: (_q, _s, n) => n(), requireStaff: (_q, res) => res.status(403).end(), getCurrentDeviceId: () => ''});
    app = express();
    app.use(express.json());
    app.use(createUserWorkflowsRouter(pool, authenticate));
    app.use(createUserAuthorizationsRouter(pool, authenticate, (_q, _s, n) => n()));
    app.use(createUserHistoryRouter(pool, authenticate));
    app.use(createUserDashboardRouter(pool, authenticate));
    app.use('/r7', r7);
    await engine.ready();
  }, 120000);
  afterAll(async () => { await pool.end(); await admin.query(`DROP DATABASE ${dbName}`); await admin.end(); }, 120000);

  const queueLock = (user, deviceId, action = LOCK) =>
    request(app).post(`/r7/devices/${deviceId}/commands`).set(owner(user)).set('Idempotency-Key', crypto.randomUUID()).send({action});

  test('a stolen-device automation never locks through R7: it fails honestly, queues nothing and is never shown as successful', async () => {
    const run = await approvedLock('T1', 'tl-1');
    expect((await pool.query(`SELECT 1 FROM r7.commands WHERE device_id='tl-1'`)).rowCount).toBe(0);
    expect(await link(run.id)).toEqual({state: 'FAILED', result_code: 'MDM_DELEGATION_REQUIRED'});
    await notYetSuccessful('T1', run);
    const detail = await timeline('T1', run.id);
    for (const key of ['delivered', 'device_ack', 'verified']) expect(stage(detail, key)).not.toBe('done');
  });

  test('an agent lock reaches only the device and key it was queued for; another device or an unsigned request gets nothing', async () => {
    const key = await phone('T2', 'tl-2');
    const otherKey = await phone('T3', 'tl-x');
    const id = (await queueLock('T2', 'tl-2').expect(202)).body.id;
    await request(app).post('/r7/agent/commands/pull').expect(401);
    await request(app).post(`/r7/agent/commands/${id}/result`).send({evidence: evidence()}).expect(401);
    expect((await request(app).post('/r7/agent/commands/pull').set(device('tl-x', otherKey)).expect(200)).body.commands).toEqual([]);
    await request(app).post(`/r7/agent/commands/${id}/ack`).set(device('tl-x', otherKey)).send({receiptHash: receipt(), outcome: 'executed'}).expect(404);
    await request(app).post(`/r7/agent/commands/${id}/result`).set(device('tl-x', otherKey)).send({evidence: evidence()}).expect(404);
    // The right device signing with a key that is not its current one is not handed the lock either.
    expect((await request(app).post('/r7/agent/commands/pull').set(device('tl-2', otherKey)).expect(200)).body.commands).toEqual([]);
    expect((await pool.query('SELECT state FROM r7.commands WHERE id=$1', [id])).rows[0].state).toBe('pending');
    const delivered = (await request(app).post('/r7/agent/commands/pull').set(device('tl-2', key)).expect(200)).body.commands;
    expect(delivered.map(c => c.id)).toEqual([id]);
  });

  test('LOCK_DEVICE belongs to Tenant MDM at every R7 route, including rows written before the switch', async () => {
    const key = await phone('T4', 'tl-4');
    expect((await queueLock('T4', 'tl-4', 'LOCK_DEVICE').expect(410)).body.code).toBe('MDM_COMMAND_REQUIRED');
    const pending = await legacyLockRow(pool, {deviceId: 'tl-4', ownerId: 'T4', state: 'pending', keyId: key});
    const leased = await legacyLockRow(pool, {deviceId: 'tl-4', ownerId: 'T4', state: 'leased', keyId: key});
    const acked = await legacyLockRow(pool, {deviceId: 'tl-4', ownerId: 'T4', state: 'acknowledged', keyId: key});
    expect((await request(app).post('/r7/agent/commands/pull').set(device('tl-4', key)).expect(200)).body.commands).toEqual([]); // never delivered by R7
    expect((await request(app).post(`/r7/agent/commands/${leased}/ack`).set(device('tl-4', key)).send({receiptHash: receipt(), outcome: 'executed'}).expect(410)).body.code).toBe('MDM_COMMAND_REQUIRED');
    expect((await request(app).post(`/r7/agent/commands/${acked}/result`).set(device('tl-4', key)).send({evidence: evidence({commandId: acked})}).expect(410)).body.code).toBe('MDM_COMMAND_REQUIRED');
    expect((await pool.query('SELECT state FROM r7.commands WHERE id=$1', [pending])).rows[0].state).toBe('pending');
    expect((await pool.query('SELECT 1 FROM r7.command_results WHERE command_id=$1', [acked])).rowCount).toBe(0);
  });
});
