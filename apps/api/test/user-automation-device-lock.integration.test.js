'use strict';

/**
 * REQUEST_DEVICE_LOCK against the REAL R7 command pipeline (r7/commands.cjs and its policy) on a throwaway PostgreSQL database.
 * The R7 schema is schema-qualified, so these tests create their own database and drop it afterwards; nothing touches real data.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const r7 = require('../src/r7/commands.cjs');
const {createEngine} = require('../src/automation/user-automation-engine');
const {handlers: baseHandlers} = require('../src/automation/user-automation-handlers');
const {createDeviceLockHandler, createR7LockPort} = require('../src/automation/user-automation-device-lock');
const {createUserWorkflowsRouter} = require('../src/routes/user-workflows');
const {createUserAuthorizationsRouter} = require('../src/routes/user-authorizations');
const {createUserHistoryRouter} = require('../src/routes/user-history');
const {createUserDashboardRouter} = require('../src/routes/user-dashboard');
const {createUserAutomationEngineRouter} = require('../src/routes/user-automation-engine');

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;

suite('device lock through R7', () => {
  let admin; let pool; let dbName; let app; let engine; let lockHandler;
  const uuid = () => crypto.randomUUID();
  const stolen = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_LOCK'}]};

  const headers = (user, {stepUp = true, session = `s-${user}`, current} = {}) => ({'x-user': user, 'x-session': session, ...(stepUp ? {'x-stepup': '1'} : {}), ...(current ? {'x-current-device-id': current} : {})});
  const sessionFor = async (user, {mfaAgoSeconds = 5, passwordOnly = false} = {}) => {
    const id = `s-${user}`;
    await pool.query('DELETE FROM auth_sessions WHERE id=$1', [id]);
    await pool.query(`INSERT INTO auth_sessions(id,"userId",last_step_up_at,mfa_verified_at) VALUES($1,$2,NOW()-($3 * INTERVAL '1 second'),$4)`,
      [id, user, mfaAgoSeconds, passwordOnly ? null : new Date(Date.now() - mfaAgoSeconds * 1000)]);
    return id;
  };
  const addDevice = async (id, owner, {state = 'verified', ageHours = 0, risk = 10} = {}) => {
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,$3)`, [id, owner, `Phone ${id}`]);
    await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES($1,$2,$3,'key-1',NOW()-($4 * INTERVAL '1 hour'),NOW()-($4 * INTERVAL '1 hour'),$5)`, [id, owner, state, ageHours, risk]);
  };
  const activeWorkflow = async (user, name = 'Stolen phone') => {
    const id = (await request(app).post('/automation-workflows').set(headers(user)).send({name, description: '', definition: stolen}).expect(201)).body.workflow.id;
    await pool.query(`UPDATE user_automation_workflows SET status='ACTIVE',activated_at=NOW()-INTERVAL '1 day',tested_version=version,acknowledged_permissions='[]'::jsonb WHERE id=$1`, [id]);
    return id;
  };
  const drainEvents = async () => { while (await engine.evaluateNextEvent()) { /* clear */ } };
  /** An event arrives; the engine matches it and holds the lock execution for approval. */
  const trigger = async (user, deviceId) => {
    await drainEvents();
    await engine.publishEvent(pool, {userId: user, type: 'DEVICE_REPORTED_STOLEN', payload: {deviceId}, source: 'service', idempotencyKey: `stolen-${uuid()}`});
    await engine.evaluateNextEvent();
    return (await pool.query(`SELECT * FROM user_automation_runs WHERE user_id=$1 AND device_id=$2 ORDER BY created_at DESC LIMIT 1`, [user, deviceId])).rows[0];
  };
  const approve = (run, user, options = {}) => request(app).post(`/automation-authorizations/${run.approval_id}/decision`).set(headers(user, options)).send({decision: 'approve'});
  // Other runs left over from earlier steps must not be picked first: push them out of the way so the next claim is this one.
  const only = id => pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW()+INTERVAL '1 day' WHERE status='PENDING' AND id <> $1`, [id]);
  const runRow = async id => (await pool.query('SELECT * FROM user_automation_runs WHERE id=$1', [id])).rows[0];
  const linkOf = async id => (await pool.query('SELECT * FROM user_automation_device_commands WHERE run_id=$1', [id])).rows[0];
  const commandsOf = async deviceId => (await pool.query('SELECT * FROM r7.commands WHERE device_id=$1 ORDER BY created_at', [deviceId])).rows;
  /** The signed device agent: R6 verification happens before these calls in production; here we call the same R7 functions. */
  const agentPull = deviceId => r7.pull({pool, deviceId});
  const agentAck = (deviceId, commandId, outcome = 'executed', resultCode = null) => r7.acknowledge({pool, deviceId, commandId, receiptHash: crypto.randomBytes(32).toString('hex'), outcome, resultCode, verifiedKeyId: 'key-1'});
  /** A run that skipped approval: only to prove the worker refuses to act without a valid grant. */
  const rawRun = async (user, deviceId, {grant = null} = {}) => {
    const wf = await activeWorkflow(user, `Raw ${uuid().slice(0, 4)}`);
    const id = uuid();
    await pool.query(`INSERT INTO user_automation_runs(id,user_id,status,origin,workflow_id,workflow_snapshot,device_id,idempotency_root,next_attempt_at,max_attempts,sensitive) VALUES($1,$2,'PENDING','TRIGGER',$3,$4::jsonb,$5,$6,NOW(),1,TRUE)`,
      [id, user, wf, JSON.stringify({name: 'Raw', definition: stolen}), deviceId, `raw:${id}`]);
    await pool.query(`INSERT INTO user_automation_run_steps(id,run_id,position,action_type,idempotency_key) VALUES($1,$2,0,'REQUEST_DEVICE_LOCK',$3)`, [uuid(), id, `raw:${id}:0`]);
    if (grant) await pool.query(`INSERT INTO user_automation_grants(id,owner_id,run_id,device_id,action,verification_method,verified_at,approval_id,expires_at) VALUES($1,$2,$3,$4,'LOCK_DEVICE','mfa',$5,$6,$7)`,
      [uuid(), user, id, deviceId, grant.verifiedAt || new Date(), uuid(), grant.expiresAt || new Date(Date.now() + 240_000)]);
    return id;
  };

  beforeAll(async () => {
    admin = new Pool({connectionString: baseUrl, max: 1});
    dbName = `automation_lock_${crypto.randomBytes(5).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(baseUrl); url.pathname = `/${dbName}`;
    pool = new Pool({connectionString: url.toString(), max: 10});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, plan_id TEXT DEFAULT 'pro', subscription_status TEXT DEFAULT 'active')`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT, "remoteLockEnabled" BOOLEAN DEFAULT TRUE)`);
    await pool.query(`CREATE TABLE auth_sessions(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, revoked_at TIMESTAMP, last_step_up_at TIMESTAMPTZ, mfa_verified_at TIMESTAMPTZ)`);
    await pool.query(`CREATE TABLE device_ownership_disputes("existingDeviceId" TEXT, status TEXT)`);
    await pool.query(fs.readFileSync(path.join(__dirname, '../db/migrations/20261124_r7_zero_trust.sql'), 'utf8'));
    await pool.query(`INSERT INTO users(id) SELECT 'L' || n FROM generate_series(1,12) n`);
    lockHandler = createDeviceLockHandler({port: createR7LockPort({pool})});
    engine = createEngine({database: pool, workerId: 'lock-main', handlers: {...baseHandlers, REQUEST_DEVICE_LOCK: lockHandler}});
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; req.auth = {userId: req.headers['x-user'], sessionId: req.headers['x-session']}; next(); };
    const stepUp = (req, res, next) => (req.headers['x-stepup'] === '1' ? next() : res.status(403).json({code: 'STEP_UP_REQUIRED'}));
    app = express();
    app.use(express.json());
    app.use(createUserWorkflowsRouter(pool, authenticate));
    app.use(createUserAuthorizationsRouter(pool, authenticate, stepUp));
    app.use(createUserHistoryRouter(pool, authenticate));
    app.use(createUserDashboardRouter(pool, authenticate));
    app.use(createUserAutomationEngineRouter(pool, authenticate, stepUp, engine, () => 'token'));
    await engine.ready();
  });
  afterAll(async () => {
    await pool.end();
    await admin.query(`DROP DATABASE ${dbName}`);
    await admin.end();
  });

  test('the owner approves with MFA, R7 queues the lock, and the execution waits for the device', async () => {
    await addDevice('d-own', 'L1');
    await activeWorkflow('L1');
    await sessionFor('L1');
    const run = await trigger('L1', 'd-own');
    // A lock always asks first, even when the owner's default is "run automatically".
    expect(run).toMatchObject({status: 'AWAITING_APPROVAL', sensitive: true});
    expect(await engine.runNext()).toBeNull();
    expect(await commandsOf('d-own')).toHaveLength(0);

    await approve(run, 'L1', {stepUp: false}).expect(403);
    await request(app).post(`/automation-authorizations/${run.approval_id}/decision`).set(headers('L2')).send({decision: 'approve'}).expect(404);
    await approve(run, 'L1').expect(200);
    const grant = (await pool.query('SELECT * FROM user_automation_grants WHERE run_id=$1', [run.id])).rows[0];
    expect(grant).toMatchObject({owner_id: 'L1', device_id: 'd-own', action: 'LOCK_DEVICE', verification_method: 'mfa', consumed_at: null});
    expect(new Date(grant.expires_at).getTime() - new Date(grant.verified_at).getTime()).toBe(300_000);

    expect((await engine.runNext()).status).toBe('AWAITING_DEVICE');
    const [command] = await commandsOf('d-own');
    expect(command).toMatchObject({owner_id: 'L1', action: 'LOCK_DEVICE', state: 'pending'});
    const link = await linkOf(run.id);
    expect(link).toMatchObject({state: 'QUEUED', command_id: command.id, device_id: 'd-own'});
    expect((await pool.query('SELECT consumed_at FROM user_automation_grants WHERE id=$1', [grant.id])).rows[0].consumed_at).toBeTruthy();
    expect((await pool.query('SELECT status FROM user_automation_run_steps WHERE run_id=$1', [run.id])).rows[0].status).toBe('WAITING');

    // Accepted by R7 is not locked: nothing is reported as done.
    expect((await runRow(run.id)).status).toBe('AWAITING_DEVICE');
    const stats = (await request(app).get('/automation-dashboard').set(headers('L1')).expect(200)).body.stats;
    expect(stats.confirmedActions30d).toBe(0);
    const detail = (await request(app).get(`/automation-history/executions/${run.id}`).set(headers('L1')).expect(200)).body;
    expect(detail.execution).toMatchObject({status: 'Pending', completed: false});
    expect(detail.execution.stageNote).toMatch(/Waiting for the device/);
    expect(detail.timeline.map(stage => `${stage.key}:${stage.state}`)).toEqual(['trigger:done', 'ownership:done', 'requested:done', 'approval:done', 'authorized:done', 'command_queued:done', 'delivered:pending', 'device_ack:pending', 'verified:pending', 'completed:pending', 'audit:done']);
  });

  test('delivered, then acknowledged is NOT verified; only a trusted result completes the execution', async () => {
    await addDevice('d-life', 'L3');
    await activeWorkflow('L3');
    await sessionFor('L3');
    const run = await trigger('L3', 'd-life');
    await approve(run, 'L3').expect(200);
    await engine.runNext();
    const [command] = await commandsOf('d-life');

    expect((await agentPull('d-life')).map(item => item.id)).toEqual([command.id]);
    expect(await engine.pollDevices()).toBe(1);
    expect((await linkOf(run.id)).state).toBe('DELIVERED');
    expect((await runRow(run.id)).delivered_at).toBeTruthy();
    expect((await runRow(run.id)).status).toBe('AWAITING_DEVICE');
    expect(await engine.pollDevices()).toBe(0);

    await agentAck('d-life', command.id);
    expect(await engine.pollDevices()).toBe(1);
    expect((await linkOf(run.id)).state).toBe('ACKNOWLEDGED');
    expect((await runRow(run.id)).status).toBe('PENDING');
    expect((await engine.runNext()).status).toBe('UNVERIFIED');
    let current = await runRow(run.id);
    expect(current).toMatchObject({status: 'UNVERIFIED', handler: null, confirmed_at: null, completed_at: null});
    expect((await pool.query('SELECT status FROM user_automation_run_steps WHERE run_id=$1', [run.id])).rows[0].status).toBe('ACKNOWLEDGED');

    // The dashboard and History do not count it as a success.
    expect((await request(app).get('/automation-dashboard').set(headers('L3')).expect(200)).body.stats).toMatchObject({confirmedActions30d: 0, failed30d: 0});
    expect((await request(app).get('/automation-history?status=successful').set(headers('L3')).expect(200)).body.total).toBe(0);
    const unverified = (await request(app).get(`/automation-history/executions/${run.id}`).set(headers('L3')).expect(200)).body;
    expect(unverified.execution.stageNote).toMatch(/not been verified/);
    expect(unverified.timeline.filter(stage => ['delivered', 'device_ack', 'verified', 'completed'].includes(stage.key)).map(stage => `${stage.key}:${stage.state}`)).toEqual(['delivered:done', 'device_ack:done', 'verified:pending', 'completed:pending']);
    expect(unverified.timeline.find(stage => stage.key === 'verified').detail).toMatch(/nothing has confirmed that the operating system locked/i);

    // Verification can only follow acknowledgement, and only a trusted result completes the run.
    await expect(engine.recordVerifiedResult({commandId: '00000000-0000-4000-8000-000000000000'})).rejects.toThrow(/No automation is waiting/);
    expect(await engine.recordVerifiedResult({commandId: command.id, evidence: 'sha256:abc'})).toMatchObject({status: 'VERIFIED'});
    current = await runRow(run.id);
    expect(current).toMatchObject({status: 'EXECUTED', handler: 'REQUEST_DEVICE_LOCK'});
    expect(current.confirmed_at).toBeTruthy();
    expect((await engine.recordVerifiedResult({commandId: command.id})).duplicate).toBe(true);
    expect((await request(app).get('/automation-dashboard').set(headers('L3')).expect(200)).body.stats).toMatchObject({confirmedActions30d: 1, successRate: 100});
    expect((await request(app).get('/automation-history?status=successful').set(headers('L3')).expect(200)).body.total).toBe(1);
    const trail = (await pool.query('SELECT to_status FROM user_automation_run_events WHERE run_id=$1 ORDER BY created_at, id', [run.id])).rows.map(row => row.to_status);
    expect(trail).toEqual(['AWAITING_APPROVAL', 'PENDING', 'RUNNING', 'AWAITING_DEVICE', 'AWAITING_DEVICE', 'PENDING', 'RUNNING', 'UNVERIFIED', 'EXECUTED']);
  });

  test('verification cannot be recorded for a command the device never acknowledged', async () => {
    await addDevice('d-early', 'L4');
    await activeWorkflow('L4');
    await sessionFor('L4');
    const run = await trigger('L4', 'd-early');
    await approve(run, 'L4').expect(200);
    await engine.runNext();
    const [command] = await commandsOf('d-early');
    await expect(engine.recordVerifiedResult({commandId: command.id})).rejects.toMatchObject({code: 'NOT_ACKNOWLEDGED'});
    await agentPull('d-early');
    await engine.pollDevices();
    await expect(engine.recordVerifiedResult({commandId: command.id})).rejects.toMatchObject({code: 'NOT_ACKNOWLEDGED'});
    expect((await runRow(run.id)).status).toBe('AWAITING_DEVICE');
  });

  test('device failures are recorded as failures and never as success', async () => {
    await addDevice('d-fail', 'L5');
    await activeWorkflow('L5');
    await sessionFor('L5');
    const run = await trigger('L5', 'd-fail');
    await approve(run, 'L5').expect(200);
    await engine.runNext();
    const [command] = await commandsOf('d-fail');
    await agentPull('d-fail');
    await agentAck('d-fail', command.id, 'failed', 'LOCK_UNSUPPORTED');
    await engine.pollDevices();
    expect(await runRow(run.id)).toMatchObject({status: 'FAILED', error_code: 'LOCK_UNSUPPORTED'});
    expect(await linkOf(run.id)).toMatchObject({state: 'FAILED', result_code: 'LOCK_UNSUPPORTED'});
    const detail = (await request(app).get(`/automation-history/executions/${run.id}`).set(headers('L5')).expect(200)).body;
    expect(detail.execution.status).toBe('Failed');
    expect(detail.timeline.filter(stage => ['delivered', 'device_ack', 'verified'].includes(stage.key)).map(stage => `${stage.key}:${stage.state}`)).toEqual(['delivered:done', 'device_ack:failed', 'verified:not_recorded']);
    expect((await request(app).get('/automation-dashboard').set(headers('L5')).expect(200)).body.stats).toMatchObject({confirmedActions30d: 0, failed30d: 1});
    await expect(engine.recordVerifiedResult({commandId: command.id})).rejects.toMatchObject({code: 'NOT_ACKNOWLEDGED'});

    // A command the device never received expires and is recorded as undelivered.
    await addDevice('d-gone', 'L6');
    await activeWorkflow('L6');
    await sessionFor('L6');
    const gone = await trigger('L6', 'd-gone');
    await approve(gone, 'L6').expect(200);
    await engine.runNext();
    await pool.query(`UPDATE r7.commands SET expires_at=NOW()-INTERVAL '1 minute' WHERE device_id='d-gone'`);
    await engine.pollDevices();
    expect(await runRow(gone.id)).toMatchObject({status: 'FAILED', error_code: 'DEVICE_COMMAND_EXPIRED'});
    const missed = (await request(app).get(`/automation-history/executions/${gone.id}`).set(headers('L6')).expect(200)).body;
    expect(missed.timeline.find(stage => stage.key === 'delivered')).toMatchObject({state: 'failed'});

    // Retrying a lock is a new request: new approval, new grant, new command.
    await request(app).post(`/automation-executions/${gone.id}/retry`).set(headers('L6', {stepUp: false})).send({}).expect(403);
    const retried = (await request(app).post(`/automation-executions/${gone.id}/retry`).set(headers('L6')).send({}).expect(202)).body;
    let fresh = await runRow(retried.runId);
    expect(fresh).toMatchObject({status: 'AWAITING_APPROVAL', origin: 'RETRY', retry_of: gone.id});
    await approve(fresh, 'L6').expect(200);
    await engine.runNext();
    expect(await commandsOf('d-gone')).toHaveLength(2);
    fresh = await runRow(retried.runId);
    expect(fresh.status).toBe('AWAITING_DEVICE');
  });

  test('R7 keeps enforcing its own policy: another owner, unverified or stale attestation, ownership dispute', async () => {
    const denied = async (runId, code) => {
      await only(runId);
      expect((await engine.runNext()).status).toBe('FAILED');
      const run = await runRow(runId);
      expect(run).toMatchObject({status: 'FAILED', error_code: code, sensitive: true});
      expect(await linkOf(runId)).toMatchObject({state: 'FAILED', result_code: code, command_id: null});
      expect((await pool.query('SELECT consumed_at FROM user_automation_grants WHERE run_id=$1', [runId])).rows[0].consumed_at).toBeTruthy();
    };
    await addDevice('d-b', 'L8');
    await activeWorkflow('L7'); // L7 has a grant but the device belongs to L8
    let id = await rawRun('L7', 'd-b', {grant: {}});
    await denied(id, 'OWNER_REQUIRED');
    expect(await commandsOf('d-b')).toHaveLength(0);

    await addDevice('d-unv', 'L9', {state: 'unverified'});
    id = await rawRun('L9', 'd-unv', {grant: {}});
    await denied(id, 'ATTESTATION_REQUIRED');

    await addDevice('d-old', 'L9', {ageHours: 30});
    id = await rawRun('L9', 'd-old', {grant: {}});
    await denied(id, 'ATTESTATION_STALE');

    await addDevice('d-dis', 'L9');
    await pool.query(`INSERT INTO device_ownership_disputes("existingDeviceId", status) VALUES('d-dis','OPEN')`);
    id = await rawRun('L9', 'd-dis', {grant: {}});
    await denied(id, 'OWNERSHIP_DISPUTED');

    await addDevice('d-risky', 'L9', {risk: 95});
    id = await rawRun('L9', 'd-risky', {grant: {}});
    await denied(id, 'HIGH_RISK_REVIEW');
    for (const device of ['d-unv', 'd-old', 'd-dis', 'd-risky']) expect(await commandsOf(device)).toHaveLength(0);

    // The worker presents the MFA time recorded in the grant, never a newer one: a late worker is refused by R7's own freshness rule.
    await addDevice('d-late', 'L9');
    id = await rawRun('L9', 'd-late', {grant: {verifiedAt: new Date(Date.now() - 6 * 60_000), expiresAt: new Date(Date.now() + 60_000)}});
    await denied(id, 'MFA_STEP_UP_REQUIRED');
    expect(await commandsOf('d-late')).toHaveLength(0);
  });

  test('approval is mandatory, MFA-backed, fresh, not for the device in use, and single-use', async () => {
    await addDevice('d-appr', 'L10');
    await activeWorkflow('L10');
    const run = await trigger('L10', 'd-appr');

    await sessionFor('L10', {passwordOnly: true});
    expect((await approve(run, 'L10').expect(409)).body.code).toBe('MFA_REQUIRED');
    await sessionFor('L10', {mfaAgoSeconds: 400});
    expect((await approve(run, 'L10').expect(409)).body.code).toBe('MFA_STALE');
    await sessionFor('L10');
    expect((await approve(run, 'L10', {current: 'd-appr'}).expect(409)).body.code).toBe('SAME_DEVICE_RESTRICTED');
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM user_automation_grants WHERE run_id=$1', [run.id])).rows[0].n).toBe(0);
    expect((await runRow(run.id)).status).toBe('AWAITING_APPROVAL');
    await approve(run, 'L10', {current: 'another-device'}).expect(200);
    await approve(run, 'L10').expect(409);
    await expect(pool.query(`INSERT INTO user_automation_grants(id,owner_id,run_id,device_id,action,verification_method,verified_at,approval_id,expires_at) VALUES($1,'L10',$2,'d-appr','LOCK_DEVICE','mfa',NOW(),$3,NOW())`, [uuid(), run.id, uuid()])).rejects.toThrow(/user_automation_grants_one_per_run/);
    await expect(pool.query(`INSERT INTO user_automation_grants(id,owner_id,run_id,device_id,action,verification_method,verified_at,approval_id,expires_at) VALUES($1,'L10',$2,'d-appr','LOCK_DEVICE','password',NOW(),$3,NOW())`, [uuid(), uuid(), uuid()])).rejects.toThrow();
    await expect(pool.query(`UPDATE user_automation_grants SET expires_at=NOW()+INTERVAL '1 day' WHERE run_id=$1`, [run.id])).rejects.toThrow(/never rewritten/);
    await expect(pool.query(`DELETE FROM user_automation_grants WHERE run_id=$1`, [run.id])).rejects.toThrow(/cannot be deleted/);

    // Missing or expired grant: the worker refuses and issues nothing.
    await addDevice('d-nog', 'L11');
    let id = await rawRun('L11', 'd-nog');
    await only(id);
    expect((await engine.runNext()).status).toBe('FAILED');
    expect(await runRow(id)).toMatchObject({status: 'FAILED', error_code: 'APPROVAL_GRANT_INVALID'});
    expect(await linkOf(id)).toBeUndefined();
    id = await rawRun('L11', 'd-nog', {grant: {expiresAt: new Date(Date.now() - 1000)}});
    await only(id);
    await engine.runNext();
    expect(await runRow(id)).toMatchObject({status: 'FAILED', error_code: 'APPROVAL_GRANT_INVALID'});
    expect(await commandsOf('d-nog')).toHaveLength(0);
    // A grant belongs to one run: another run cannot use it.
    // A grant belongs to one run: a grant for some other run cannot be used by this one.
    id = await rawRun('L11', 'd-nog');
    await pool.query(`INSERT INTO user_automation_grants(id,owner_id,run_id,device_id,action,verification_method,verified_at,approval_id,expires_at) VALUES($1,'L11',$2,'d-nog','LOCK_DEVICE','mfa',NOW(),$3,NOW()+INTERVAL '4 minutes')`, [uuid(), run.id, uuid()]).catch(() => {});
    await only(id);
    await engine.runNext();
    expect(await runRow(id)).toMatchObject({status: 'FAILED', error_code: 'APPROVAL_GRANT_INVALID'});
    expect(await commandsOf('d-nog')).toHaveLength(0);
  });

  test('replays and concurrent workers never issue a second command', async () => {
    await addDevice('d-conc', 'L12');
    await activeWorkflow('L12');
    await sessionFor('L12');
    const run = await trigger('L12', 'd-conc');
    await approve(run, 'L12').expect(200);
    await pool.query(`UPDATE user_automation_runs SET status='PENDING',next_attempt_at=NOW() WHERE id=$1`, [run.id]);
    const live = await runRow(run.id);
    const step = (await pool.query('SELECT * FROM user_automation_run_steps WHERE run_id=$1', [run.id])).rows[0];
    const results = await Promise.all(Array.from({length: 8}, () => lockHandler({db: pool, run: live, step})));
    expect(new Set(results.map(item => item.commandId)).size).toBe(1);
    expect(await commandsOf('d-conc')).toHaveLength(1);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM user_automation_device_commands WHERE run_id=$1', [run.id])).rows[0].n).toBe(1);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM user_automation_grants WHERE run_id=$1 AND consumed_at IS NOT NULL', [run.id])).rows[0].n).toBe(1);

    // Re-running the step (a replay after a crash or a manual reset) finds the command instead of requesting another.
    const again = await lockHandler({db: pool, run: live, step});
    expect(again).toMatchObject({pending: true, commandId: results[0].commandId});
    expect(await commandsOf('d-conc')).toHaveLength(1);

    // Two workers, one execution: exactly one of them runs it.
    const other = createEngine({database: pool, workerId: 'lock-other', handlers: {...baseHandlers, REQUEST_DEVICE_LOCK: lockHandler}});
    await only(run.id);
    const outcomes = await Promise.all([engine.runNext(), other.runNext()]);
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    expect(await commandsOf('d-conc')).toHaveLength(1);
  });

  test('a worker that dies after R7 queued the command does not report a failure: the command is found again and tracked', async () => {
    await addDevice('d-crash', 'L1');
    await activeWorkflow('L1', 'Crash flow');
    await sessionFor('L1');
    const run = await trigger('L1', 'd-crash');
    await approve(run, 'L1').expect(200);
    const claim = await engine.claimRun();
    // The worker reserves, consumes the grant and asks R7, then dies before recording the command.
    const live = await runRow(run.id);
    const step = (await pool.query('SELECT * FROM user_automation_run_steps WHERE run_id=$1', [run.id])).rows[0];
    await lockHandler({db: pool, run: live, step});
    await pool.query(`UPDATE user_automation_device_commands SET command_id=NULL,state='RESERVED',queued_at=NULL WHERE run_id=$1`, [run.id]);
    await pool.query(`UPDATE user_automation_runs SET lease_until=NOW()-INTERVAL '1 second' WHERE id=$1`, [run.id]);
    expect(claim.runId).toBe(run.id);

    expect(await engine.runNext()).toEqual({runId: run.id, status: 'AWAITING_DEVICE', recovered: true});
    const [command] = await commandsOf('d-crash');
    expect(await linkOf(run.id)).toMatchObject({command_id: command.id, state: 'QUEUED'});
    expect(await commandsOf('d-crash')).toHaveLength(1);
    expect((await runRow(run.id)).status).toBe('AWAITING_DEVICE');
  });

  test('a workflow can only lock a device its trigger is tied to', async () => {
    const response = await request(app).post('/automation-workflows').set(headers('L1')).send({name: 'Bad', description: '', definition: {trigger: {type: 'PASSWORD_CHANGED'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_LOCK'}]}}).expect(400);
    expect(response.body.errors.join(' ')).toMatch(/tied to a device/);
    const catalog = (await request(app).get('/automation-workflows/catalog').set(headers('L1')).expect(200)).body;
    expect(catalog.actions.find(action => action.id === 'REQUEST_DEVICE_LOCK')).toMatchObject({executable: true, sensitive: true});
  });
});
