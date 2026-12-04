'use strict';

/**
 * Signed lock evidence on the real R7 pipeline (throwaway PostgreSQL database; nothing real is touched).
 * The R6 request signature is verified before recordCommandResult is called in production, so these tests call it the way the route does.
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
  });
});

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;

// CREATE DATABASE and DROP DATABASE each force a PostgreSQL checkpoint. Measured on this machine: 2-14 s each when idle and up to ~60 s under load, so a hook that drops several
// databases cannot fit the 30 s default. The limit is explicit here because the cost is in the database server, not in the code under test.
suite('signed lock evidence completes an automation only when verified', () => {
  let admin; let pool; let dbName; let app; let engine;
  const uuid = () => crypto.randomUUID();
  const stolen = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_LOCK'}]};
  const headers = user => ({'x-user': user, 'x-session': `s-${user}`, 'x-stepup': '1'});

  /** Owner approves the lock, the worker queues it, the device pulls it and acknowledges it: now the device owes evidence. */
  async function acknowledgedLock(user, deviceId) {
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,'Phone')`, [deviceId, user]);
    await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES($1,$2,'verified','key-1',NOW(),NOW(),10)`, [deviceId, user]);
    await pool.query(`INSERT INTO auth_sessions(id,"userId",last_step_up_at,mfa_verified_at) VALUES($1,$2,NOW(),NOW())`, [`s-${user}`, user]);
    const wf = (await request(app).post('/automation-workflows').set(headers(user)).send({name: 'Stolen', description: '', definition: stolen}).expect(201)).body.workflow.id;
    await pool.query(`UPDATE user_automation_workflows SET status='ACTIVE',activated_at=NOW()-INTERVAL '1 day',tested_version=version,acknowledged_permissions='[]'::jsonb WHERE id=$1`, [wf]);
    while (await engine.evaluateNextEvent()) { /* clear */ }
    await engine.publishEvent(pool, {userId: user, type: 'DEVICE_REPORTED_STOLEN', payload: {deviceId}, source: 'service', idempotencyKey: `stolen-${uuid()}`});
    await engine.evaluateNextEvent();
    const run = (await pool.query('SELECT * FROM user_automation_runs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [user])).rows[0];
    await request(app).post(`/automation-authorizations/${run.approval_id}/decision`).set(headers(user)).send({decision: 'approve'}).expect(200);
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW() WHERE id=$1`, [run.id]);
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW()+INTERVAL '1 day' WHERE status='PENDING' AND id <> $1`, [run.id]);
    await engine.runNext();
    const [command] = (await pool.query('SELECT * FROM r7.commands WHERE device_id=$1', [deviceId])).rows;
    await r7.pull({pool, deviceId});
    await r7.acknowledge({pool, deviceId, commandId: command.id, receiptHash: crypto.randomBytes(32).toString('hex'), outcome: 'executed', verifiedKeyId: 'key-1'});
    await engine.pollDevices();
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW() WHERE id=$1`, [run.id]);
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW()+INTERVAL '1 day' WHERE status='PENDING' AND id <> $1`, [run.id]);
    expect((await engine.runNext()).status).toBe('UNVERIFIED');
    return {run, command};
  }
  const report = async (deviceId, commandId, evidence, tell = true) => {
    const out = await recordCommandResult({pool, deviceId, commandId, evidence, verifiedKeyId: 'key-1'});
    if (tell && !out.duplicate) await engine.recordDeviceEvidence({commandId, verified: out.outcome === 'verified', reasons: out.reasons});
    return out;
  };
  const runStatus = async id => (await pool.query('SELECT status FROM user_automation_runs WHERE id=$1', [id])).rows[0].status;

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
    await pool.query(`INSERT INTO users(id) SELECT 'E' || n FROM generate_series(1,6) n`);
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

  test('verified evidence completes the execution; the dashboard and History count it only then', async () => {
    const {run, command} = await acknowledgedLock('E1', 'dev-ok');
    expect(await runStatus(run.id)).toBe('UNVERIFIED');
    expect((await request(app).get('/automation-dashboard').set(headers('E1')).expect(200)).body.stats.confirmedActions30d).toBe(0);

    const sent = good();
    const out = await report('dev-ok', command.id, sent);
    expect(out).toEqual({outcome: 'verified', reasons: [], duplicate: false});
    expect(await runStatus(run.id)).toBe('EXECUTED');
    expect((await pool.query('SELECT state FROM user_automation_device_commands WHERE run_id=$1', [run.id])).rows[0].state).toBe('VERIFIED');
    expect((await request(app).get('/automation-dashboard').set(headers('E1')).expect(200)).body.stats).toMatchObject({confirmedActions30d: 1, successRate: 100});
    const detail = (await request(app).get(`/automation-history/executions/${run.id}`).set(headers('E1')).expect(200)).body;
    expect(detail.timeline.find(stage => stage.key === 'verified').state).toBe('done');
    expect(detail.execution).toMatchObject({status: 'Successful', completed: true});

    // The same report again changes nothing; a different one is a conflict; the record cannot be edited.
    expect((await report('dev-ok', command.id, sent, false)).duplicate).toBe(true);
    await expect(report('dev-ok', command.id, good({deviceLockedAfter: false}), false)).rejects.toMatchObject({code: 'RESULT_CONFLICT'});
    await expect(pool.query(`UPDATE r7.command_results SET outcome='verified' WHERE command_id=$1`, [command.id])).rejects.toThrow(/append-only/);
    const audit = (await pool.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1 ORDER BY id`, [command.id])).rows.map(row => row.event_type);
    expect(audit).toEqual(expect.arrayContaining(['COMMAND_QUEUED', 'COMMAND_ACKNOWLEDGED', 'COMMAND_RESULT_VERIFIED']));
  });

  test('evidence that cannot confirm the lock leaves the execution unverified and says why', async () => {
    const {run, command} = await acknowledgedLock('E2', 'dev-weak');
    const out = await report('dev-weak', command.id, good({deviceSecure: false, deviceLockedAfter: false}));
    expect(out.outcome).toBe('not_verified');
    expect(out.reasons.join(' ')).toMatch(/no secure lock credential/);
    expect(await runStatus(run.id)).toBe('UNVERIFIED');
    expect((await pool.query('SELECT state,result_code FROM user_automation_device_commands WHERE run_id=$1', [run.id])).rows[0]).toEqual({state: 'ACKNOWLEDGED', result_code: 'LOCK_NOT_CONFIRMED'});
    const detail = (await request(app).get(`/automation-history/executions/${run.id}`).set(headers('E2')).expect(200)).body;
    expect(detail.timeline.find(stage => stage.key === 'verified')).toMatchObject({state: 'pending'});
    expect(detail.timeline.find(stage => stage.key === 'verified').detail).toMatch(/could not confirm/);
    expect((await request(app).get('/automation-dashboard').set(headers('E2')).expect(200)).body.stats.confirmedActions30d).toBe(0);
    const trail = (await pool.query(`SELECT detail FROM user_automation_audit WHERE run_id=$1 AND action='engine.device_not_verified'`, [run.id])).rows;
    expect(trail).toHaveLength(1);
    expect(trail[0].detail.reasons[0]).toMatch(/secure lock credential/);
  });

  test('evidence is accepted only from the device that was sent the command, and only after it acknowledged', async () => {
    const {command} = await acknowledgedLock('E3', 'dev-3');
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES('dev-other','E4','Other')`);
    await expect(recordCommandResult({pool, deviceId: 'dev-other', commandId: command.id, evidence: good(), verifiedKeyId: 'key-x'})).rejects.toMatchObject({code: 'NOT_FOUND'});
    await expect(recordCommandResult({pool, deviceId: 'dev-3', commandId: command.id, evidence: good(), verifiedKeyId: ''})).rejects.toMatchObject({code: 'ATTESTATION_REQUIRED'});
    await expect(recordCommandResult({pool, deviceId: 'dev-3', commandId: command.id, evidence: good({method: 'overlay'}), verifiedKeyId: 'key-1'})).rejects.toMatchObject({code: 'BAD_EVIDENCE'});
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM r7.command_results WHERE command_id=$1', [command.id])).rows[0].n).toBe(0);

    // A command that was queued but never acknowledged cannot be reported on.
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES('dev-q','E5','Queued')`);
    await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES('dev-q','E5','verified','key-1',NOW(),NOW(),10)`);
    const queued = await r7.enqueue({pool, actor: {id: 'E5', currentDeviceId: ''}, deviceId: 'dev-q', action: 'LOCK_DEVICE', requestKey: crypto.randomBytes(16).toString('hex'), stepUp: {verifiedAt: new Date(), method: 'mfa'}, payload: {}});
    await expect(recordCommandResult({pool, deviceId: 'dev-q', commandId: queued.id, evidence: good(), verifiedKeyId: 'key-1'})).rejects.toMatchObject({code: 'COMMAND_NOT_ACKNOWLEDGED'});
    // Only a lock can carry lock evidence.
    const location = await r7.enqueue({pool, actor: {id: 'E5', currentDeviceId: ''}, deviceId: 'dev-q', action: 'REQUEST_LOCATION', requestKey: crypto.randomBytes(16).toString('hex'), stepUp: undefined, payload: {}});
    await expect(recordCommandResult({pool, deviceId: 'dev-q', commandId: location.id, evidence: good(), verifiedKeyId: 'key-1'})).rejects.toMatchObject({code: 'RESULT_NOT_SUPPORTED'});
  });

  test('evidence for a command no automation is waiting on is recorded and changes nothing else', async () => {
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES('dev-solo','E6','Solo')`);
    await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES('dev-solo','E6','verified','key-1',NOW(),NOW(),10)`);
    const own = await r7.enqueue({pool, actor: {id: 'E6', currentDeviceId: ''}, deviceId: 'dev-solo', action: 'LOCK_DEVICE', requestKey: crypto.randomBytes(16).toString('hex'), stepUp: {verifiedAt: new Date(), method: 'mfa'}, payload: {}});
    await r7.pull({pool, deviceId: 'dev-solo'});
    await r7.acknowledge({pool, deviceId: 'dev-solo', commandId: own.id, receiptHash: crypto.randomBytes(32).toString('hex'), outcome: 'executed', verifiedKeyId: 'key-1'});
    const out = await report('dev-solo', own.id, good());
    expect(out.outcome).toBe('verified');
    expect(await engine.recordDeviceEvidence({commandId: own.id, verified: true})).toEqual({tracked: false});
  });
});
