'use strict';

const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const {createUserAutomationsRouter} = require('../src/routes/user-automations');
const {createUserWorkflowsRouter} = require('../src/routes/user-workflows');
const {createUserDashboardRouter} = require('../src/routes/user-dashboard');

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('user dashboard on PostgreSQL', () => {
  let adminPool; let pool; let schema; let app;
  const as = id => ({'x-user': id});
  const board = user => request(app).get('/automation-dashboard').set(as(user)).expect(200).then(res => res.body);

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl, max: 1});
    schema = `user_dash_test_${crypto.randomBytes(6).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 3});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, role TEXT, operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb, plan_id TEXT DEFAULT 'pro', subscription_status TEXT DEFAULT 'active')`);
    await pool.query(`CREATE TABLE auth_sessions(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, revoked_at TIMESTAMP)`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT)`);
    await pool.query(`INSERT INTO devices VALUES('dv1','u1','Pixel','phone')`);
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; next(); };
    app = express();
    app.use(express.json());
    app.use(createUserAutomationsRouter(pool, authenticate));
    app.use(createUserWorkflowsRouter(pool, authenticate));
    app.use(createUserDashboardRouter(pool, authenticate));
  });
  afterAll(async () => {
    await pool.end();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  test('a new account shows zeros and no invented success rate', async () => {
    const empty = await board('newbie');
    expect(empty.stats).toEqual({activeAutomations: 0, activeTriggers: 0, confirmedActions30d: 0, pendingApprovals: 0, failed30d: 0, successRate: null});
    expect(empty.categories.map(item => item.count)).toEqual([0, 0, 0, 0]);
    expect(empty.recommendations.length).toBeGreaterThan(0);
    expect(empty.hasWorkflows).toBe(false);
  });

  test('figures come from real records and only confirmed runs count as completed', async () => {
    const calm = {trigger: {type: 'SCHEDULE'}, schedule: {mode: 'daily', time: '21:00'}, conditions: [], actions: [{type: 'START_BACKUP'}]};
    const id = (await request(app).post('/automation-workflows').set(as('u1')).send({name: 'Nightly backup', description: '', definition: calm}).expect(201)).body.workflow.id;
    const perms = (await request(app).post(`/automation-workflows/${id}/test`).set(as('u1')).expect(200)).body.permissions;
    await request(app).post(`/automation-workflows/${id}/activate`).set(as('u1')).send({acknowledgedPermissions: perms}).expect(200);
    const auto = (await request(app).post('/automations').set(as('u1')).send({kind: 'backup'}).expect(201)).body.id;
    const run = (status, extra = {}) => pool.query(`INSERT INTO user_automation_runs(id,automation_id,user_id,status,origin,completed_at${Object.keys(extra).map(key => `,${key}`).join('')}) VALUES($1,$2,'u1',$3,'TRIGGER',NOW()${Object.keys(extra).map((_, i) => `,$${i + 4}`).join('')})`, [crypto.randomUUID(), auto, status, ...Object.values(extra)]);
    await run('EXECUTED', {handler: 'BACKUP', confirmed_at: new Date()});
    await run('FAILED', {error_message: 'Device offline'});
    await run('PENDING');

    const data = await board('u1');
    expect(data.stats).toMatchObject({activeAutomations: 2, activeTriggers: 1, confirmedActions30d: 1, failed30d: 1, successRate: 50});
    // The scheduled workflow is a "Scheduled event" (Family & Alerts); the backup automation is Cloud Storage & Backup.
    expect(Object.fromEntries(data.categories.map(item => [item.label, item.count]))).toMatchObject({'Cloud Storage & Backup': 1, 'Family & Alerts': 1});
    expect(data.upcoming).toEqual([{id, name: 'Nightly backup', schedule: {mode: 'daily', time: '21:00'}}]);
    expect(data.failed[0]).toMatchObject({automation: 'Backup Failure Alert', errorMessage: 'Device offline'});
    expect(data.active.map(item => item.source).sort()).toEqual(['automation', 'workflow']);
    expect(data.activity.length).toBeGreaterThan(0);
    // Already-covered triggers are not recommended again.
    expect(data.recommendations.some(item => item.id === 'auto-backup')).toBe(false);
    // Another account sees none of it.
    expect((await board('u2')).stats.activeAutomations).toBe(0);
  });
});
