'use strict';

const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const {createEngine} = require('../src/automation/user-automation-engine');
const {handlers: realHandlers} = require('../src/automation/user-automation-handlers');
const {validateEvent} = require('../src/automation/user-automation-events');
const {createUserWorkflowsRouter} = require('../src/routes/user-workflows');
const {createUserAuthorizationsRouter} = require('../src/routes/user-authorizations');
const {createUserHistoryRouter} = require('../src/routes/user-history');
const {createUserDashboardRouter} = require('../src/routes/user-dashboard');
const {createUserAutomationEngineRouter} = require('../src/routes/user-automation-engine');

describe('event schemas', () => {
  test('unknown types, undeclared fields and bad values are refused; engine events cannot be published', () => {
    expect(validateEvent('NOPE', {}).ok).toBe(false);
    expect(validateEvent('BATTERY_LOW', {deviceId: 'd', level: 12}).ok).toBe(true);
    expect(validateEvent('BATTERY_LOW', {deviceId: 'd'}).ok).toBe(false);
    expect(validateEvent('BATTERY_LOW', {deviceId: 'd', level: 120}).ok).toBe(false);
    expect(validateEvent('PASSWORD_CHANGED', {extra: 1}).ok).toBe(false);
    expect(validateEvent('UNUSUAL_LOGIN', {risk: 'EXTREME'}).ok).toBe(false);
    expect(validateEvent('SCHEDULE', {workflowId: 'w', slot: '2026-06-10'}).ok).toBe(false);
    expect(validateEvent('SCHEDULE', {workflowId: 'w', slot: '2026-06-10'}, {allowEngine: true}).ok).toBe(true);
  });
});

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

suite('automation engine on PostgreSQL', () => {
  let adminPool; let pool; let schema; let app; let engine; let engineLog; const calls = [];
  const TOKEN = 'test-service-token';
  const as = (id, stepUp = true) => ({'x-user': id, ...(stepUp ? {'x-stepup': '1'} : {})});
  const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; next(); };
  const stepUp = (req, res, next) => (req.headers['x-stepup'] === '1' ? next() : res.status(403).json({code: 'STEP_UP_REQUIRED'}));
  const uuid = () => crypto.randomUUID();

  const notify = {trigger: {type: 'BACKUP_FAILED'}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}]};
  const sensitive = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_PROTECTION'}]};

  async function workflow(user, definition, name = 'Flow') {
    const id = (await request(app).post('/automation-workflows').set(as(user)).send({name, description: '', definition}).expect(201)).body.workflow.id;
    await pool.query(`UPDATE user_automation_workflows SET status='ACTIVE',activated_at=NOW()-INTERVAL '2 days',tested_version=version,acknowledged_permissions='[]'::jsonb WHERE id=$1`, [id]);
    return id;
  }
  const setSettings = (user, settings) => pool.query(`INSERT INTO user_automation_settings(user_id,settings) VALUES($1,$2::jsonb) ON CONFLICT (user_id) DO UPDATE SET settings=EXCLUDED.settings`, [user, JSON.stringify(settings)]);
  const publish = (user, type, payload = {}, key = uuid(), extra = {}) => request(app).post('/automation-events').set('x-service-token', TOKEN).send({userId: user, type, payload, idempotencyKey: key, ...extra});
  const drainEvents = async (e = engine) => { while (await e.evaluateNextEvent()) { /* clear earlier events */ } };
  const drain = async (e = engine) => { let steps = 0; while (await e.evaluateNextEvent()) steps += 1; while (await e.runNext()) steps += 1; return steps; };
  const runs = async workflowId => (await pool.query('SELECT * FROM user_automation_runs WHERE workflow_id=$1 ORDER BY created_at', [workflowId])).rows;

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl, max: 1});
    schema = `user_eng_test_${crypto.randomBytes(6).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 12});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, plan_id TEXT DEFAULT 'pro', subscription_status TEXT DEFAULT 'active')`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT, "remoteLockEnabled" BOOLEAN DEFAULT TRUE)`);
    await pool.query(`INSERT INTO users(id) SELECT 'e' || n FROM generate_series(1,40) n`);
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES('d1','e1','Pixel'),('d2','e1','Tablet'),('dB','e2','Other')`);
    engineLog = [];
    engine = createEngine({database: pool, workerId: 'main', handlers: {NOTIFY_OWNER: async context => { calls.push(context.run.id); return realHandlers.NOTIFY_OWNER(context); }, SEND_REMINDER: realHandlers.SEND_REMINDER}});
    app = express();
    app.use(express.json());
    app.use(createUserWorkflowsRouter(pool, authenticate));
    app.use(createUserAuthorizationsRouter(pool, authenticate, stepUp));
    app.use(createUserHistoryRouter(pool, authenticate));
    app.use(createUserDashboardRouter(pool, authenticate));
    app.use(createUserAutomationEngineRouter(pool, authenticate, stepUp, engine, () => TOKEN));
    await engine.ready();
  });
  afterAll(async () => {
    await pool.end();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  test('ingestion: service token required, invalid events rejected, duplicates collapse, other users devices refused', async () => {
    await request(app).post('/automation-events').send({userId: 'e1', type: 'PASSWORD_CHANGED', idempotencyKey: 'abcdefgh'}).expect(401);
    await request(app).post('/automation-events').set('x-service-token', 'wrong').send({userId: 'e1', type: 'PASSWORD_CHANGED', idempotencyKey: 'abcdefgh'}).expect(401);
    await request(app).post('/automation-events').set(as('e1')).send({userId: 'e1', type: 'PASSWORD_CHANGED', idempotencyKey: 'abcdefgh'}).expect(401);
    await publish('e1', 'NOPE').expect(400);
    await publish('e1', 'SCHEDULE', {workflowId: 'w', slot: 's'}).expect(400);
    await publish('e1', 'PASSWORD_CHANGED', {extra: true}).expect(400);
    await publish('e1', 'PASSWORD_CHANGED', {}, 'short').expect(400);
    await publish('e1', 'DEVICE_REPORTED_STOLEN', {deviceId: 'dB'}).expect(400);
    await publish('e1', 'PASSWORD_CHANGED', {}, uuid(), {occurredAt: new Date(Date.now() + 3_600_000).toISOString()}).expect(400);
    const key = `dup-${uuid()}`;
    const first = (await publish('e1', 'PASSWORD_CHANGED', {}, key).expect(202)).body;
    const second = (await publish('e1', 'PASSWORD_CHANGED', {}, key).expect(202)).body;
    expect(second).toEqual({eventId: first.eventId, duplicate: true});
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM user_automation_events WHERE idempotency_key=$1`, [key])).rows[0].n).toBe(1);
    // The same key from another account is a different event.
    expect((await publish('e2', 'PASSWORD_CHANGED', {}, key).expect(202)).body.duplicate).toBe(false);
    await expect(pool.query(`UPDATE user_automation_events SET payload='{"x":1}'::jsonb WHERE id=$1`, [first.eventId])).rejects.toThrow(/cannot be rewritten/);
    // With no token configured every request is refused.
    const closed = express(); closed.use(express.json()); closed.use(createUserAutomationEngineRouter(pool, authenticate, stepUp, engine, () => undefined));
    await request(closed).post('/automation-events').set('x-service-token', TOKEN).send({}).expect(503);
  });

  test('a real event runs end to end: matched, queued, executing, completed only after the handler confirms', async () => {
    await drainEvents();
    const id = await workflow('e3', notify, 'Backup alert');
    await publish('e3', 'BACKUP_FAILED', {jobId: 'job-1'}).expect(202);
    const matched = await engine.evaluateNextEvent();
    expect(matched.matched).toHaveLength(1);
    let [run] = await runs(id);
    expect(run).toMatchObject({status: 'PENDING', workflow_version: 1, handler: null, confirmed_at: null});
    const done = await engine.runNext();
    expect(done.status).toBe('EXECUTED');
    [run] = await runs(id);
    expect(run).toMatchObject({status: 'EXECUTED', handler: 'NOTIFY_OWNER', attempts: 1});
    expect(run.confirmed_at).toBeTruthy();
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM user_automation_notifications WHERE user_id='e3'`)).rows[0].n).toBe(1);

    const history = (await request(app).get('/automation-history?status=successful').set(as('e3')).expect(200)).body;
    expect(history.items[0]).toMatchObject({automation: 'Backup alert', status: 'Successful', category: 'Cloud Storage & Backup', workflowId: id});
    const detail = (await request(app).get(`/automation-history/executions/${run.id}`).set(as('e3')).expect(200)).body;
    expect(detail.timeline.map(stage => `${stage.key}:${stage.state}`)).toEqual(['trigger:done', 'ownership:not_recorded', 'requested:done', 'accepted:done', 'delivered:not_recorded', 'acknowledged:done', 'completed:done', 'audit:done']);
    expect(detail.transitions.map(item => `${item.from}>${item.to}`)).toEqual(['null>PENDING', 'PENDING>RUNNING', 'RUNNING>EXECUTED']);
    expect(detail.steps).toEqual([expect.objectContaining({actionType: 'NOTIFY_OWNER', status: 'COMPLETED'})]);
    expect((await request(app).get('/automation-dashboard').set(as('e3')).expect(200)).body.stats).toMatchObject({confirmedActions30d: 1, failed30d: 0, successRate: 100});
    await expect(pool.query(`UPDATE user_automation_run_events SET to_status='X' WHERE run_id=$1`, [run.id])).rejects.toThrow(/append-only/);
  });

  test('user isolation and duplicate events: one account never triggers another; one event gives one execution', async () => {
    const a = await workflow('e4', notify, 'A');
    await publish('e5', 'BACKUP_FAILED', {jobId: 'x'}).expect(202);
    await drain();
    expect(await runs(a)).toHaveLength(0);
    const key = `once-${uuid()}`;
    await publish('e4', 'BACKUP_FAILED', {jobId: 'y'}, key).expect(202);
    await publish('e4', 'BACKUP_FAILED', {jobId: 'y'}, key).expect(202);
    await drain();
    expect(await runs(a)).toHaveLength(1);
    // Even if the same event were evaluated twice, the database allows one execution per workflow per event.
    const event = (await pool.query(`SELECT id FROM user_automation_events WHERE idempotency_key=$1 AND user_id='e4'`, [key])).rows[0];
    await expect(pool.query(`INSERT INTO user_automation_runs(id,user_id,status,origin,workflow_id,event_id) SELECT $1,'e4','PENDING','TRIGGER',$2,$3`, [uuid(), a, event.id])).rejects.toThrow(/idx_user_automation_runs_one_per_event/);
  });

  test('conditions and limits: device scope, thresholds, frequency, ownership and quiet hours decide whether it runs', async () => {
    const scoped = await workflow('e1', {trigger: {type: 'BATTERY_LOW', params: {thresholdPercent: 20}, settings: {devices: ['d1'], frequency: {mode: 'once_per', hours: 6}}}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'NOTIFY_OWNER'}]}, 'Battery');
    const send = (deviceId, level) => publish('e1', 'BATTERY_LOW', {deviceId, level}).expect(202);
    await send('d2', 5); await send('d1', 50); await send('d1', 10); await send('d1', 8);
    await drain();
    expect(await runs(scoped)).toHaveLength(1);
    const reasons = (await pool.query(`SELECT detail->>'reason' AS reason FROM user_automation_audit WHERE automation_id=$1 AND action='engine.not_matched' ORDER BY created_at`, [scoped])).rows.map(row => row.reason);
    expect(reasons).toEqual(['The event is for a device this workflow does not cover.', 'Battery is not below 20%.', 'It already ran within the last 6 hours.']);

    const quiet = await workflow('e6', {trigger: {type: 'BACKUP_FAILED'}, conditions: [{type: 'OUTSIDE_QUIET_HOURS'}], actions: [{type: 'NOTIFY_OWNER'}]}, 'Quiet');
    await setSettings('e6', {execution: {quietHoursEnabled: true, quietFrom: '00:00', quietTo: '23:59'}});
    await publish('e6', 'BACKUP_FAILED', {jobId: 'q'}).expect(202);
    await drain();
    expect(await runs(quiet)).toHaveLength(0);
    await setSettings('e6', {execution: {maxRunsPerDay: 1}});
    await publish('e6', 'BACKUP_FAILED', {jobId: 'q1'}).expect(202); await publish('e6', 'BACKUP_FAILED', {jobId: 'q2'}).expect(202);
    await drain();
    expect(await runs(quiet)).toHaveLength(1);
  });

  test('approval: "ask me first" holds the execution until the owner approves with fresh verification; reject, expiry and cancel never run it', async () => {
    const id = await workflow('e7', notify, 'Ask first');
    await setSettings('e7', {general: {defaultBehavior: 'ask'}});
    const fire = async () => { await publish('e7', 'BACKUP_FAILED', {jobId: uuid().slice(0, 8)}).expect(202); await drain(); return (await runs(id)).slice(-1)[0]; };

    let run = await fire();
    expect(run.status).toBe('AWAITING_APPROVAL');
    expect(await engine.runNext()).toBeNull();
    const approval = (await pool.query(`SELECT * FROM user_authorizations WHERE id=$1`, [run.approval_id])).rows[0];
    expect(approval).toMatchObject({kind: 'PERSONAL', action: 'APPROVE_EXECUTION', status: 'PENDING'});
    const decide = (decision, withStepUp = true) => request(app).post(`/automation-authorizations/${approval.id}/decision`).set(as('e7', withStepUp)).send({decision});
    expect((await decide('approve', false).expect(403)).body.code).toBe('STEP_UP_REQUIRED');
    expect((await runs(id))[0].status).toBe('AWAITING_APPROVAL');
    await request(app).post(`/automation-authorizations/${approval.id}/decision`).set(as('e8')).send({decision: 'approve'}).expect(404);
    await decide('approve').expect(200);
    expect((await runs(id))[0].status).toBe('PENDING');
    expect((await engine.runNext()).status).toBe('EXECUTED');
    const detail = (await request(app).get(`/automation-history/executions/${run.id}`).set(as('e7')).expect(200)).body;
    expect(detail.timeline.find(stage => stage.key === 'approval').state).toBe('done');
    expect(detail.transitions.map(item => item.to)).toEqual(['AWAITING_APPROVAL', 'PENDING', 'RUNNING', 'EXECUTED']);

    run = await fire();
    const second = (await pool.query(`SELECT id FROM user_authorizations WHERE id=$1`, [run.approval_id])).rows[0].id;
    await request(app).post(`/automation-authorizations/${second}/decision`).set(as('e7', false)).send({decision: 'reject'}).expect(200);
    expect((await pool.query('SELECT status FROM user_automation_runs WHERE id=$1', [run.id])).rows[0].status).toBe('REJECTED');

    run = await fire();
    await pool.query(`UPDATE user_authorizations SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1`, [run.approval_id]);
    expect(await engine.sweepApprovals()).toBe(1);
    expect((await pool.query('SELECT status FROM user_automation_runs WHERE id=$1', [run.id])).rows[0].status).toBe('EXPIRED');
    expect(await engine.runNext()).toBeNull();

    run = await fire();
    await request(app).post(`/automation-executions/${run.id}/cancel`).set(as('e7')).send({}).expect(400);
    await request(app).post(`/automation-executions/${run.id}/cancel`).set(as('e8')).send({confirm: true}).expect(404);
    await request(app).post(`/automation-executions/${run.id}/cancel`).set(as('e7')).send({confirm: true}).expect(200);
    expect((await pool.query('SELECT status FROM user_authorizations WHERE id=$1', [run.approval_id])).rows[0].status).toBe('CANCELLED');
    expect((await request(app).get('/automation-history?status=cancelled').set(as('e7')).expect(200)).body.total).toBe(3);
  });

  test('concurrent workers: every execution runs exactly once', async () => {
    const id = await workflow('e9', notify, 'Busy');
    for (let i = 0; i < 12; i += 1) await publish('e9', 'BACKUP_FAILED', {jobId: `job${i}`}).expect(202);
    const make = name => createEngine({database: pool, workerId: name, handlers: {NOTIFY_OWNER: async context => { calls.push(context.run.id); await sleep(15); return realHandlers.NOTIFY_OWNER(context); }}});
    const workers = ['w1', 'w2', 'w3', 'w4'].map(make);
    await Promise.all(workers.map(worker => (async () => { while (await worker.evaluateNextEvent()) { /* drain */ } })()));
    expect(await runs(id)).toHaveLength(12);
    const before = calls.length;
    await Promise.all(workers.map(worker => (async () => { while (await worker.runNext()) { /* drain */ } })()));
    const all = await runs(id);
    expect(all.every(run => run.status === 'EXECUTED' && run.attempts === 1)).toBe(true);
    expect(calls.length - before).toBe(12);
    expect(new Set(calls.slice(before)).size).toBe(12);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM user_automation_notifications WHERE user_id='e9'`)).rows[0].n).toBe(12);
    const doubles = (await pool.query(`SELECT run_id FROM user_automation_run_events WHERE to_status='EXECUTED' AND run_id = ANY($1) GROUP BY run_id HAVING COUNT(*) > 1`, [all.map(run => run.id)])).rowCount;
    expect(doubles).toBe(0);
  });

  test('worker crash: an expired lease is recovered once, and the stale worker cannot complete the run', async () => {
    await drainEvents();
    const id = await workflow('e10', notify, 'Crashy');
    await publish('e10', 'BACKUP_FAILED', {jobId: 'c1'}).expect(202);
    await engine.evaluateNextEvent();
    let release; const gate = new Promise(resolve => { release = resolve; });
    const slow = createEngine({database: pool, workerId: 'slow', handlers: {NOTIFY_OWNER: async context => { await gate; return realHandlers.NOTIFY_OWNER(context); }}});
    const claim = await slow.claimRun();
    const stale = slow.executeClaimed(claim);               // blocked inside the handler: the worker "hangs"
    await sleep(100);
    await pool.query(`UPDATE user_automation_runs SET lease_until=NOW()-INTERVAL '1 second' WHERE id=$1`, [claim.runId]);
    const rescuer = createEngine({database: pool, workerId: 'rescuer'});
    expect((await rescuer.runNext()).status).toBe('EXECUTED');
    release();
    expect(await stale).toEqual({fenced: true});
    const [run] = await runs(id);
    expect(run).toMatchObject({status: 'EXECUTED', attempts: 2});
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM user_automation_notifications WHERE user_id='e10'`)).rows[0].n).toBe(1);
    const trail = (await pool.query('SELECT to_status,detail FROM user_automation_run_events WHERE run_id=$1 ORDER BY created_at', [run.id])).rows;
    expect(trail.map(item => item.to_status)).toEqual(['PENDING', 'RUNNING', 'RUNNING', 'EXECUTED']);
    expect(trail[2].detail.leaseRecovered).toBe(true);

    // With no attempts left, an expired lease ends the execution as failed instead of running it again.
    const strict = await workflow('e11', sensitive, 'Strict');
    await pool.query(`INSERT INTO user_automation_events(id,user_id,event_type,source,idempotency_key,payload) VALUES($1,'e11','DEVICE_REPORTED_STOLEN','service',$2,'{}'::jsonb)`, [uuid(), uuid()]);
    await pool.query(`UPDATE user_automation_events SET status='NO_MATCH' WHERE user_id='e11'`);
    const runId = uuid();
    await pool.query(`INSERT INTO user_automation_runs(id,user_id,status,origin,attempts,workflow_id,max_attempts,lease_owner,lease_until,sensitive,workflow_snapshot) VALUES($1,'e11','RUNNING','TRIGGER',1,$2,1,'dead',NOW()-INTERVAL '1 minute',TRUE,'{}'::jsonb)`, [runId, strict]);
    expect((await engine.runNext())).toEqual({runId, status: 'FAILED', recovered: true});
    expect((await pool.query('SELECT status,error_code FROM user_automation_runs WHERE id=$1', [runId])).rows[0]).toEqual({status: 'FAILED', error_code: 'LEASE_EXPIRED'});
  });

  test('failures: retryable errors are retried with a delay, exhausted ones fail with the reason, sensitive actions are never retried automatically', async () => {
    let attempts = 0;
    const flaky = createEngine({database: pool, workerId: 'flaky', handlers: {NOTIFY_OWNER: async context => {
      attempts += 1;
      if (attempts < 2) throw Object.assign(new Error('Temporary outage'), {code: 'OUTAGE', retryable: true});
      return realHandlers.NOTIFY_OWNER(context);
    }}});
    await drainEvents();
    const id = await workflow('e12', notify, 'Flaky');
    await publish('e12', 'BACKUP_FAILED', {jobId: 'f1'}).expect(202);
    await flaky.evaluateNextEvent();
    expect((await flaky.runNext()).status).toBe('RETRY_SCHEDULED');
    let [run] = await runs(id);
    expect(run).toMatchObject({status: 'PENDING', error_code: 'OUTAGE', attempts: 1});
    expect(new Date(run.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 200_000);
    expect(await flaky.runNext()).toBeNull();
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW() WHERE id=$1`, [run.id]);
    expect((await flaky.runNext()).status).toBe('EXECUTED');
    [run] = await runs(id);
    expect(run).toMatchObject({status: 'EXECUTED', attempts: 2, error_code: null});

    const broken = createEngine({database: pool, workerId: 'broken', handlers: {NOTIFY_OWNER: async () => { throw Object.assign(new Error('Provider rejected'), {code: 'REJECTED_BY_PROVIDER', retryable: true}); }}});
    await drainEvents();
    const bad = await workflow('e13', notify, 'Broken');
    await setSettings('e13', {execution: {maxAttempts: 1, retryDelayMinutes: 1}});
    await publish('e13', 'BACKUP_FAILED', {jobId: 'b1'}).expect(202);
    await broken.evaluateNextEvent();
    expect((await broken.runNext()).status).toBe('RETRY_SCHEDULED');
    await pool.query(`UPDATE user_automation_runs SET next_attempt_at=NOW() WHERE workflow_id=$1`, [bad]);
    expect((await broken.runNext()).status).toBe('FAILED');
    [run] = await runs(bad);
    expect(run).toMatchObject({status: 'FAILED', attempts: 2, error_code: 'REJECTED_BY_PROVIDER', error_message: 'Provider rejected'});
    expect(await broken.runNext()).toBeNull();

    // Sensitive action, no registered handler: one attempt, terminal, no retry.
    const guarded = await workflow('e1', sensitive, 'Lock phone');
    await publish('e1', 'DEVICE_REPORTED_STOLEN', {deviceId: 'd1'}).expect(202);
    await drain();
    [run] = (await runs(guarded));
    expect(run).toMatchObject({status: 'FAILED', attempts: 1, error_code: 'ACTION_HANDLER_NOT_CONFIGURED', sensitive: true});
    const trail = (await pool.query(`SELECT detail FROM user_automation_run_events WHERE run_id=$1 AND to_status='FAILED'`, [run.id])).rows[0].detail;
    expect(trail.retryEligible).toBe(false);
    const detail = (await request(app).get(`/automation-history/executions/${run.id}`).set(as('e1')).expect(200)).body;
    expect(detail.execution).toMatchObject({status: 'Failed', errorMessage: 'No action handler is registered for REQUEST_DEVICE_PROTECTION.'});
    expect(detail.timeline.find(stage => stage.key === 'ownership').state).toBe('done');
    expect((await request(app).get('/automation-dashboard').set(as('e1')).expect(200)).body.failed[0]).toMatchObject({automation: 'Lock phone'});

    // A person may retry it, but only with fresh verification; the retry reuses the idempotency keys.
    await request(app).post(`/automation-executions/${run.id}/retry`).set(as('e1', false)).send({}).expect(403);
    await request(app).post(`/automation-executions/${run.id}/retry`).set(as('e2')).send({}).expect(404);
    const retried = (await request(app).post(`/automation-executions/${run.id}/retry`).set(as('e1')).send({}).expect(202)).body;
    await request(app).post(`/automation-executions/${run.id}/retry`).set(as('e1')).send({}).expect(409);
    const fresh = (await pool.query('SELECT * FROM user_automation_runs WHERE id=$1', [retried.runId])).rows[0];
    expect(fresh).toMatchObject({status: 'PENDING', origin: 'RETRY', retry_of: run.id, idempotency_root: run.idempotency_root});
    await request(app).post(`/automation-executions/${retried.runId}/retry`).set(as('e1')).send({}).expect(409);

    // A non-sensitive failed execution can be retried by its owner without extra verification.
    const [failed] = await runs(bad);
    await request(app).post(`/automation-executions/${failed.id}/retry`).set(as('e13', false)).send({}).expect(202);
  });

  test('schedules: one event per slot, not before the time, not long after it, and not for a workflow switched on later', async () => {
    const at = iso => createEngine({database: pool, workerId: 'clock', now: () => new Date(iso)});
    const daily = await workflow('e14', {trigger: {type: 'SCHEDULE'}, schedule: {mode: 'daily', time: '09:00'}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}]}, 'Morning');
    await pool.query(`UPDATE user_automation_workflows SET activated_at='2026-06-09T00:00:00Z' WHERE id=$1`, [daily]);
    expect(await at('2026-06-10T08:59:00Z').tickSchedules()).toBe(0);
    expect(await at('2026-06-10T10:30:00Z').tickSchedules()).toBe(0);
    expect(await at('2026-06-10T09:05:00Z').tickSchedules()).toBe(1);
    expect(await at('2026-06-10T09:20:00Z').tickSchedules()).toBe(0);
    await drain();
    let all = await runs(daily);
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe('EXECUTED');
    expect(await at('2026-06-11T09:01:00Z').tickSchedules()).toBe(1);
    await drain();
    expect(await runs(daily)).toHaveLength(2);

    // Activated after today's time: it waits for tomorrow.
    const late = await workflow('e15', {trigger: {type: 'SCHEDULE'}, schedule: {mode: 'daily', time: '09:00'}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}]}, 'Late');
    await pool.query(`UPDATE user_automation_workflows SET activated_at='2026-06-10T09:03:00Z' WHERE id=$1`, [late]);
    expect(await at('2026-06-10T09:05:00Z').tickSchedules()).toBe(0);
    // The person's time zone decides when 09:00 is.
    const tokyo = await workflow('e16', {trigger: {type: 'SCHEDULE'}, schedule: {mode: 'daily', time: '09:00'}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}]}, 'Tokyo');
    await pool.query(`UPDATE user_automation_workflows SET activated_at='2026-06-09T00:00:00Z' WHERE id=$1`, [tokyo]);
    await setSettings('e16', {general: {timeZone: 'Asia/Tokyo'}});
    expect(await at('2026-06-10T09:05:00Z').tickSchedules()).toBe(0);
    expect(await at('2026-06-10T00:05:00Z').tickSchedules()).toBe(1);
    // Weekly: only on the chosen day (2026-06-10 is a Wednesday).
    const weekly = await workflow('e17', {trigger: {type: 'SCHEDULE'}, schedule: {mode: 'weekly', time: '09:00', weekday: 1}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}]}, 'Monday');
    await pool.query(`UPDATE user_automation_workflows SET activated_at='2026-06-01T00:00:00Z' WHERE id=$1`, [weekly]);
    expect(await at('2026-06-10T09:05:00Z').tickSchedules()).toBe(0);
    expect(await at('2026-06-08T09:05:00Z').tickSchedules()).toBe(1);
    await pool.query(`UPDATE user_automation_workflows SET status='PAUSED' WHERE id=$1`, [daily]);
    // 06-12: the paused workflow publishes nothing; only the workflow switched on later (e15) is due.
    expect(await at('2026-06-12T09:05:00Z').tickSchedules()).toBe(1);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM user_automation_events WHERE idempotency_key=$1`, [`schedule:${daily}:2026-06-12`])).rows[0].n).toBe(0);
  });

  test('simulation reports what would happen without queueing anything; health is service-only', async () => {
    const id = await workflow('e18', {trigger: {type: 'BATTERY_LOW', params: {thresholdPercent: 20}}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}, {type: 'START_BACKUP'}]}, 'Sim');
    const sim = body => request(app).post(`/automation-workflows/${id}/simulate`).set(as('e18')).send(body);
    const yes = (await sim({type: 'BATTERY_LOW', payload: {deviceId: 'dB2', level: 5}}).expect(400)).body;
    expect(yes.code).toBe('DEVICE_NOT_OWNED');
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES('d18','e18','Sim phone')`);
    const ran = (await sim({type: 'BATTERY_LOW', payload: {deviceId: 'd18', level: 5}}).expect(200)).body;
    expect(ran).toMatchObject({wouldRun: true, executed: false});
    expect(ran.steps).toEqual([expect.objectContaining({type: 'NOTIFY_OWNER', handlerRegistered: true}), expect.objectContaining({type: 'START_BACKUP', handlerRegistered: false})]);
    expect((await sim({type: 'BATTERY_LOW', payload: {deviceId: 'd18', level: 90}}).expect(200)).body).toMatchObject({wouldRun: false, reason: 'Battery is not below 20%.'});
    expect((await sim({type: 'PASSWORD_CHANGED', payload: {}}).expect(200)).body.wouldRun).toBe(false);
    await sim({type: 'BATTERY_LOW', payload: {nope: 1}}).expect(400);
    await request(app).post(`/automation-workflows/${id}/simulate`).set(as('e19')).send({type: 'PASSWORD_CHANGED', payload: {}}).expect(404);
    expect(await runs(id)).toHaveLength(0);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM user_automation_events WHERE user_id='e18'`)).rows[0].n).toBe(0);

    await request(app).get('/automation-worker/health').set(as('e18')).expect(401);
    const health = (await request(app).get('/automation-worker/health').set('x-service-token', TOKEN).expect(200)).body;
    expect(health.registeredHandlers).toEqual(['NOTIFY_OWNER', 'SEND_REMINDER']);
    expect(health.runs.expiredLeases).toBe(0);
  });

  test('dashboard and History are built from the same execution rows', async () => {
    const confirmed = (await pool.query(`SELECT user_id, COUNT(*)::int AS n FROM user_automation_runs WHERE status='EXECUTED' AND handler IS NOT NULL AND confirmed_at IS NOT NULL AND workflow_id IS NOT NULL GROUP BY user_id`)).rows;
    expect(confirmed.length).toBeGreaterThan(3);
    for (const row of confirmed) {
      const stats = (await request(app).get('/automation-dashboard').set(as(row.user_id)).expect(200)).body.stats;
      const history = (await request(app).get('/automation-history?status=successful').set(as(row.user_id)).expect(200)).body;
      expect(stats.confirmedActions30d).toBe(row.n);
      expect(history.counts.successful).toBe(row.n);
    }
  });

  test('publishing from inside another transaction never breaks that transaction', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE TEMP TABLE probe(x INT) ON COMMIT DROP`);
      expect(await engine.publishFromTransaction(client, {userId: 'e20', type: 'NOPE', payload: {}, source: 'backup-service', idempotencyKey: 'whatever-key'})).toBeNull();
      await client.query('INSERT INTO probe VALUES(1)');
      const ok = await engine.publishFromTransaction(client, {userId: 'e20', type: 'BACKUP_FAILED', payload: {jobId: 'tx1'}, source: 'backup-service', idempotencyKey: 'backup:tx1:FAILED'});
      expect(ok.duplicate).toBe(false);
      await client.query('COMMIT');
    } finally { client.release(); }
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM user_automation_events WHERE user_id='e20'`)).rows[0].n).toBe(1);
  });
});
