'use strict';

const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const {createUserAutomationsRouter} = require('../src/routes/user-automations');

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('user automations on PostgreSQL', () => {
  let adminPool; let pool; let schema; let app;
  const as = (id, role = 'user') => ({'x-user': id, 'x-role': role});

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl, max: 1});
    schema = `user_auto_test_${require('crypto').randomBytes(6).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 3});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, role TEXT, operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb)`);
    await pool.query(`CREATE TABLE auth_sessions(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, revoked_at TIMESTAMP)`);
    await pool.query(`INSERT INTO users(id,role,operations_permissions) VALUES('u1','user','[]'),('u2','user','[]'),('adm','ADMIN','[]'),('adm2','ADMIN','[]'),('stf','STAFF','[]'),('stf-ok','STAFF','["automation.approve"]')`);
    await pool.query(`INSERT INTO auth_sessions(id,"userId") VALUES('s1','u1'),('s2','u1'),('s3','u2')`);
    app = express();
    app.use(express.json());
    app.use(createUserAutomationsRouter(pool, (req, _res, next) => { req.user = {id: req.headers['x-user'], role: req.headers['x-role'] || 'user'}; next(); }));
  });
  afterAll(async () => {
    await pool.end();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  const create = async (kind = 'backup', user = 'u1') => (await request(app).post('/automations').set(as(user)).send({kind}).expect(201)).body.id;
  const act = (id, body, user = 'u1') => request(app).post(`/automations/${id}/actions`).set(as(user)).send(body);

  test('automations are stored per user and survive a new request', async () => {
    const id = await create('theft');
    const mine = await request(app).get('/automations').set(as('u1')).expect(200);
    expect(mine.body.automations.map(a => a.id)).toContain(id);
    const other = await request(app).get('/automations').set(as('u2')).expect(200);
    expect(other.body.automations.map(a => a.id)).not.toContain(id);
    await act(id, {action: 'pause', confirm: true}, 'u2').expect(404);
    await request(app).post('/automations').set(as('u1')).send({kind: 'theft'}).expect(409);
  });

  test('pause, enable, archive and delete are persisted, need confirmation and keep records', async () => {
    const id = await create('sim');
    await act(id, {action: 'pause'}).expect(400);
    const paused = await act(id, {action: 'pause', confirm: true}).expect(200);
    expect(paused.body.automation.status).toBe('Disabled');
    expect((await request(app).get(`/automations/${id}`).set(as('u1'))).body.automation.state).toBe('PAUSED');
    await act(id, {action: 'pause', confirm: true}).expect(409);
    await act(id, {action: 'enable'}).expect(200);
    await act(id, {action: 'delete', confirm: true}).expect(200);
    await request(app).get(`/automations/${id}`).set(as('u1')).expect(404);
    const kept = await pool.query('SELECT state FROM user_automations WHERE id=$1', [id]);
    expect(kept.rows[0].state).toBe('DELETED');
    await expect(pool.query('DELETE FROM user_automations WHERE id=$1', [id])).rejects.toThrow(/cannot be delete/);
  });

  test('retry and cancel move run state, and run records cannot be deleted', async () => {
    const id = await create('login');
    await act(id, {action: 'retry'}).expect(409);
    await act(id, {action: 'cancel', confirm: true}).expect(409);
    const runId = 'run-' + id.slice(0, 8);
    await pool.query(`INSERT INTO user_automation_runs(id,automation_id,user_id,status,origin) VALUES($1,$2,'u1','FAILED','TRIGGER')`, [runId, id]);
    expect((await request(app).get('/automations').set(as('u1'))).body.automations.find(a => a.id === id).status).toBe('Failed');
    const retried = await act(id, {action: 'retry'}).expect(200);
    expect(retried.body.automation.status).toBe('Pending');
    await act(id, {action: 'retry'}).expect(409);
    await act(id, {action: 'cancel', confirm: true}).expect(200);
    expect((await request(app).get(`/automations/${id}`).set(as('u1'))).body.runs.map(r => r.status)).toEqual(['CANCELLED', 'FAILED']);
    await expect(pool.query('DELETE FROM user_automation_runs WHERE id=$1', [runId])).rejects.toThrow(/cannot be delete/);
  });

  test('high-risk changes need a different, permitted approver', async () => {
    const id = await create('recovery');
    await act(id, {action: 'edit', title: 'x', detail: ''}).expect(400);
    const sent = await act(id, {action: 'edit', title: 'Recovery review', detail: 'Edited'}).expect(200);
    expect(sent.body.outcome).toBe('PENDING_APPROVAL');
    expect((await request(app).get(`/automations/${id}`).set(as('u1'))).body.automation.title).toBe('Recovery Completed');
    await act(id, {action: 'edit', title: 'Another', detail: ''}).expect(409);
    const approvalId = sent.body.approvalId;
    const decide = (user, role, body = {decision: 'APPROVE'}) => request(app).post(`/automation-approvals/${approvalId}/decision`).set(as(user, role)).send(body);
    await request(app).get('/automation-approvals').set(as('u1')).expect(403);
    await decide('u1', 'user').expect(403);
    await decide('stf', 'STAFF').expect(403);
    await request(app).get('/automation-approvals').set(as('adm', 'ADMIN')).expect(200);
    const done = await decide('adm', 'ADMIN').expect(200);
    expect(done.body.status).toBe('APPROVED');
    expect((await request(app).get(`/automations/${id}`).set(as('u1'))).body.automation.title).toBe('Recovery review');
    await decide('adm2', 'ADMIN').expect(409);
  });

  test('a requester who is also an administrator cannot approve their own change; staff need the permission', async () => {
    await pool.query(`INSERT INTO users(id,role) VALUES('adm-owner','ADMIN') ON CONFLICT DO NOTHING`);
    const id = await create('backup', 'adm-owner');
    const sent = await act(id, {action: 'revoke-sessions'}, 'adm-owner').expect(200);
    const decide = (user, role) => request(app).post(`/automation-approvals/${sent.body.approvalId}/decision`).set(as(user, role)).send({decision: 'APPROVE'});
    expect((await decide('adm-owner', 'ADMIN').expect(403)).body.code).toBe('SELF_APPROVAL');
    await decide('stf', 'STAFF').expect(403);
    await decide('stf-ok', 'STAFF').expect(200);
    const revoked = await pool.query(`SELECT COUNT(*)::int n FROM auth_sessions WHERE "userId"='adm-owner' AND revoked_at IS NOT NULL`);
    expect(revoked.rows[0].n).toBe(0);
  });

  test('approved session revocation only affects the requesting user', async () => {
    const id = await create('sim');
    const sent = await act(id, {action: 'revoke-sessions'}).expect(200);
    await request(app).post(`/automation-approvals/${sent.body.approvalId}/decision`).set(as('adm', 'ADMIN')).send({decision: 'APPROVE'}).expect(200);
    expect((await pool.query(`SELECT COUNT(*)::int n FROM auth_sessions WHERE "userId"='u1' AND revoked_at IS NOT NULL`)).rows[0].n).toBe(2);
    expect((await pool.query(`SELECT COUNT(*)::int n FROM auth_sessions WHERE "userId"='u2' AND revoked_at IS NOT NULL`)).rows[0].n).toBe(0);
  });

  test('unsupported actions are refused honestly and every attempt is audited append-only', async () => {
    const id = await create('theft', 'u2');
    const refused = await act(id, {action: 'notify-contacts'}, 'u2').expect(501);
    expect(refused.body.code).toBe('UNAVAILABLE');
    await act(id, {action: 'pause'}, 'u2').expect(400);
    const trail = (await request(app).get(`/automations/${id}`).set(as('u2'))).body.audit;
    expect(trail.map(t => `${t.action}:${t.outcome}`)).toEqual(expect.arrayContaining(['create:SUCCESS', 'notify-contacts:UNAVAILABLE', 'pause:DENIED']));
    await expect(pool.query('UPDATE user_automation_audit SET outcome=$1', ['SUCCESS'])).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM user_automation_audit')).rejects.toThrow(/append-only/);
    await expect(pool.query('TRUNCATE user_automation_audit')).rejects.toThrow(/append-only/);
  });

  test('notification settings and escalation persist', async () => {
    const id = await create('sim', 'u2').catch(() => null);
    const target = id || (await request(app).get('/automations').set(as('u2'))).body.automations.find(a => a.kind === 'sim').id;
    await act(target, {action: 'notifications', notifyEmail: true}, 'u2').expect(400);
    await act(target, {action: 'notifications', notifyEmail: true, notifyPush: false}, 'u2').expect(200);
    expect((await request(app).get(`/automations/${target}`).set(as('u2'))).body.automation.settings).toEqual({notifyEmail: true, notifyPush: false});
    await act(target, {action: 'escalate', confirm: true}, 'u2').expect(200);
    const list = await request(app).get('/automation-approvals').set(as('adm', 'ADMIN')).expect(200);
    expect(list.body.escalated.map(e => e.id)).toContain(target);
  });

  test('execution trends count a run as successful only when its handler confirmed it', async () => {
    const user = 'trend-user';
    await pool.query(`INSERT INTO users(id,role) VALUES($1,'user')`, [user]);
    const id = await create('backup', user);
    const run = (status, extra = '') => pool.query(`INSERT INTO user_automation_runs(id,automation_id,user_id,status,origin,completed_at${extra ? ',handler,confirmed_at' : ''}) VALUES($1,$2,$3,$4,'TRIGGER',${['EXECUTED', 'FAILED', 'CANCELLED'].includes(status) ? 'NOW()' : 'NULL'}${extra ? ",'BACKUP_RETRY',NOW()" : ''})`, [require('crypto').randomUUID(), id, user, status]);
    await run('EXECUTED', 'confirmed');
    await run('FAILED'); await run('PENDING'); await run('RUNNING'); await run('CANCELLED');
    // Marking a run executed without a handler confirmation is refused by the database itself.
    await expect(run('EXECUTED')).rejects.toThrow(/user_automation_runs_executed_confirmed/);

    const trends = (await request(app).get('/automation-trends?days=7').set(as(user)).expect(200)).body;
    expect(trends.series).toHaveLength(7);
    expect(trends.totals).toEqual({confirmed: 1, failed: 1, cancelled: 1, inFlight: 2, unverified: 0});
    expect(trends.successRate).toBe(50);
    const other = (await request(app).get('/automation-trends?days=30').set(as('u2')).expect(200)).body;
    expect(other.series).toHaveLength(30);
    expect(other.totals.confirmed).toBe(0);
    expect((await request(app).get('/automation-trends?days=5').set(as(user)).expect(200)).body.days).toBe(7);
  });
});
