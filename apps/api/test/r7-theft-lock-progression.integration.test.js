'use strict';
/**
 * The whole theft-lock progression through the real R7 HTTP routes, the real evidence verification and the real automation engine (throwaway PostgreSQL).
 * Only the cryptographic boundary is replaced: the device-key middleware is a fake that names the device, because R6 signing is proven elsewhere
 * (r6-agent-applications / v84 suites and the physical-device report). Everything the server decides is real.
 *
 * Asserted at every stage: an automation is never reported as successful because the command was queued, delivered or acknowledged; only verified evidence completes it.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const {createR7} = require('../src/r7/router.cjs');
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

// CREATE/DROP DATABASE each force a PostgreSQL checkpoint (2-60 s measured here), hence the explicit hook limits.
suite('theft lock: queued, delivered, acknowledged, evidence, verified, audited', () => {
  let admin; let pool; let dbName; let app; let engine;
  const stolen = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_LOCK'}]};
  const owner = user => ({'x-user': user, 'x-session': `s-${user}`});
  const device = id => ({'x-test-device': id}); // the faked signing boundary: "this request was signed by <id>'s registered key"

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

  // The worker's next pass over the run after the device acknowledged (what user-automation-worker does on its own schedule).
  const settle = async runId => { await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW() WHERE id=$1`, [runId]); await engine.runNext(); };

  async function approvedLock(user, deviceId) {
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,'Phone')`, [deviceId, user]);
    await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES($1,$2,'verified','key-1',NOW(),NOW(),10)`, [deviceId, user]);
    await pool.query(`INSERT INTO auth_sessions(id,"userId",last_step_up_at,mfa_verified_at) VALUES($1,$2,NOW(),NOW())`, [`s-${user}`, user]);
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
    await pool.query(`INSERT INTO users(id) SELECT 'T' || n FROM generate_series(1,6) n`);
    engine = createEngine({database: pool, workerId: 'progression', handlers: {...baseHandlers, REQUEST_DEVICE_LOCK: createDeviceLockHandler({port: createR7LockPort({pool})})}});
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; req.auth = {userId: req.headers['x-user'], sessionId: req.headers['x-session']}; next(); };
    const fakeDeviceKey = (req, res, next) => {
      const deviceId = req.headers['x-test-device'];
      if (!deviceId) return res.status(401).json({code: 'DEVICE_IDENTITY_REQUIRED'});
      req.verifiedDevice = {deviceId, keyId: 'key-1'}; return next();
    };
    const r7 = createR7({pool, requireUser: authenticate, requireSignedAgent: fakeDeviceKey, requireDeviceAgent: fakeDeviceKey, resolveStepUp: (_q, _s, n) => n(),
      rateLimit: (_q, _s, n) => n(), requireStaff: (_q, res) => res.status(403).end()});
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

  test('every stage is recorded, and only verified evidence completes the automation', async () => {
    const run = await approvedLock('T1', 'tl-1');
    // 1. queued
    const [command] = (await pool.query('SELECT * FROM r7.commands WHERE device_id=$1', ['tl-1'])).rows;
    expect(command).toMatchObject({action: 'LOCK_DEVICE', state: 'pending'});
    expect((await link(run.id)).state).toBe('QUEUED');
    await notYetSuccessful('T1', run);

    // 2. delivered: the device pulls through the real route
    const pulled = await request(app).post('/r7/agent/commands/pull').set(device('tl-1')).expect(200);
    expect(pulled.body.commands.map(c => c.id)).toEqual([command.id]);
    await engine.pollDevices();
    expect((await link(run.id)).state).toBe('DELIVERED');
    await notYetSuccessful('T1', run);

    // 3. acknowledged: the device says it handled it. Still not a lock.
    await request(app).post(`/r7/agent/commands/${command.id}/ack`).set(device('tl-1')).send({receiptHash: crypto.randomBytes(32).toString('hex'), outcome: 'executed'}).expect(200);
    await engine.pollDevices();
    expect((await link(run.id)).state).toBe('ACKNOWLEDGED');
    await settle(run.id);
    expect((await runOf('T1')).status).toBe('UNVERIFIED');
    await notYetSuccessful('T1', run);

    // 4-6. evidence submitted, judged by the server, command execution confirmed
    const result = await request(app).post(`/r7/agent/commands/${command.id}/result`).set(device('tl-1')).send({evidence: evidence()}).expect(200);
    expect(result.body).toEqual({outcome: 'verified', reasons: []});
    expect((await runOf('T1')).status).toBe('EXECUTED');
    expect((await link(run.id)).state).toBe('VERIFIED');
    expect(await confirmed('T1')).toBe(1);
    const detail = await timeline('T1', run.id);
    expect(detail.execution).toMatchObject({status: 'Successful', completed: true});
    for (const key of ['authorized', 'command_queued', 'delivered', 'device_ack', 'verified']) expect(stage(detail, key)).toBe('done');

    // 7. audit chain
    const audit = (await pool.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1 ORDER BY id`, [command.id])).rows.map(r => r.event_type);
    expect(audit).toEqual(['COMMAND_QUEUED', 'COMMAND_ACKNOWLEDGED', 'COMMAND_RESULT_VERIFIED']);
  });

  test('evidence that does not show a secure native lock leaves the automation unverified and says why', async () => {
    const run = await approvedLock('T2', 'tl-2');
    const [command] = (await pool.query('SELECT * FROM r7.commands WHERE device_id=$1', ['tl-2'])).rows;
    await request(app).post('/r7/agent/commands/pull').set(device('tl-2')).expect(200);
    await request(app).post(`/r7/agent/commands/${command.id}/ack`).set(device('tl-2')).send({receiptHash: crypto.randomBytes(32).toString('hex'), outcome: 'executed'}).expect(200);
    await engine.pollDevices();
    await settle(run.id);
    const weak = await request(app).post(`/r7/agent/commands/${command.id}/result`).set(device('tl-2')).send({evidence: evidence({deviceSecure: false, deviceLockedAfter: false})}).expect(200);
    expect(weak.body.outcome).toBe('not_verified');
    expect(weak.body.reasons.join(' ')).toMatch(/no secure lock credential/);
    expect((await runOf('T2')).status).toBe('UNVERIFIED');
    await notYetSuccessful('T2', run);
    expect((await pool.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1 ORDER BY id`, [command.id])).rows.map(r => r.event_type)).toContain('COMMAND_RESULT_NOT_VERIFIED');
  });

  test('another device cannot pull, acknowledge or report on the command, and an unsigned request is refused', async () => {
    const run = await approvedLock('T3', 'tl-3');
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES('tl-x','T4','Other')`);
    const [command] = (await pool.query('SELECT * FROM r7.commands WHERE device_id=$1', ['tl-3'])).rows;
    await request(app).post('/r7/agent/commands/pull').expect(401);
    await request(app).post(`/r7/agent/commands/${command.id}/result`).send({evidence: evidence()}).expect(401);
    await request(app).post(`/r7/agent/commands/${command.id}/ack`).set(device('tl-x')).send({receiptHash: crypto.randomBytes(32).toString('hex'), outcome: 'executed'}).expect(404);
    await request(app).post(`/r7/agent/commands/${command.id}/result`).set(device('tl-x')).send({evidence: evidence()}).expect(404);
    expect((await pool.query('SELECT state FROM r7.commands WHERE id=$1', [command.id])).rows[0].state).toBe('pending');
    await notYetSuccessful('T3', run);
  });
});
