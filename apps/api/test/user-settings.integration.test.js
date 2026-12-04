'use strict';

const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const {createUserWorkflowsRouter} = require('../src/routes/user-workflows');
const {createUserAuthorizationsRouter} = require('../src/routes/user-authorizations');
const {createUserSettingsRouter} = require('../src/routes/user-settings');
const {validatePatch, resolve, DEFAULTS} = require('../src/automation/user-automation-settings');

describe('settings validation', () => {
  test('defaults resolve, unknown keys and out-of-range values are refused', () => {
    expect(resolve(undefined)).toEqual(DEFAULTS);
    expect(validatePatch({notifications: {email: false}}).clean).toEqual({notifications: {email: false}});
    for (const bad of [
      {nope: {a: 1}}, {notifications: {nope: true}}, {notifications: {email: 'yes'}}, {execution: {maxAttempts: 9}}, {execution: {quietFrom: '25:00'}},
      {privacy: {retentionDays: 7}}, {general: {timeZone: 'Mars/Olympus'}}, {general: {defaultDevices: []}}, {general: {dateFormat: 'xx'}}, null, [], {},
    ]) expect(validatePatch(bad).error).toBeTruthy();
    expect(validatePatch({general: {timeZone: 'America/New_York', defaultDevices: ['a']}}).clean.general.timeZone).toBe('America/New_York');
    // A stored value that no longer validates falls back to the default instead of breaking the page.
    expect(resolve({execution: {maxAttempts: 99}}).execution.maxAttempts).toBe(DEFAULTS.execution.maxAttempts);
  });
});

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('user settings and plan limits on PostgreSQL', () => {
  let adminPool; let pool; let schema; let app;
  const as = (id, stepUp = true) => ({'x-user': id, ...(stepUp ? {'x-stepup': '1'} : {})});
  const calm = {trigger: {type: 'BACKUP_FAILED'}, conditions: [], actions: [{type: 'NOTIFY_OWNER'}]};
  const sensitive = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_PROTECTION'}]};
  const make = (user, definition = calm, name = 'Flow') => request(app).post('/automation-workflows').set(as(user)).send({name, description: '', definition});
  const settings = user => request(app).get('/automation-settings').set(as(user)).expect(200).then(res => res.body);
  const activate = async (user, id) => {
    const perms = (await request(app).post(`/automation-workflows/${id}/test`).set(as(user)).expect(200)).body.permissions;
    return request(app).post(`/automation-workflows/${id}/activate`).set(as(user)).send({acknowledgedPermissions: perms});
  };

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl, max: 1});
    schema = `user_set_test_${crypto.randomBytes(6).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 3});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT, name TEXT, email_verified BOOLEAN, plan_id TEXT, subscription_status TEXT)`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT)`);
    await pool.query(`CREATE TABLE trusted_contacts(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, email TEXT, relationship TEXT)`);
    await pool.query(`CREATE TABLE user_mfa_settings(user_id TEXT PRIMARY KEY, enabled BOOLEAN)`);
    await pool.query(`INSERT INTO users VALUES
      ('free1','free1@x.test','Free',TRUE,'free','active'), ('pro1','pro1@x.test','Pro',TRUE,'pro','active'), ('lapsed','lapsed@x.test','Lapsed',TRUE,'pro','active'),
      ('owner','owner@x.test','Owner',TRUE,'pro','active'), ('friend','friend@x.test','Friend',TRUE,'pro','active')`);
    await pool.query(`INSERT INTO devices VALUES('d1','pro1','Pixel','phone'),('dx','free1','Other','phone')`);
    await pool.query(`INSERT INTO trusted_contacts VALUES('tc1','owner','Friend','friend@x.test','friend')`);
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; next(); };
    const stepUp = (req, res, next) => (req.headers['x-stepup'] === '1' ? next() : res.status(403).json({code: 'STEP_UP_REQUIRED'}));
    app = express();
    app.use(express.json());
    app.use(createUserWorkflowsRouter(pool, authenticate));
    app.use(createUserAuthorizationsRouter(pool, authenticate, stepUp));
    app.use(createUserSettingsRouter(pool, authenticate));
  });
  afterAll(async () => {
    await pool.end();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  test('settings are stored per user, validated by the server, merged, and changes are audited', async () => {
    const first = await settings('pro1');
    expect(first.settings.notifications.email).toBe(true);
    const patch = body => request(app).patch('/automation-settings').set(as('pro1')).send(body);
    await patch({notifications: {email: false, sms: true}, execution: {maxAttempts: 1}}).expect(200);
    await patch({execution: {maxAttempts: 9}}).expect(400);
    await patch({security: {requireStepUp: false}}).expect(400);
    await patch({general: {defaultDevices: ['dx']}}).expect(400);
    await patch({general: {defaultDevices: ['d1'], timeZone: 'Europe/Paris'}}).expect(200);
    const after = (await settings('pro1')).settings;
    expect(after.notifications).toMatchObject({email: false, sms: true, push: true});
    expect(after.execution.maxAttempts).toBe(1);
    expect(after.execution.retryDelayMinutes).toBe(5);
    expect(after.general).toMatchObject({defaultDevices: ['d1'], timeZone: 'Europe/Paris'});
    expect((await settings('free1')).settings.notifications.email).toBe(true);
    const log = (await pool.query(`SELECT detail FROM user_automation_audit WHERE user_id='pro1' AND action='settings.update' ORDER BY created_at`)).rows.map(row => row.detail);
    expect(log[0].changed).toEqual(expect.arrayContaining(['notifications.email', 'notifications.sms', 'execution.maxAttempts']));
    expect(log[1].sensitive).toEqual(['general.defaultDevices']);
  });

  test('plan limits apply to new workflows only, from the database plan, and a lapsed plan cannot switch workflows on', async () => {
    for (let i = 0; i < 3; i += 1) await make('free1', calm, `F${i}`).expect(201);
    const blocked = await make('free1', calm, 'F3').expect(402);
    expect(blocked.body).toMatchObject({code: 'WORKFLOW_LIMIT_REACHED', upgradeRequired: true, limits: {workflows: 3}});
    const acct = (await settings('free1')).account;
    expect(acct).toMatchObject({planId: 'free', limitsAreProposed: true, limits: {workflows: 3}, usage: {workflows: 3}});

    const id = (await make('lapsed').expect(201)).body.workflow.id;
    await pool.query(`UPDATE users SET subscription_status='past_due' WHERE id='lapsed'`);
    expect((await make('lapsed').expect(403)).body.code).toBe('SUBSCRIPTION_INACTIVE');
    expect((await activate('lapsed', id).then(res => res)).body.code).toBe('SUBSCRIPTION_INACTIVE');
    expect((await settings('lapsed')).account).toMatchObject({subscriptionActive: false});
    // Existing workflows stay readable and can be paused or archived.
    await request(app).get(`/automation-workflows/${id}`).set(as('lapsed')).expect(200);
    await request(app).post(`/automation-workflows/${id}/archive`).set(as('lapsed')).send({confirm: true}).expect(200);

    const freeId = (await request(app).get('/automation-workflows').set(as('free1')).expect(200)).body.workflows[0].id;
    expect((await activate('free1', freeId)).status).toBe(200);
    const second = (await request(app).get('/automation-workflows').set(as('free1')).expect(200)).body.workflows.find(item => item.id !== freeId).id;
    expect((await activate('free1', second)).body.code).toBe('ACTIVE_LIMIT_REACHED');
  });

  test('pause all keeps history; delete drafts removes only drafts that were never active', async () => {
    const a = (await make('pro1', calm, 'A').expect(201)).body.workflow.id;
    const b = (await make('pro1', calm, 'B').expect(201)).body.workflow.id;
    await make('pro1', calm, 'C').expect(201);
    expect((await activate('pro1', a)).status).toBe(200);
    expect((await activate('pro1', b)).status).toBe(200);
    await request(app).post('/automation-settings/account/pause-all').set(as('pro1')).send({}).expect(400);
    expect((await request(app).post('/automation-settings/account/pause-all').set(as('pro1')).send({confirm: true}).expect(200)).body.count).toBe(2);
    const statuses = (await request(app).get('/automation-workflows').set(as('pro1')).expect(200)).body.workflows.map(item => item.status).sort();
    expect(statuses).toEqual(['DRAFT', 'PAUSED', 'PAUSED']);
    expect((await request(app).post('/automation-settings/account/delete-drafts').set(as('pro1')).send({confirm: true}).expect(200)).body.count).toBe(1);
    expect((await request(app).get('/automation-workflows').set(as('pro1')).expect(200)).body.workflows).toHaveLength(2);
    const audit = (await pool.query(`SELECT action FROM user_automation_audit WHERE user_id='pro1' AND action IN ('workflow.pause_all','workflow.delete_drafts')`)).rows.map(row => row.action);
    expect(audit.sort()).toEqual(['workflow.delete_drafts', 'workflow.pause_all']);
  });

  test('security preferences: contacts who opt out cannot be asked, and MFA-required approvers need MFA set up', async () => {
    const ask = () => request(app).post('/automation-authorizations/contact-requests').set(as('owner')).send({trustedContactId: 'tc1', deviceId: 'dev-none', reason: 'Please confirm for recovery'});
    await pool.query(`INSERT INTO devices VALUES('od','owner','Owner phone','phone')`);
    const send = () => request(app).post('/automation-authorizations/contact-requests').set(as('owner')).send({trustedContactId: 'tc1', deviceId: 'od', reason: 'Please confirm for recovery'});
    await request(app).patch('/automation-settings').set(as('friend')).send({security: {acceptContactRequests: false}}).expect(200);
    expect((await send().expect(409)).body.code).toBe('CONTACT_NOT_ACCEPTING');
    await request(app).patch('/automation-settings').set(as('friend')).send({security: {acceptContactRequests: true}}).expect(200);
    await ask().expect(400);
    const id = (await send().expect(201)).body.id;

    await request(app).patch('/automation-settings').set(as('friend')).send({security: {requireMfaForHighImpact: true}}).expect(200);
    const refused = await request(app).post(`/automation-authorizations/${id}/decision`).set(as('friend')).send({decision: 'approve'}).expect(409);
    expect(refused.body.code).toBe('MFA_SETUP_REQUIRED');
    await pool.query(`INSERT INTO user_mfa_settings VALUES('friend',TRUE)`);
    await request(app).post(`/automation-authorizations/${id}/decision`).set(as('friend')).send({decision: 'approve'}).expect(200);
  });

  test('a lapsed or full plan also stops an approval from switching a sensitive workflow on', async () => {
    const wf = (await make('pro1', sensitive, 'Sensitive').expect(201)).body.workflow.id;
    const asked = await activate('pro1', wf);
    expect(asked.status).toBe(202);
    await pool.query(`UPDATE users SET subscription_status='canceled' WHERE id='pro1'`);
    const decision = await request(app).post(`/automation-authorizations/${asked.body.authorizationId}/decision`).set(as('pro1')).send({decision: 'approve'});
    expect(decision.status).toBe(403);
    expect(decision.body.code).toBe('SUBSCRIPTION_INACTIVE');
    expect((await pool.query('SELECT status FROM user_automation_workflows WHERE id=$1', [wf])).rows[0].status).toBe('DRAFT');
  });
});
