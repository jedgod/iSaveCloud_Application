'use strict';

const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const {createUserWorkflowsRouter} = require('../src/routes/user-workflows');
const {createUserAuthorizationsRouter} = require('../src/routes/user-authorizations');

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('user authorizations on PostgreSQL', () => {
  let adminPool; let pool; let schema; let app;
  const as = (id, stepUp = false) => ({'x-user': id, ...(stepUp ? {'x-stepup': '1'} : {})});
  const stolen = {trigger: {type: 'DEVICE_REPORTED_STOLEN'}, conditions: [{type: 'OWNERSHIP_VERIFIED'}], actions: [{type: 'REQUEST_DEVICE_PROTECTION'}, {type: 'NOTIFY_TRUSTED_CONTACTS'}]};

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl, max: 1});
    schema = `user_authz_test_${require('crypto').randomBytes(6).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 3});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT, name TEXT, email_verified BOOLEAN, plan_id TEXT DEFAULT 'pro', subscription_status TEXT DEFAULT 'active')`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT)`);
    await pool.query(`CREATE TABLE trusted_contacts(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, email TEXT, relationship TEXT)`);
    await pool.query(`INSERT INTO users VALUES('own','own@x.test','Owner',TRUE),('con','con@x.test','Contact',TRUE),('unv','unv@x.test','Unverified',FALSE),('oth','oth@x.test','Other',TRUE)`);
    await pool.query(`INSERT INTO devices VALUES('dev1','own','Pixel','phone')`);
    await pool.query(`INSERT INTO trusted_contacts VALUES('tc1','own','Con','con@x.test','sister'),('tc2','own','Nobody','nobody@x.test',NULL),('tc3','own','Unv','unv@x.test',NULL)`);
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; next(); };
    const stepUp = (req, res, next) => (req.headers['x-stepup'] === '1' ? next() : res.status(403).json({code: 'STEP_UP_REQUIRED', message: 'Recent authentication is required.'}));
    app = express();
    app.use(express.json());
    app.use(createUserWorkflowsRouter(pool, authenticate));
    app.use(createUserAuthorizationsRouter(pool, authenticate, stepUp));
  });
  afterAll(async () => {
    await pool.end();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  async function pendingWorkflow(user = 'own') {
    const id = (await request(app).post('/automation-workflows').set(as(user)).send({name: 'Stolen device', description: '', definition: stolen}).expect(201)).body.workflow.id;
    const perms = (await request(app).post(`/automation-workflows/${id}/test`).set(as(user)).expect(200)).body.permissions;
    const asked = await request(app).post(`/automation-workflows/${id}/activate`).set(as(user)).send({acknowledgedPermissions: perms}).expect(202);
    return {id, perms, authorizationId: asked.body.authorizationId};
  }
  const status = async id => (await pool.query('SELECT status FROM user_automation_workflows WHERE id=$1', [id])).rows[0].status;
  const decide = (authId, body, user = 'own', stepUp = true) => request(app).post(`/automation-authorizations/${authId}/decision`).set(as(user, stepUp)).send(body);

  test('a workflow with sensitive actions is not activated by the request; it waits for authorization', async () => {
    const {id, authorizationId} = await pendingWorkflow();
    expect(await status(id)).toBe('DRAFT');
    const list = (await request(app).get('/automation-authorizations').set(as('own')).expect(200)).body.authorizations;
    const item = list.find(entry => entry.id === authorizationId);
    expect(item).toMatchObject({kind: 'PERSONAL', status: 'PENDING', canDecide: true, requestingWorkflow: 'Stolen device'});
    expect(item.reason).toMatch(/request device protection/i);
    await request(app).post(`/automation-workflows/${id}/activate`).set(as('own')).send({acknowledgedPermissions: []}).expect(409);
  });

  test('approving needs fresh verification checked by the server; then the workflow turns on once', async () => {
    const {id, authorizationId} = await pendingWorkflow();
    const refused = await decide(authorizationId, {decision: 'approve'}, 'own', false).expect(403);
    expect(refused.body.code).toBe('STEP_UP_REQUIRED');
    expect(await status(id)).toBe('DRAFT');
    await decide(authorizationId, {decision: 'approve'}, 'oth').expect(404);
    await decide(authorizationId, {decision: 'maybe'}).expect(400);
    const ok = (await decide(authorizationId, {decision: 'approve', note: 'yes'}).expect(200)).body;
    expect(ok.status).toBe('APPROVED');
    expect(await status(id)).toBe('ACTIVE');
    await decide(authorizationId, {decision: 'approve'}).expect(409);
    await expect(pool.query(`UPDATE user_authorizations SET status='PENDING' WHERE id=$1`, [authorizationId])).rejects.toThrow(/decided authorization/);
    await expect(pool.query(`DELETE FROM user_authorizations WHERE id=$1`, [authorizationId])).rejects.toThrow(/cannot be deleted/);
    const detail = (await request(app).get(`/automation-authorizations/${authorizationId}`).set(as('own')).expect(200)).body;
    expect(detail.history.map(h => h.action)).toEqual(expect.arrayContaining(['authorization.requested', 'authorization.approved']));
    await request(app).get(`/automation-authorizations/${authorizationId}`).set(as('oth')).expect(404);
  });

  test('rejecting needs no verification and changes nothing; changing the workflow cancels a stale request', async () => {
    const first = await pendingWorkflow();
    await decide(first.authorizationId, {decision: 'reject'}, 'own', false).expect(200);
    expect(await status(first.id)).toBe('DRAFT');
    const second = await pendingWorkflow();
    await request(app).put(`/automation-workflows/${second.id}`).set(as('own')).send({name: 'Edited', description: '', definition: stolen}).expect(200);
    const stale = await decide(second.authorizationId, {decision: 'approve'}).expect(409);
    expect(stale.body.code).toBe('STALE');
    expect(await status(second.id)).toBe('DRAFT');
    expect((await pool.query('SELECT status FROM user_authorizations WHERE id=$1', [second.authorizationId])).rows[0].status).toBe('CANCELLED');
  });

  test('an expired request cannot be approved', async () => {
    const {id, authorizationId} = await pendingWorkflow();
    await pool.query(`UPDATE user_authorizations SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1`, [authorizationId]);
    const listed = (await request(app).get('/automation-authorizations').set(as('own')).expect(200)).body.authorizations.find(entry => entry.id === authorizationId);
    expect(listed.status).toBe('EXPIRED');
    expect((await decide(authorizationId, {decision: 'approve'}).expect(409)).body.code).toBe('EXPIRED');
    expect(await status(id)).toBe('DRAFT');
    const again = await request(app).post(`/automation-workflows/${id}/activate`).set(as('own')).send({acknowledgedPermissions: (await request(app).post(`/automation-workflows/${id}/test`).set(as('own'))).body.permissions});
    expect(again.status).toBe(202);
  });

  test('trusted-contact authorization: only a verified account holder named by the owner can approve', async () => {
    const ask = (body, user = 'own') => request(app).post('/automation-authorizations/contact-requests').set(as(user)).send(body);
    const contacts = (await request(app).get('/automation-authorizations/contacts').set(as('own')).expect(200)).body.contacts;
    expect(Object.fromEntries(contacts.map(c => [c.id, c.hasAccount]))).toEqual({tc1: true, tc2: false, tc3: false});
    await ask({trustedContactId: 'tc2', deviceId: 'dev1', reason: 'Phone stolen'}).expect(409);
    await ask({trustedContactId: 'tc3', deviceId: 'dev1', reason: 'Phone stolen'}).expect(409);
    await ask({trustedContactId: 'tc1', deviceId: 'nope', reason: 'Phone stolen'}).expect(400);
    await ask({trustedContactId: 'tc1', deviceId: 'dev1', reason: 'x'}).expect(400);
    await ask({trustedContactId: 'tc1', deviceId: 'dev1', reason: 'Phone stolen'}, 'oth').expect(404);
    const made = (await ask({trustedContactId: 'tc1', deviceId: 'dev1', reason: 'My phone was stolen; please confirm.'}).expect(201)).body.id;
    await ask({trustedContactId: 'tc1', deviceId: 'dev1', reason: 'Again please'}).expect(409);

    const forContact = (await request(app).get('/automation-authorizations').set(as('con')).expect(200)).body.authorizations.find(entry => entry.id === made);
    expect(forContact).toMatchObject({kind: 'TRUSTED_CONTACT', canDecide: true, mine: false, deviceName: 'Pixel', requesterName: 'Owner'});
    await decide(made, {decision: 'approve'}, 'own').expect(403);
    await decide(made, {decision: 'approve'}, 'con', false).expect(403);
    const ok = (await decide(made, {decision: 'approve'}, 'con').expect(200)).body;
    expect(ok.message).toMatch(/does not unlock/);
    const owner = (await request(app).get(`/automation-authorizations/${made}`).set(as('own')).expect(200)).body;
    expect(owner.authorization).toMatchObject({status: 'APPROVED', canDecide: false});
    await expect(pool.query(`INSERT INTO user_authorizations(id,kind,action,owner_id,approver_id,requested_by,title,reason,expires_at) VALUES('x','TRUSTED_CONTACT','CONTACT_RECOVERY_CONFIRMATION','own','own','own','t','r',NOW())`)).rejects.toThrow(/user_authorizations_contact_other/);
  });

  test('the owner can cancel a waiting request, but not someone else', async () => {
    const {authorizationId} = await pendingWorkflow();
    await request(app).post(`/automation-authorizations/${authorizationId}/cancel`).set(as('own')).send({}).expect(400);
    await request(app).post(`/automation-authorizations/${authorizationId}/cancel`).set(as('oth')).send({confirm: true}).expect(404);
    await request(app).post(`/automation-authorizations/${authorizationId}/cancel`).set(as('own')).send({confirm: true}).expect(200);
    await decide(authorizationId, {decision: 'approve'}).expect(409);
  });
});
