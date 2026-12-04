'use strict';

const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const {createUserWorkflowsRouter} = require('../src/routes/user-workflows');
const {TEMPLATES, validateDefinition} = require('../src/automation/user-workflow-catalog');

describe('workflow catalog validation', () => {
  test('every template is valid', () => {
    for (const template of TEMPLATES) expect(validateDefinition(template.definition).errors).toEqual([]);
  });
  test('device protection can never skip ownership verification', () => {
    const result = validateDefinition({trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [], actions: [{type: 'REQUEST_DEVICE_PROTECTION'}]});
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/ownership/i);
  });
  test('unknown steps, missing trigger and empty actions are refused', () => {
    expect(validateDefinition({trigger: {type: 'NOPE'}, actions: [{type: 'NOTIFY_OWNER'}]}).ok).toBe(false);
    expect(validateDefinition({trigger: {type: 'SIM_CHANGED'}, actions: [{type: 'DELETE_EVERYTHING'}]}).ok).toBe(false);
    expect(validateDefinition({trigger: {type: 'SIM_CHANGED'}, actions: []}).ok).toBe(false);
    expect(validateDefinition({trigger: {type: 'STORAGE_NEAR_FULL', params: {thresholdPercent: 5}}, actions: [{type: 'SEND_REMINDER'}]}).ok).toBe(false);
  });
});

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('user workflows on PostgreSQL', () => {
  let adminPool; let pool; let schema; let app;
  const as = id => ({'x-user': id});
  const stolen = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'OPEN_RECOVERY_CASE'}, {type: 'REQUEST_DEVICE_PROTECTION'}]};
  const calm = {trigger: {type: 'BACKUP_FAILED'}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}]};

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl, max: 1});
    schema = `user_wf_test_${require('crypto').randomBytes(6).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 3});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, plan_id TEXT, subscription_status TEXT)`);
    await pool.query(`INSERT INTO users SELECT 'w' || n, 'pro', 'active' FROM generate_series(1,10) n`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT)`);
    await pool.query(`INSERT INTO devices(id,"userId",name,type) VALUES('d1','w9','Pixel','phone'),('d2','w9','Laptop','laptop'),('dx','other','Not mine','phone')`);
    app = express();
    app.use(express.json());
    app.use(createUserWorkflowsRouter(pool, (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; next(); }));
  });
  afterAll(async () => {
    await pool.end();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  const create = (user, definition = stolen, name = 'Stolen device') => request(app).post('/automation-workflows').set(as(user)).send({name, description: '', definition});

  test('drafts are saved per user and an invalid one is refused', async () => {
    const made = (await create('w1').expect(201)).body.workflow;
    expect(made.status).toBe('DRAFT');
    expect(made.permissions).toEqual(['device.protect', 'device.read', 'evidence.write', 'location.read']);
    expect((await request(app).get('/automation-workflows').set(as('w1')).expect(200)).body.workflows.map(w => w.id)).toContain(made.id);
    expect((await request(app).get('/automation-workflows').set(as('w2')).expect(200)).body.workflows).toEqual([]);
    await request(app).get(`/automation-workflows/${made.id}`).set(as('w2')).expect(404);
    await create('w1', {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [], actions: [{type: 'REQUEST_DEVICE_PROTECTION'}]}).expect(400);
    await request(app).post('/automation-workflows').set(as('w1')).send({name: '', definition: stolen}).expect(400);
  });

  test('activation needs a test of this exact version and every permission accepted', async () => {
    const id = (await create('w3', calm).expect(201)).body.workflow.id;
    const activate = body => request(app).post(`/automation-workflows/${id}/activate`).set(as('w3')).send(body);
    await activate({acknowledgedPermissions: []}).expect(409);
    const tested = (await request(app).post(`/automation-workflows/${id}/test`).set(as('w3')).expect(200)).body;
    expect(tested.executed).toBe(false);
    expect(tested.plan[0]).toMatch(/Backup failed/);
    const partial = await activate({acknowledgedPermissions: ['device.read']}).expect(409);
    expect(partial.body.code).toBe('PERMISSIONS_REQUIRED');
    await activate({acknowledgedPermissions: tested.permissions}).set(as('w4')).expect(404);
    const active = (await activate({acknowledgedPermissions: tested.permissions}).expect(200)).body.workflow;
    expect(active.status).toBe('ACTIVE');
  });

  test('editing needs a pause, resets the test and the consent, and every step is audited', async () => {
    const id = (await create('w5', calm).expect(201)).body.workflow.id;
    const perms = (await request(app).post(`/automation-workflows/${id}/test`).set(as('w5')).expect(200)).body.permissions;
    await request(app).post(`/automation-workflows/${id}/activate`).set(as('w5')).send({acknowledgedPermissions: perms}).expect(200);
    const put = () => request(app).put(`/automation-workflows/${id}`).set(as('w5')).send({name: 'Renamed', description: '', definition: calm});
    await put().expect(409);
    await request(app).post(`/automation-workflows/${id}/pause`).set(as('w5')).send({}).expect(400);
    await request(app).post(`/automation-workflows/${id}/pause`).set(as('w5')).send({confirm: true}).expect(200);
    const edited = (await put().expect(200)).body.workflow;
    expect(edited).toMatchObject({status: 'DRAFT', tested: false, version: 2});
    await request(app).post(`/automation-workflows/${id}/activate`).set(as('w5')).send({acknowledgedPermissions: perms}).expect(409);
    const log = (await pool.query(`SELECT action,outcome FROM user_automation_audit WHERE automation_id=$1 ORDER BY created_at`, [id])).rows.map(r => r.action);
    expect(log).toEqual(expect.arrayContaining(['workflow.create', 'workflow.test', 'workflow.activate', 'workflow.pause', 'workflow.update']));
    await request(app).post(`/automation-workflows/${id}/archive`).set(as('w5')).send({confirm: true}).expect(200);
    expect((await pool.query(`SELECT status FROM user_automation_workflows WHERE id=$1`, [id])).rows[0].status).toBe('ARCHIVED');
  });

  test('pausing keeps history, resume needs no new consent, duplicate makes a fresh draft', async () => {
    const id = (await create('w7', calm).expect(201)).body.workflow.id;
    const perms = (await request(app).post(`/automation-workflows/${id}/test`).set(as('w7')).expect(200)).body.permissions;
    await request(app).post(`/automation-workflows/${id}/resume`).set(as('w7')).send({confirm: true}).expect(409);
    await request(app).post(`/automation-workflows/${id}/activate`).set(as('w7')).send({acknowledgedPermissions: perms}).expect(200);
    await request(app).post(`/automation-workflows/${id}/pause`).set(as('w7')).send({confirm: true}).expect(200);
    await request(app).post(`/automation-workflows/${id}/resume`).set(as('w7')).send({}).expect(400);
    await request(app).post(`/automation-workflows/${id}/resume`).set(as('w8')).send({confirm: true}).expect(404);
    expect((await request(app).post(`/automation-workflows/${id}/resume`).set(as('w7')).send({confirm: true}).expect(200)).body.workflow.status).toBe('ACTIVE');
    const history = (await request(app).get(`/automation-workflows/${id}/history`).set(as('w7')).expect(200)).body.history.map(h => h.action);
    expect(history).toEqual(expect.arrayContaining(['workflow.create', 'workflow.test', 'workflow.activate', 'workflow.pause', 'workflow.resume']));
    await request(app).get(`/automation-workflows/${id}/history`).set(as('w8')).expect(404);
    const copy = (await request(app).post(`/automation-workflows/${id}/duplicate`).set(as('w7')).expect(201)).body.workflow;
    expect(copy).toMatchObject({status: 'DRAFT', name: 'Copy of Stolen device', tested: false});
    expect(copy.id).not.toBe(id);
  });

  test('triggers can be limited to your own registered devices, with frequency and a time window', async () => {
    const base = {conditions: [], actions: [{type: 'NOTIFY_OWNER'}]};
    const trigger = settings => ({...base, trigger: {type: 'BATTERY_LOW', params: {thresholdPercent: 20}, settings}});
    const devices = (await request(app).get('/automation-workflows/devices').set(as('w9')).expect(200)).body.devices;
    expect(devices.map(d => d.id).sort()).toEqual(['d1', 'd2']);
    expect((await request(app).get('/automation-workflows/devices').set(as('w10')).expect(200)).body.devices).toEqual([]);
    const ok = await create('w9', trigger({devices: ['d1'], frequency: {mode: 'once_per', hours: 6}, window: {from: '22:00', to: '06:00'}})).expect(201);
    expect(ok.body.workflow.definition.trigger.settings).toEqual({devices: ['d1'], frequency: {mode: 'once_per', hours: 6}, window: {from: '22:00', to: '06:00'}});
    await create('w9', trigger({devices: ['dx']})).expect(400);
    await create('w10', trigger({devices: ['d1']})).expect(400);
    await create('w9', trigger({devices: []})).expect(400);
    await create('w9', trigger({frequency: {mode: 'once_per', hours: 0}})).expect(400);
    await create('w9', trigger({window: {from: '10:00', to: '10:00'}})).expect(400);
    await create('w9', {...base, trigger: {type: 'PASSWORD_CHANGED', settings: {devices: ['d1']}}}).expect(400);
    const tested = (await request(app).post(`/automation-workflows/${ok.body.workflow.id}/test`).set(as('w9')).expect(200)).body;
    expect(tested.plan[0]).toMatch(/1 selected device.*once every 6 h.*22:00 and 06:00/);
  });

  test('the catalog is served by the server', async () => {
    const body = (await request(app).get('/automation-workflows/catalog').set(as('w6')).expect(200)).body;
    expect(body.triggers.map(t => t.id)).toContain('DEVICE_REPORTED_STOLEN');
    expect(body.templates).toHaveLength(8);
    expect(body.categories).toEqual(['Security & Account', 'Device Protection', 'Cloud Storage & Backup', 'Family & Alerts']);
    expect(body.triggers.every(t => body.categories.includes(t.group))).toBe(true);
  });
});
