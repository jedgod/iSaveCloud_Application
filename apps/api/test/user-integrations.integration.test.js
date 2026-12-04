'use strict';

const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const crypto = require('crypto');
const {createUserIntegrationsRouter} = require('../src/routes/user-integrations');

const databaseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('user integrations on PostgreSQL', () => {
  let adminPool; let pool; let schema; let app;
  const as = id => ({'x-user': id});
  const list = async user => (await request(app).get('/automation-integrations').set(as(user)).expect(200)).body;
  const find = (body, id) => body.items.find(item => item.id === id);

  beforeAll(async () => {
    adminPool = new Pool({connectionString: databaseUrl, max: 1});
    schema = `user_integ_test_${crypto.randomBytes(6).toString('hex')}`;
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 3});
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT, email_verified BOOLEAN, phone_verified BOOLEAN)`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, type TEXT, model TEXT, platform TEXT, status TEXT, "lastSeenAt" TIMESTAMPTZ, "lastSyncAt" TIMESTAMPTZ,
      "remoteLockEnabled" BOOLEAN, "monitoringEnabled" BOOLEAN, "wipeProtectionEnabled" BOOLEAN, "factoryResetProtectionEnabled" BOOLEAN)`);
    await pool.query(`CREATE TABLE device_push_tokens(device_id TEXT, user_id TEXT, token TEXT, platform TEXT, updated_at TIMESTAMPTZ, last_wake_at TIMESTAMPTZ)`);
    await pool.query(`CREATE TABLE trusted_contacts(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, email TEXT, phone TEXT, "notifyOnRecovery" BOOLEAN)`);
    await pool.query(`INSERT INTO users VALUES('i1','alice@example.test',TRUE,FALSE),('i2','bob@example.test',FALSE,TRUE)`);
    await pool.query(`INSERT INTO devices VALUES
      ('d1','i1','Pixel','phone','Pixel 8','Android','ONLINE',NOW(),NOW()-INTERVAL '1 hour',TRUE,TRUE,TRUE,FALSE),
      ('d2','i1','Old iPad','tablet','iPad','iOS','OFFLINE',NOW()-INTERVAL '3 days',NULL,TRUE,TRUE,TRUE,TRUE),
      ('d3','i2','Bob phone','phone',NULL,NULL,'ONLINE',NOW(),NOW(),TRUE,TRUE,TRUE,TRUE)`);
    await pool.query(`INSERT INTO device_push_tokens VALUES('d1','i1','SECRET-TOKEN-VALUE','android',NOW(),NULL)`);
    await pool.query(`INSERT INTO trusted_contacts VALUES('c1','i1','Sister','sis@example.test',NULL,TRUE),('c2','i1','Friend',NULL,NULL,FALSE)`);
    app = express();
    app.use(express.json());
    app.use(createUserIntegrationsRouter(pool, (req, _res, next) => { req.user = {id: req.headers['x-user'], role: 'user'}; next(); }));
  });
  afterAll(async () => {
    await pool.end();
    await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
    await adminPool.end();
  });

  test('five groups; devices, notifications and contacts reflect the real account', async () => {
    const body = await list('i1');
    expect(body.groups.map(group => group.key)).toEqual(['cloud', 'devices', 'notifications', 'family', 'external']);
    expect(find(body, 'device:d1')).toMatchObject({status: 'connected', account: 'Registered to your account'});
    expect(find(body, 'device:d1').permissions).toEqual(expect.arrayContaining([{label: 'Remote lock', granted: true}, {label: 'Factory-reset protection', granted: false}]));
    expect(find(body, 'device:d2')).toMatchObject({status: 'attention', statusLabel: 'Not seen recently'});
    expect(find(body, 'device:d3')).toBeUndefined();
    expect(find(body, 'notify:email')).toMatchObject({status: 'connected', account: 'al•••@example.test'});
    expect(find(body, 'notify:sms')).toMatchObject({status: 'not_connected'});
    expect(find(body, 'notify:push')).toMatchObject({status: 'connected', account: '1 device registered'});
    expect(find(body, 'family:contacts')).toMatchObject({status: 'connected', account: '2 contacts'});
    expect(find(body, 'family:recovery')).toMatchObject({status: 'connected', account: '1 contact'});
    const other = await list('i2');
    expect(find(other, 'notify:email').status).toBe('attention');
    expect(find(other, 'notify:sms').status).toBe('connected');
    expect(find(other, 'notify:push').status).toBe('not_connected');
    expect(find(other, 'family:contacts').status).toBe('not_connected');
  });

  test('no secrets leave the server and nothing unavailable is shown as connected', async () => {
    const text = JSON.stringify(await list('i1'));
    expect(text).not.toContain('SECRET-TOKEN-VALUE');
    expect(text).not.toContain('alice@example.test');
    const body = await list('i1');
    for (const id of ['cloud:google-drive', 'cloud:dropbox', 'cloud:onedrive', 'external:webhooks', 'external:apis']) {
      expect(find(body, id)).toMatchObject({status: 'unavailable', canTest: false, canReconnect: false, canDisconnect: false});
    }
  });

  test('a test only reads state: it reports reachability, sends nothing and is audited', async () => {
    const test = (id, user = 'i1') => request(app).post('/automation-integrations/test').set(as(user)).send({id});
    const ok = (await test('device:d1').expect(200)).body;
    expect(ok).toMatchObject({ok: true, sentMessage: false, sentCommand: false});
    const stale = (await test('device:d2').expect(200)).body;
    expect(stale.ok).toBe(false);
    expect(stale.message).toMatch(/has not checked in/);
    expect((await test('notify:sms').expect(200)).body.ok).toBe(false);
    await test('cloud:dropbox').expect(409);
    await test('device:d3').expect(404);
    await test('nope').expect(404);
    const log = (await pool.query(`SELECT outcome FROM user_automation_audit WHERE user_id='i1' AND action='integration.test' ORDER BY created_at`)).rows.map(row => row.outcome);
    expect(log).toEqual(['SUCCESS', 'FAILED', 'FAILED']);
  });
});
