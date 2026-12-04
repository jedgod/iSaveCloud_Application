'use strict';

const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const {createUserAutomationsRouter} = require('../src/routes/user-automations');
const {createUserHistoryRouter} = require('../src/routes/user-history');

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('user history on PostgreSQL', () => {
  let adminPool; let pool; let schema; let app; let theft; let backup;
  const as = id => ({'x-user': id});
  const uid = () => crypto.randomUUID();

  const run = async (automation, user, status, extra = {}) => {
    const id = uid();
    const cols = {id, automation_id: automation, user_id: user, status, origin: 'TRIGGER', ...extra};
    await pool.query(`INSERT INTO user_automation_runs(${Object.keys(cols).join(',')}) VALUES(${Object.keys(cols).map((_, i) => `$${i + 1}`).join(',')})`, Object.values(cols));
    return id;
  };

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl, max: 1});
    schema = `user_hist_test_${crypto.randomBytes(6).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 3});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, role TEXT, operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb)`);
    await pool.query(`CREATE TABLE auth_sessions(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, revoked_at TIMESTAMP)`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT)`);
    await pool.query(`INSERT INTO devices VALUES('dev1','h1','Pixel','phone')`);
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; next(); };
    app = express();
    app.use(express.json());
    app.use(createUserAutomationsRouter(pool, authenticate));
    app.use(createUserHistoryRouter(pool, authenticate));
    theft = (await request(app).post('/automations').set(as('h1')).send({kind: 'theft'}).expect(201)).body.id;
    backup = (await request(app).post('/automations').set(as('h1')).send({kind: 'backup'}).expect(201)).body.id;
  });
  afterAll(async () => {
    await pool.end();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  test('success needs handler confirmation; accepted or queued runs are never shown as successful', async () => {
    const ok = await run(theft, 'h1', 'EXECUTED', {handler: 'DEVICE_PROTECTION', confirmed_at: new Date(), completed_at: new Date(), accepted_at: new Date(), delivered_at: new Date(), device_id: 'dev1'});
    const queued = await run(backup, 'h1', 'PENDING');
    const failed = await run(backup, 'h1', 'FAILED', {error_message: 'Device offline', completed_at: new Date()});
    const all = (await request(app).get('/automation-history').set(as('h1')).expect(200)).body;
    expect(all.counts).toMatchObject({executions: 3, successful: 1, failed: 1, pending: 1, cancelled: 0});
    const byId = Object.fromEntries(all.items.map(item => [item.id, item.status]));
    expect(byId).toEqual({[ok]: 'Successful', [queued]: 'Pending', [failed]: 'Failed'});
    // The database refuses to record "executed" without a handler confirmation.
    await expect(run(theft, 'h1', 'EXECUTED', {completed_at: new Date()})).rejects.toThrow(/user_automation_runs_executed_confirmed/);
  });

  test('filters: status, category, device, automation name, action type and date range; other users see nothing', async () => {
    const get = query => request(app).get(`/automation-history${query}`).set(as('h1')).expect(200).then(res => res.body);
    expect((await get('?status=successful')).items).toHaveLength(1);
    expect((await get('?status=failed')).items[0].errorMessage).toBe('Device offline');
    expect((await get('?status=pending')).items).toHaveLength(1);
    expect((await get('?category=Device%20Protection')).total).toBe(1);
    expect((await get('?category=Cloud%20Storage%20%26%20Backup')).total).toBe(2);
    expect((await get('?deviceId=dev1')).items.map(item => item.deviceName)).toEqual(['Pixel']);
    expect((await get('?q=backup')).total).toBe(2);
    expect((await get('?handler=DEVICE_PROTECTION')).total).toBe(1);
    expect((await get('?from=2000-01-01&to=2000-01-02')).total).toBe(0);
    expect((await get('')).facets.handlers).toEqual(['DEVICE_PROTECTION']);
    expect((await request(app).get('/automation-history').set(as('h2')).expect(200)).body.counts.executions).toBe(0);
  });

  test('the timeline separates requested, accepted, delivered, confirmed and completed, and says what is not recorded', async () => {
    const items = (await request(app).get('/automation-history?status=successful').set(as('h1')).expect(200)).body.items;
    const full = (await request(app).get(`/automation-history/executions/${items[0].id}`).set(as('h1')).expect(200)).body;
    expect(full.execution).toMatchObject({status: 'Successful', completed: true, deviceName: 'Pixel'});
    expect(full.timeline.map(stage => `${stage.key}:${stage.state}`)).toEqual(['trigger:done', 'ownership:done', 'requested:done', 'accepted:done', 'delivered:done', 'acknowledged:done', 'completed:done', 'audit:not_recorded']);

    const queued = (await request(app).get('/automation-history?status=pending').set(as('h1')).expect(200)).body.items[0];
    const early = (await request(app).get(`/automation-history/executions/${queued.id}`).set(as('h1')).expect(200)).body;
    expect(early.execution).toMatchObject({status: 'Pending', completed: false});
    expect(early.timeline.map(stage => `${stage.key}:${stage.state}`)).toEqual(['trigger:done', 'ownership:not_recorded', 'requested:done', 'accepted:pending', 'delivered:pending', 'acknowledged:pending', 'completed:pending', 'audit:not_recorded']);

    const failed = (await request(app).get('/automation-history?status=failed').set(as('h1')).expect(200)).body.items[0];
    const bad = (await request(app).get(`/automation-history/executions/${failed.id}`).set(as('h1')).expect(200)).body;
    expect(bad.timeline.find(stage => stage.key === 'acknowledged')).toMatchObject({state: 'failed', detail: 'Device offline'});
    expect(bad.timeline.find(stage => stage.key === 'accepted').state).toBe('not_recorded');
    await request(app).get(`/automation-history/executions/${failed.id}`).set(as('h2')).expect(404);
  });

  test('audit records and security activity come from the append-only trail, with who acted', async () => {
    await request(app).post(`/automations/${backup}/actions`).set(as('h1')).send({action: 'pause', confirm: true}).expect(200);
    await request(app).post(`/automations/${backup}/actions`).set(as('h1')).send({action: 'enable', confirm: true}).expect(200);
    await request(app).post(`/automations/${backup}/actions`).set(as('h1')).send({action: 'edit', title: 'Backup review', detail: 'Edited'}).expect(200);
    const audit = (await request(app).get('/automation-history?section=audit').set(as('h1')).expect(200)).body;
    expect(audit.total).toBeGreaterThanOrEqual(4);
    expect(audit.items.every(item => item.by === 'You')).toBe(true);
    const security = (await request(app).get('/automation-history?section=security').set(as('h1')).expect(200)).body;
    expect(security.items.map(item => item.outcome)).toContain('PENDING_APPROVAL');
    expect(security.total).toBeLessThan(audit.total);
    expect((await request(app).get('/automation-history?section=audit').set(as('h2')).expect(200)).body.total).toBe(0);
  });

  test('pages of 20 with an offset', async () => {
    for (let i = 0; i < 22; i += 1) await run(backup, 'h1', 'CANCELLED', {completed_at: new Date()});
    const first = (await request(app).get('/automation-history?status=cancelled').set(as('h1')).expect(200)).body;
    expect(first.total).toBe(22);
    expect(first.items).toHaveLength(20);
    const second = (await request(app).get('/automation-history?status=cancelled&offset=20').set(as('h1')).expect(200)).body;
    expect(second.items).toHaveLength(2);
  });

  test('export returns only your records and is itself audited', async () => {
    const mine = (await request(app).get('/automation-history/export').set(as('h1')).expect(200)).body;
    expect(mine.executions.length).toBeGreaterThanOrEqual(25);
    expect(mine.auditRecords.every(record => record.byYou)).toBe(true);
    const other = (await request(app).get('/automation-history/export').set(as('h2')).expect(200)).body;
    expect(other.executions).toEqual([]);
    const logged = (await pool.query(`SELECT COUNT(*)::int AS n FROM user_automation_audit WHERE user_id='h1' AND action='history.export'`)).rows[0].n;
    expect(logged).toBe(1);
  });
});
