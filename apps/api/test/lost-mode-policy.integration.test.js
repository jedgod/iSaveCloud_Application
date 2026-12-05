'use strict';
/**
 * Integrated Lost Mode policy end to end: the real migration (20261211_lost_mode_subscription_policy.sql), the real
 * Lost Mode routes and service, the real R7 queue, policy, eligibility and audit chain, on a throwaway PostgreSQL
 * database. Only the session lookup is replaced (requireAuth loads the users row the same way, without a JWT).
 * Needs ADMIN_WORKSPACE_TEST_DATABASE_URL (a role that may CREATE DATABASE); skipped otherwise.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;
const MIGRATION = path.join(__dirname, '../db/migrations/20261211_lost_mode_subscription_policy.sql');
const MILE_DEG_LAT = 1 / 69.0934;

suite('Integrated Lost Mode policy', () => {
  let admin; let pool; let dbName; let app; let appId;
  const uuid = () => crypto.randomUUID();
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
  const DAY = 86400000;

  async function account({plan = 'basic', status = 'active', trialStartedAgoDays = 1, trialDays = 15, mfa = true} = {}) {
    const id = `u-${uuid().slice(0, 8)}`;
    const started = new Date(Date.now() - trialStartedAgoDays * DAY);
    await pool.query(
      `INSERT INTO users(id, plan, plan_id, subscription_status, trial_start, trial_started_at, trial_end, trial_expires_at, card_on_file)
       VALUES($1,$2,$2,$3,$4,$4,$5,$5,$6)`,
      [id, plan, plan === 'free' ? 'trialing' : status, started, new Date(started.getTime() + trialDays * DAY), plan !== 'free'],
    );
    const sid = `s-${id}`;
    await pool.query(`INSERT INTO auth_sessions(id,"userId",last_step_up_at,mfa_verified_at) VALUES($1,$2,NOW(),$3)`, [sid, id, mfa ? new Date() : null]);
    return {id, sid, headers: {'x-user': id, 'x-session': sid}};
  }

  /** A registered device. agent: an enrolled Android Device Owner agent (R6 key + verified R7 trust + fresh DO report). */
  async function device(user, {agent = false, installationId = uuid(), createdAgoMinutes = 0, at = null, fixAgoMs = 30_000, accuracy = 10, source = 'gps'} = {}) {
    const id = `d-${uuid().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO devices(id,"userId",name,"createdAt",registration_metadata) VALUES($1,$2,'Device',NOW()-$3::interval,$4::jsonb)`,
      [id, user.id, `${createdAgoMinutes} minutes`, JSON.stringify({installationId})],
    );
    if (agent) {
      const key = (await pool.query(
        `INSERT INTO r6_device_keys(user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash,application_id)
         VALUES($1,$2,'android','pem',$3,$4,$5) RETURNING id::text`,
        [user.id, id, crypto.randomBytes(16).toString('hex'), 'a'.repeat(64), appId],
      )).rows[0].id;
      await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES($1,$2,'verified',$3,NOW(),NOW(),0)`, [id, user.id, key]);
      await pool.query(
        `INSERT INTO r7.agent_management_state(device_id,management_mode,admin_active,device_secure,api_level,verified_key_id,observed_at,reported_at)
         VALUES($1,'DEVICE_OWNER',TRUE,TRUE,34,$2,NOW(),NOW())`,
        [id, key],
      );
    }
    if (at != null) {
      await pool.query(
        `INSERT INTO device_locations(id,"userId","deviceId",lat,lng,accuracy,source,"recordedAt") VALUES($1,$2,$3,$4,-75,$5,$6,NOW()-$7::interval)`,
        [uuid(), user.id, id, 40 + at * MILE_DEG_LAT, accuracy, source, `${fixAgoMs} milliseconds`],
      );
    }
    return {id, installationId};
  }

  const here = (milesNorth = 0, extra = {}) => ({lat: 40 + milesNorth * MILE_DEG_LAT, lng: -75, accuracyM: 10, recordedAt: new Date().toISOString(), source: 'gps', ...extra});
  const authorize = (user, target, body) => request(app).post(`/api/devices/${target.id}/lost-mode/authorize`).set(user.headers).send(body);
  const activate = (user, target, body, key = uuid()) => request(app).post(`/api/devices/${target.id}/lost-mode/activate`).set(user.headers).set('Idempotency-Key', key).send(body);
  const statusOf = (user, target) => request(app).get(`/api/devices/${target.id}/lost-mode/status`).set(user.headers);
  const commandsFor = async (target) => (await pool.query('SELECT id, state FROM r7.commands WHERE device_id=$1', [target.id])).rows;
  const decisions = async (target) => (await pool.query('SELECT phase, decision, reasons, command_id FROM lost_mode_authorization_decisions WHERE target_device_id=$1 ORDER BY created_at', [target.id])).rows;

  beforeAll(async () => {
    admin = new Pool({connectionString: baseUrl, max: 1});
    dbName = `lost_mode_policy_test_${crypto.randomBytes(5).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(baseUrl); url.pathname = `/${dbName}`;
    pool = new Pool({connectionString: url.toString(), max: 10});
    // An idle client disconnected by the server (57P01) must not fail an unrelated test; query errors still fail (see v117).
    pool.on('error', () => {});
    // The application's own tables, reduced to the columns these routes read.
    await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY, plan TEXT, plan_id TEXT, subscription_status TEXT, trial_start TIMESTAMP, trial_end TIMESTAMP,
      trial_started_at TIMESTAMP, trial_expires_at TIMESTAMP DEFAULT (now() + interval '30 days'), card_on_file BOOLEAN DEFAULT false, revenuecat_customer_id TEXT,
      storage_limit_gb INTEGER DEFAULT 3, max_devices INTEGER, max_recovery_cases INTEGER DEFAULT 1, account_deleted_at TIMESTAMP, operations_suspended BOOLEAN DEFAULT false)`);
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      registration_metadata JSONB)`);
    await pool.query(`CREATE TABLE auth_sessions(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, revoked_at TIMESTAMP, last_step_up_at TIMESTAMPTZ, mfa_verified_at TIMESTAMPTZ)`);
    await pool.query(`CREATE TABLE device_locations(id TEXT PRIMARY KEY, "userId" TEXT, "deviceId" TEXT, lat DOUBLE PRECISION, lng DOUBLE PRECISION, accuracy DOUBLE PRECISION,
      source TEXT, "recordedAt" TIMESTAMP(3), suspicious BOOLEAN DEFAULT false)`);
    await pool.query(`CREATE TABLE device_identifier_registry(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "deviceId" TEXT NOT NULL, identifier_type TEXT NOT NULL, value_hash TEXT NOT NULL,
      UNIQUE(identifier_type, value_hash))`);
    await pool.query(`CREATE TABLE device_ownership_disputes(id TEXT PRIMARY KEY, "existingDeviceId" TEXT, status TEXT)`);
    await pool.query(`CREATE TABLE patps_management_enrollments(device_id TEXT, status TEXT)`);
    for (const file of ['20261123_r6_device_attestation.sql', '20261124_r7_zero_trust.sql', '20261207_r7_command_results.sql', '20261208_r6_agent_applications.sql', '20261210_r7_android_lock_delivery.sql']) {
      await pool.query(fs.readFileSync(path.join(__dirname, '../db/migrations', file), 'utf8'));
    }
    appId = (await pool.query(`INSERT INTO r6_agent_applications(platform,package_name,cert_digests) VALUES('android','com.isavecloud.agent',ARRAY[$1]) RETURNING id`, ['b'.repeat(64)])).rows[0].id;

    // Stand-in for requireAuth: the same users row, loaded per request (no JWT).
    const requireAuth = async (req, res, next) => {
      const user = (await pool.query('SELECT * FROM users WHERE id=$1', [req.headers['x-user']])).rows[0];
      if (!user) return res.status(401).end();
      req.user = user; req.auth = {userId: user.id, sessionId: req.headers['x-session']};
      return next();
    };
    const {createStepUpResolver} = require('../src/r7/router.cjs');
    const {createLostModeRouter} = require('../src/lost-mode/router.cjs');
    app = express();
    app.use(express.json());
    app.use('/api', createLostModeRouter({pool, requireAuth, resolveStepUp: createStepUpResolver(pool), requireRecentAuthentication: (_req, _res, next) => next()}));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({code: err.code, message: err.message}));
  }, 120000);
  afterAll(async () => { await pool?.end(); await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); await admin?.end(); }, 120000);

  describe('migration', () => {
    test('shortens every current trial to 15 days, moves only default limits, records history, and is idempotent', async () => {
      const ids = {old: `m-${uuid().slice(0, 6)}`, recent: `m-${uuid().slice(0, 6)}`, basic: `m-${uuid().slice(0, 6)}`, custom: `m-${uuid().slice(0, 6)}`, pro: `m-${uuid().slice(0, 6)}`};
      await pool.query(`INSERT INTO users(id,plan,plan_id,subscription_status,trial_started_at,trial_expires_at,storage_limit_gb,max_devices)
        VALUES ($1,'free','free','trialing',NOW()-interval '20 days',NOW()+interval '10 days',3,1),
               ($2,'free','free','trialing',NOW()-interval '3 days',NOW()+interval '27 days',3,1),
               ($3,'basic','basic','active',NULL,NULL,10,5),
               ($4,'basic','basic','active',NULL,NULL,10,4),
               ($5,'pro','pro','active',NULL,NULL,20,25)`, Object.values(ids));
      await pool.query(fs.readFileSync(MIGRATION, 'utf8'));
      await pool.query(fs.readFileSync(MIGRATION, 'utf8')); // second run changes nothing

      const row = (id) => one('SELECT trial_started_at, trial_expires_at, storage_limit_gb::float AS storage, max_devices, max_recovery_cases FROM users WHERE id=$1', [id]);
      const old = await row(ids.old);
      expect(old.trial_expires_at.getTime() - old.trial_started_at.getTime()).toBe(15 * DAY);
      expect(old.trial_expires_at.getTime()).toBeLessThan(Date.now()); // 20 days in: suspended now
      expect(old.storage).toBe(0.5);
      const recent = await row(ids.recent);
      expect(recent.trial_expires_at.getTime() - recent.trial_started_at.getTime()).toBe(15 * DAY);
      expect(await row(ids.basic)).toMatchObject({max_devices: 2, max_recovery_cases: 2});
      expect((await row(ids.custom)).max_devices).toBe(4); // set by staff: left alone
      expect(await row(ids.pro)).toMatchObject({max_devices: 3, max_recovery_cases: 3});
      const events = (await pool.query(`SELECT user_id FROM trial_lifecycle_events WHERE event_type='TRIAL_SHORTENED' AND user_id = ANY($1)`, [[ids.old, ids.recent]])).rows;
      expect(events).toHaveLength(2);
    });
  });

  describe('decisions', () => {
    test('desktop to a phone 20 miles away: approved, recorded and chained, nothing dispatched by authorize', async () => {
      const user = await account();
      const desktop = await device(user);
      const phone = await device(user, {agent: true, at: 20});
      const res = await authorize(user, phone, {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(res.body).toMatchObject({decision: 'APPROVED', requirements: [], proximity: {status: 'PASSED', thresholdMiles: 5}, capability: {provider: 'android_device_owner_agent'}});
      expect(await commandsFor(phone)).toEqual([]);
      expect(await decisions(phone)).toEqual([{phase: 'authorize', decision: 'APPROVED', reasons: [], command_id: null}]);
      expect(await one(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1`, [phone.id])).toEqual({event_type: 'LOST_MODE_AUTHORIZE_APPROVED'});
      const observation = await one('SELECT role, source, accuracy_m FROM device_location_observations WHERE user_id=$1', [user.id]);
      expect(observation).toEqual({role: 'LOST_MODE_INITIATOR', source: 'gps', accuracy_m: 10});
    });

    test('the same physical device under a second registration is blocked, even through activate', async () => {
      const user = await account();
      const phone = await device(user, {agent: true, at: 20});
      const duplicate = await device(user, {installationId: phone.installationId});
      const body = {initiatorDeviceId: duplicate.id, initiatorLocation: here(), confirm: true};
      const res = await authorize(user, phone, body).expect(200);
      expect(res.body.decision).toBe('BLOCKED');
      expect(res.body.reasons.map((r) => r.code)).toEqual(['SAME_PHYSICAL_DEVICE']);
      await activate(user, phone, body).expect(403);
      expect(await commandsFor(phone)).toEqual([]);
      const stored = await decisions(phone);
      expect(stored.map((d) => [d.phase, d.decision, d.reasons])).toEqual([['authorize', 'BLOCKED', ['SAME_PHYSICAL_DEVICE']], ['activate', 'BLOCKED', ['SAME_PHYSICAL_DEVICE']]]);
    });

    test('also blocked when the duplicate shares only the registration fingerprint', async () => {
      // (A shared IMEI or serial hash cannot be stored twice in device_identifier_registry; that match is covered by the unit tests.)
      const user = await account();
      const phone = await device(user, {agent: true, at: 20});
      const duplicate = await device(user);
      await pool.query(`UPDATE devices SET registration_metadata = registration_metadata || '{"deviceFingerprint":"fp-1"}'::jsonb WHERE id = ANY($1)`, [[phone.id, duplicate.id]]);
      const res = await authorize(user, phone, {initiatorDeviceId: duplicate.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(res.body.reasons.map((r) => r.code)).toEqual(['SAME_PHYSICAL_DEVICE']);
    });

    test('another account\'s device, or an initiator from another account, is blocked without revealing details', async () => {
      const owner = await account(); const stranger = await account();
      const phone = await device(owner, {agent: true, at: 20});
      const strangersDesktop = await device(stranger);
      const ownDesktop = await device(owner);
      const a = await authorize(stranger, phone, {initiatorDeviceId: strangersDesktop.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(a.body).toMatchObject({decision: 'BLOCKED', proximity: null, capability: null});
      expect(a.body.reasons.map((r) => r.code)).toEqual(['NOT_AUTHORIZED_FOR_TARGET']);
      const b = await authorize(owner, phone, {initiatorDeviceId: strangersDesktop.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(b.body.reasons.map((r) => r.code)).toEqual(['INITIATOR_DEVICE_NOT_AUTHORIZED']);
      const c = await authorize(owner, phone, {initiatorLocation: here(), confirm: true}).expect(200);
      expect(c.body.reasons.map((r) => r.code)).toEqual(['INITIATOR_DEVICE_REQUIRED']);
      expect(ownDesktop).toBeTruthy();
    });

    test('nearby theft: verification required, never refused; with a theft reason it dispatches through R7', async () => {
      const user = await account();
      const desktop = await device(user);
      const phone = await device(user, {agent: true, at: 0.01});
      const first = await activate(user, phone, {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true}).expect(428);
      expect(first.body).toMatchObject({decision: 'REQUIRES_VERIFICATION', requirements: ['THEFT_REASON'], dispatched: false, proximity: {status: 'WITHIN_THRESHOLD'}});
      expect(await commandsFor(phone)).toEqual([]);

      const queued = await activate(user, phone, {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true, theftReason: 'Grabbed from my table'}).expect(202);
      expect(queued.body).toMatchObject({decision: 'APPROVED', dispatched: true, lostModeActive: false, command: {state: 'QUEUED', provider: 'android_device_owner_agent'}});
      const [command] = await commandsFor(phone);
      expect(command).toEqual({id: queued.body.command.id, state: 'pending'});
      expect(await one('SELECT action FROM r7.commands WHERE id=$1', [command.id])).toEqual({action: 'ANDROID_DEVICE_OWNER_LOCK'});

      // The status follows the real command, not the request.
      expect((await statusOf(user, phone).expect(200)).body).toMatchObject({state: 'QUEUED', lostModeActive: false});
      await pool.query(`UPDATE r7.commands SET state='leased', leased_at=NOW() WHERE id=$1`, [command.id]);
      expect((await statusOf(user, phone)).body.state).toBe('DELIVERED');
      await pool.query(`UPDATE r7.commands SET state='acknowledged', acknowledged_at=NOW() WHERE id=$1`, [command.id]);
      expect((await statusOf(user, phone)).body).toMatchObject({state: 'EXECUTED', lostModeActive: false});
      const stored = await decisions(phone);
      expect(stored.map((d) => [d.decision, d.command_id])).toEqual([['REQUIRES_VERIFICATION', null], ['APPROVED', command.id]]);
    });

    test('activation re-checks at dispatch time: an expired MFA step-up stops it', async () => {
      const user = await account();
      const desktop = await device(user);
      const phone = await device(user, {agent: true, at: 20});
      const body = {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true};
      expect((await authorize(user, phone, body)).body.decision).toBe('APPROVED');
      await pool.query(`UPDATE auth_sessions SET mfa_verified_at=NOW()-interval '6 minutes', last_step_up_at=NOW()-interval '6 minutes' WHERE id=$1`, [user.sid]);
      const res = await activate(user, phone, {...body, authorized: true}).expect(428);
      expect(res.body.requirements).toEqual(['MFA_STEP_UP']);
      expect(await commandsFor(phone)).toEqual([]);
    });

    test('stale, IP-only or missing locations cannot satisfy the distance condition', async () => {
      const user = await account({plan: 'pro'}); // three devices below: within Pro's limit
      const desktop = await device(user);
      const offline = await device(user, {agent: true, at: 20, fixAgoMs: 2 * 3600_000});
      const stale = await authorize(user, offline, {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(stale.body).toMatchObject({decision: 'REQUIRES_VERIFICATION', requirements: ['THEFT_REASON'], proximity: {status: 'LOCATION_UNRELIABLE', targetLocation: {current: false}}});
      const phone = await device(user, {agent: true, at: 20});
      const ip = await authorize(user, phone, {initiatorDeviceId: desktop.id, initiatorLocation: here(0, {source: 'ip'}), confirm: true}).expect(200);
      expect(ip.body.proximity.status).toBe('LOCATION_UNRELIABLE');
      const none = await authorize(user, phone, {initiatorDeviceId: desktop.id, confirm: true}).expect(200);
      expect(none.body.requirements).toEqual(['THEFT_REASON']);
    });

    test('an expired Free trial suspends Lost Mode; a device beyond the plan limit is not managed', async () => {
      const expired = await account({plan: 'free', trialStartedAgoDays: 16});
      const desktop = await device(expired, {createdAgoMinutes: 10});
      const phone = await device(expired, {agent: true, at: 20});
      const res = await authorize(expired, phone, {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(res.body.reasons.map((r) => r.code)).toEqual(['SUBSCRIPTION_SUSPENDED']);

      const trial = await account({plan: 'free', trialStartedAgoDays: 2});
      const trialDesktop = await device(trial, {createdAgoMinutes: 10}); // the one device a Free trial tracks
      const second = await device(trial, {agent: true, at: 20});
      const r2 = await authorize(trial, second, {initiatorDeviceId: trialDesktop.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(r2.body.reasons.map((r) => r.code)).toEqual(['DEVICE_OUTSIDE_PLAN_LIMIT']);
    });

    test('a device with no agent or MDM enrollment is reported as unsupported, not as locked', async () => {
      const user = await account();
      const desktop = await device(user);
      const plain = await device(user, {at: 20});
      const res = await authorize(user, plain, {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(res.body.reasons.map((r) => r.code)).toEqual(['LOST_MODE_UNSUPPORTED_ON_TARGET']);
    });

    test('concurrent activations with one idempotency key queue exactly one command', async () => {
      const user = await account();
      const desktop = await device(user);
      const phone = await device(user, {agent: true, at: 20});
      const key = uuid();
      const body = {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true};
      const results = await Promise.all([1, 2, 3, 4].map(() => activate(user, phone, body, key)));
      expect(results.map((r) => r.status)).toEqual([202, 202, 202, 202]);
      expect(new Set(results.map((r) => r.body.command.id)).size).toBe(1);
      expect(await commandsFor(phone)).toHaveLength(1);
    });

    test('the older lock paths share the physical-device rule (same-device.js isBlockedSamePhysicalDevice)', async () => {
      const {isBlockedSamePhysicalDevice} = require('../src/lib/same-device');
      const user = await account(); const stranger = await account();
      const phone = await device(user);
      const duplicate = await device(user, {installationId: phone.installationId});
      const other = await device(user);
      const strangers = await device(stranger, {installationId: phone.installationId});
      const check = (current, commandType = 'REMOTE_LOCK') => isBlockedSamePhysicalDevice(pool, {commandType, currentDeviceId: current, targetDeviceId: phone.id});
      expect(await check(phone.id)).toBe(true);
      expect(await check(duplicate.id)).toBe(true);
      expect(await check(duplicate.id, 'LOST_MODE_ACTIVATE')).toBe(true);
      expect(await check(other.id)).toBe(false);
      expect(await check(strangers.id)).toBe(false); // someone else's record proves nothing about this handset
      expect(await check(duplicate.id, 'REQUEST_SYNC')).toBe(false);
      expect(await check('')).toBe(false);
    });

    test('decision records are append-only', async () => {
      const id = (await one('SELECT id FROM lost_mode_authorization_decisions LIMIT 1')).id;
      await expect(pool.query(`UPDATE lost_mode_authorization_decisions SET decision='APPROVED' WHERE id=$1`, [id])).rejects.toThrow(/append-only/);
      await expect(pool.query(`DELETE FROM lost_mode_authorization_decisions WHERE id=$1`, [id])).rejects.toThrow(/append-only/);
    });
  });

  describe('entitlements and proximity policy', () => {
    test('GET /subscriptions/entitlements reports the server-calculated plan, trial and Lost Mode entitlements', async () => {
      const user = await account({plan: 'free', trialStartedAgoDays: 5});
      const res = await request(app).get('/api/subscriptions/entitlements').set(user.headers).expect(200);
      expect(res.body).toMatchObject({
        plan: {id: 'free'},
        trial: {state: 'trialing', trialDays: 15, daysRemaining: 10},
        servicesSuspended: false,
        limits: {devices: 1, recoveryCases: 1, cloudBackupGb: 0},
        lostMode: {proximity: {thresholdMiles: 5, configurable: false}, desktopManagement: 'trial', samePhysicalDevicePrevention: 'always'},
      });
    });

    test('Basic cannot change the threshold; Pro can set 5 to 10 miles and the decision uses it', async () => {
      const basic = await account({plan: 'basic'});
      await request(app).put('/api/lost-mode/policy').set(basic.headers).send({thresholdMiles: 8}).expect(403);
      const pro = await account({plan: 'pro'});
      await request(app).put('/api/lost-mode/policy').set(pro.headers).send({thresholdMiles: 3}).expect(400);
      const set = await request(app).put('/api/lost-mode/policy').set(pro.headers).send({thresholdMiles: 8}).expect(200);
      expect(set.body.proximity).toMatchObject({thresholdMiles: 8, configurable: true, maxMiles: 10});
      const desktop = await device(pro);
      const phone = await device(pro, {agent: true, at: 7});
      const res = await authorize(pro, phone, {initiatorDeviceId: desktop.id, initiatorLocation: here(), confirm: true}).expect(200);
      expect(res.body).toMatchObject({decision: 'REQUIRES_VERIFICATION', proximity: {status: 'WITHIN_THRESHOLD', thresholdMiles: 8}});
      expect(await one(`SELECT event_type FROM r7.audit_chain WHERE event_type='LOST_MODE_POLICY_CHANGED' AND owner_id=$1`, [pro.id])).toBeTruthy();
    });
  });
});
