'use strict';
/**
 * ANDROID_DEVICE_OWNER_LOCK end to end through the real R7 HTTP routes, the real policy, eligibility, outbox, evidence verification and status mapping,
 * on a throwaway PostgreSQL database built from the real migrations. Only two boundaries are replaced:
 *   - the R6 signature check (a fake that names the device and whether the request came from the approved agent app alone; R6 is proven by its own suites);
 *   - Firebase (a fake push service; no network).
 * Needs ADMIN_WORKSPACE_TEST_DATABASE_URL (a role that may CREATE DATABASE); skipped otherwise.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const {Pool} = require('pg');
const {createR7, createStepUpResolver} = require('../src/r7/router.cjs');
const {createWakeOutbox} = require('../src/r7/wake-outbox.cjs');
const {receiptHash} = require('./helpers/r7-receipt');

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;
const LOCK = 'ANDROID_DEVICE_OWNER_LOCK';

suite('R7 Android Device Owner lock delivery', () => {
  let admin; let pool; let dbName; let app; let push; let outbox; let appId;
  const uuid = () => crypto.randomUUID();
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0];

  // ---- fixtures
  async function owner({mfa = true} = {}) {
    const id = `u-${uuid().slice(0, 8)}`; const sid = `s-${id}`;
    await pool.query(`INSERT INTO auth_sessions(id,"userId",last_step_up_at,mfa_verified_at) VALUES($1,$2,NOW(),$3)`, [sid, id, mfa ? new Date() : null]);
    return {id, headers: {'x-user': id, 'x-session': sid}};
  }
  /** An enrolled Android device: active R6 key from the approved app, verified R7 trust and (by default) a fresh DEVICE_OWNER report from that key. */
  async function device(user, {mode = 'DEVICE_OWNER', adminActive = true, report = true, application = appId, reportedAgo = '0 seconds'} = {}) {
    const id = `d-${uuid().slice(0, 8)}`;
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,'Pixel')`, [id, user.id]);
    const key = (await pool.query(`INSERT INTO r6_device_keys(user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash,application_id)
      VALUES($1,$2,'android','pem',$3,$4,$5) RETURNING id::text`, [user.id, id, crypto.randomBytes(16).toString('hex'), 'a'.repeat(64), application])).rows[0].id;
    await pool.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES($1,$2,'verified',$3,NOW(),NOW(),0)`, [id, user.id, key]);
    if (report) {
      await pool.query(`INSERT INTO r7.agent_management_state(device_id,management_mode,admin_active,device_secure,api_level,verified_key_id,observed_at,reported_at)
        VALUES($1,$2,$3,TRUE,34,$4,NOW(),NOW()-$5::interval)`, [id, mode, adminActive, key, reportedAgo]);
    }
    return {id, key, agent: {'x-test-device': id, 'x-test-key': key, 'x-agent-app': '1'}};
  }
  const queue = (user, dev, action = LOCK, extra = {}) =>
    request(app).post(`/r7/devices/${dev.id}/commands`).set(user.headers).set('Idempotency-Key', uuid()).set(extra).send({action});
  const pull = (dev, headers = dev.agent) => request(app).post('/r7/agent/commands/pull').set(headers).send({});
  const ack = (dev, id, outcome = 'executed', resultCode = null, headers = dev.agent) =>
    request(app).post(`/r7/agent/commands/${id}/ack`).set(headers).send({receiptHash: receiptHash(id, outcome, resultCode), outcome, ...(resultCode ? {resultCode} : {})});
  const evidence = (extra = {}) => ({method: 'DevicePolicyManager.lockNow', managementMode: 'DEVICE_OWNER', adminActive: true, deviceSecure: true, deviceLockedAfter: true, observedAt: new Date().toISOString(), ...extra});
  /** Sends evidence the way the agent does: naming the command and echoing the nonce it was delivered with (bind: false sends `ev` exactly as given). */
  const result = (dev, id, ev = evidence(), {bind = true, headers = dev.agent} = {}) => ({
    expect: async (code) => {
      const nonce = (await one('SELECT nonce FROM r7.commands WHERE id=$1', [id]))?.nonce;
      return request(app).post(`/r7/agent/commands/${id}/result`).set(headers).send({evidence: bind ? {commandId: id, ...(nonce ? {nonce} : {}), ...ev} : ev}).expect(code);
    },
  });
  /** A new hardware key replaces the device's key (re-enrollment): the old one is revoked and trust follows the new one. */
  async function rotateKey(user, dev) {
    await pool.query(`UPDATE r6_device_keys SET status='revoked' WHERE device_id=$1`, [dev.id]);
    const key = (await pool.query(`INSERT INTO r6_device_keys(user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash,application_id)
      VALUES($1,$2,'android','pem',$3,$4,$5) RETURNING id::text`, [user.id, dev.id, crypto.randomBytes(16).toString('hex'), 'a'.repeat(64), appId])).rows[0].id;
    await pool.query('UPDATE r7.device_trust SET r6_key_id=$2 WHERE device_id=$1', [dev.id, key]);
    return {...dev, key, agent: {...dev.agent, 'x-test-key': key}};
  }
  const resultCount = async (id) => (await pool.query('SELECT 1 FROM r7.command_results WHERE command_id=$1', [id])).rowCount;
  const status = async (user, id) => (await request(app).get(`/r7/commands/${id}`).set(user.headers).expect(200)).body;
  const audits = async (objectId) => (await pool.query('SELECT event_type FROM r7.audit_chain WHERE object_id=$1 ORDER BY id', [objectId])).rows.map(r => r.event_type);

  beforeAll(async () => {
    admin = new Pool({connectionString: baseUrl, max: 1});
    dbName = `r7_android_lock_${crypto.randomBytes(5).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(baseUrl); url.pathname = `/${dbName}`;
    pool = new Pool({connectionString: url.toString(), max: 8});
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL)`);
    await pool.query(`CREATE TABLE auth_sessions(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, revoked_at TIMESTAMP, last_step_up_at TIMESTAMPTZ, mfa_verified_at TIMESTAMPTZ)`);
    await pool.query(`CREATE TABLE patps_management_enrollments(device_id TEXT, status TEXT)`);
    for (const file of ['20261123_r6_device_attestation.sql', '20261124_r7_zero_trust.sql', '20261207_r7_command_results.sql', '20261208_r6_agent_applications.sql', '20261210_r7_android_lock_delivery.sql']) {
      await pool.query(fs.readFileSync(path.join(__dirname, '../db/migrations', file), 'utf8'));
    }
    appId = (await pool.query(`INSERT INTO r6_agent_applications(platform,package_name,cert_digests) VALUES('android','com.isavecloud.agent',ARRAY[$1]) RETURNING id`, ['b'.repeat(64)])).rows[0].id;

    push = {enabled: () => true, registerToken: jest.fn(), wakeDevice: jest.fn(async () => 1), wakeDeviceResult: jest.fn(async () => ({configured: true, tokens: 1, sent: 1, transient: false}))};
    outbox = createWakeOutbox({pool, push, log: {warn: () => {}}});
    outbox.kick = jest.fn(); // passes are run explicitly below
    const authenticate = (req, _res, next) => { req.user = {id: req.headers['x-user']}; req.auth = {userId: req.headers['x-user'], sessionId: req.headers['x-session']}; next(); };
    // The faked signing boundary: "this request was signed by <device>'s registered key <key>"; x-agent-app = device-key-only request from the approved app.
    const fakeDeviceKey = (req, res, next) => {
      const deviceId = req.headers['x-test-device'];
      if (!deviceId) return res.status(401).json({code: 'DEVICE_IDENTITY_REQUIRED'});
      req.verifiedDevice = {deviceId, keyId: req.headers['x-test-key']};
      req.auth = {deviceAuthenticated: req.headers['x-agent-app'] === '1', deviceId};
      return next();
    };
    app = express();
    app.use('/r7', createR7({pool, requireUser: authenticate, requireSignedAgent: fakeDeviceKey, requireDeviceAgent: fakeDeviceKey, resolveStepUp: createStepUpResolver(pool),
      rateLimit: (_q, _s, n) => n(), requireStaff: (_q, res) => res.status(403).end(), getCurrentDeviceId: (req) => String(req.headers['x-current-device-id'] || ''), push, wakeOutbox: outbox}));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({code: err.code, message: err.message}));
  }, 120000);
  afterAll(async () => { await pool?.end(); await admin?.query(`DROP DATABASE IF EXISTS ${dbName}`); await admin?.end(); }, 120000);
  beforeEach(() => jest.clearAllMocks());

  test('the full path: queued with its wake-up, woken, delivered, acknowledged, verified and shown as confirmed', async () => {
    const user = await owner(); const dev = await device(user);
    const queued = await queue(user, dev).expect(202);
    const id = queued.body.id;
    expect(outbox.kick).toHaveBeenCalled();
    expect(await one('SELECT state FROM r7.command_wake_outbox WHERE command_id=$1', [id])).toEqual({state: 'pending'});
    expect((await status(user, id)).state).toBe('queued');

    expect(await outbox.runOnce()).toEqual({sent: 1, skipped: 0, failed: 0, retry: 0});
    expect(push.wakeDeviceResult).toHaveBeenCalledWith(user.id, dev.id, 'COMMAND');
    expect((await status(user, id)).state).toBe('delivery_pending');

    const pulled = (await pull(dev).expect(200)).body.commands;
    expect(pulled.map(c => [c.id, c.action])).toEqual([[id, LOCK]]);
    expect((await status(user, id)).state).toBe('delivered');

    await ack(dev, id).expect(200);
    const acked = await status(user, id);
    expect(acked.state).toBe('acknowledged'); // a receipt is not proof of a lock

    expect((await result(dev, id).expect(200)).body).toEqual({outcome: 'verified', reasons: []});
    const done = await status(user, id);
    expect(done.state).toBe('execution_confirmed');
    expect(done.verifiedAt).toBeTruthy();
    expect(await audits(id)).toEqual(['COMMAND_QUEUED', 'COMMAND_ACKNOWLEDGED', 'COMMAND_RESULT_VERIFIED']);
  });

  test.each([
    ['no management report from the device', {report: false}, 409, 'DEVICE_OWNER_STATE_UNKNOWN'],
    ['the agent is only a device admin', {mode: 'DEVICE_ADMIN'}, 409, 'DEVICE_OWNER_REQUIRED'],
    ['the admin is not active', {adminActive: false}, 409, 'DEVICE_OWNER_REQUIRED'],
    ['the report is older than a day', {reportedAgo: '25 hours'}, 409, 'DEVICE_OWNER_STATE_STALE'],
    ['the key was not made by an approved agent app', {application: null}, 409, 'AGENT_APPLICATION_NOT_APPROVED'],
  ])('refused, audited, and nothing queued when %s', async (_label, options, code, expected) => {
    const user = await owner(); const dev = await device(user, options);
    const res = await queue(user, dev).expect(code);
    expect(res.body.code).toBe(expected);
    expect((await pool.query('SELECT 1 FROM r7.commands WHERE device_id=$1', [dev.id])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM r7.command_wake_outbox WHERE device_id=$1', [dev.id])).rowCount).toBe(0);
    expect(await audits(dev.id)).toEqual(['COMMAND_DENIED']);
  });

  test('a revoked agent application stops new locks at once', async () => {
    const user = await owner(); const dev = await device(user);
    const app2 = (await pool.query(`INSERT INTO r6_agent_applications(platform,package_name,cert_digests,status) VALUES('android',$1,ARRAY[$2],'revoked') RETURNING id`, [`com.example.a${uuid().slice(0, 6)}`, 'c'.repeat(64)])).rows[0].id;
    await pool.query('UPDATE r6_device_keys SET application_id=$2 WHERE device_id=$1', [dev.id, app2]);
    expect((await queue(user, dev).expect(409)).body.code).toBe('AGENT_APPLICATION_NOT_APPROVED');
  });

  test('a report signed by an older key does not count', async () => {
    const user = await owner(); const dev = await device(user);
    await pool.query(`UPDATE r7.agent_management_state SET verified_key_id='old-key' WHERE device_id=$1`, [dev.id]);
    expect((await queue(user, dev).expect(409)).body.code).toBe('DEVICE_OWNER_STATE_UNKNOWN');
  });

  test('another management provider in charge of the device wins', async () => {
    const user = await owner(); const dev = await device(user);
    await pool.query(`INSERT INTO patps_management_enrollments(device_id,status) VALUES($1,'VERIFIED')`, [dev.id]);
    expect((await queue(user, dev).expect(409)).body.code).toBe('CONFLICTING_MANAGEMENT_PROVIDER');
  });

  test('the existing owner rules still apply: MFA step-up, same device, and LOCK_DEVICE stays with Tenant MDM', async () => {
    const noMfa = await owner({mfa: false}); const d1 = await device(noMfa);
    expect((await queue(noMfa, d1).expect(403)).body.code).toBe('MFA_STEP_UP_REQUIRED');
    const user = await owner(); const d2 = await device(user);
    expect((await queue(user, d2, LOCK, {'x-current-device-id': d2.id}).expect(403)).body.code).toBe('SAME_DEVICE_RESTRICTED');
    expect((await queue(user, d2, 'LOCK_DEVICE').expect(410)).body.code).toBe('MDM_COMMAND_REQUIRED');
    const stranger = await owner();
    expect((await queue(stranger, d2).expect(403)).body.code).toBe('OWNER_REQUIRED');
  });

  test('the lock is delivered only to the approved agent app, once, and never to a previous owner', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    // A session-signed app (not the device-key-only agent) never receives it.
    expect((await pull(dev, {...dev.agent, 'x-agent-app': '0'}).expect(200)).body.commands).toEqual([]);
    expect((await pull(dev).expect(200)).body.commands).toHaveLength(1);
    expect((await pull(dev).expect(200)).body.commands).toEqual([]); // leased: a duplicate push or pull does not deliver it twice

    const other = await device(user);
    const id2 = (await queue(user, other).expect(202)).body.id;
    const buyer = await owner();
    await pool.query('UPDATE r7.device_trust SET owner_id=$2 WHERE device_id=$1', [other.id, buyer.id]);
    expect((await pull(other).expect(200)).body.commands).toEqual([]);
    const s = await status(user, id2);
    expect([s.state, s.failureCode]).toEqual(['cancelled', 'OWNER_CHANGED']);
    expect(id).toBeTruthy();
  });

  test('evidence that does not show a Device Owner lock with a secure credential is not confirmed', async () => {
    const user = await owner();
    for (const [bad, reason] of [[{managementMode: 'DEVICE_ADMIN'}, /Device Owner/], [{deviceSecure: false}, /no secure lock credential/], [{observedAt: new Date(Date.now() - 10 * 60000).toISOString()}, /before the command was acknowledged/]]) {
      const dev = await device(user);
      const id = (await queue(user, dev).expect(202)).body.id;
      await pull(dev).expect(200); await ack(dev, id).expect(200);
      const out = (await result(dev, id, evidence(bad)).expect(200)).body;
      expect(out.outcome).toBe('not_verified');
      expect(out.reasons.join(' ')).toMatch(reason);
      const s = await status(user, id);
      expect([s.state, s.failureCode]).toEqual(['failed', 'EVIDENCE_NOT_VERIFIED']);
      expect(s.evidenceReasons.join(' ')).toMatch(reason);
    }
  });

  test('a retried result with the same evidence is accepted once; different evidence is refused', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pull(dev).expect(200); await ack(dev, id).expect(200);
    const ev = evidence();
    await result(dev, id, ev).expect(200);
    expect((await result(dev, id, ev).expect(200)).body.outcome).toBe('verified');
    expect((await result(dev, id, evidence({deviceLockedAfter: false})).expect(409)).body.code).toBe('RESULT_CONFLICT');
  });

  test('a device that locked and then lost the network can still report: late acknowledgment and stored evidence are accepted', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pull(dev).expect(200);
    const observed = new Date(Date.now() - 10 * 60000).toISOString(); // Android's answer, stored in the device journal 10 minutes ago
    // Lease and command expiry have both passed while the phone was offline.
    await pool.query(`UPDATE r7.commands SET created_at=now()-interval '11 minutes', leased_at=now()-interval '10 minutes', lease_until=now()-interval '9 minutes', expires_at=now()-interval '5 minutes' WHERE id=$1`, [id]);
    expect((await pull(dev).expect(200)).body.commands).toEqual([]); // never handed out again
    expect((await status(user, id)).state).toBe('delivered'); // collected, waiting for the report, not "expired"
    await ack(dev, id).expect(200);
    await pool.query(`UPDATE r7.commands SET acknowledged_at=$2 WHERE id=$1`, [id, new Date(Date.parse(observed) + 3000)]);
    expect((await result(dev, id, evidence({observedAt: observed})).expect(200)).body.outcome).toBe('verified');
    expect((await status(user, id)).state).toBe('execution_confirmed');
  });

  test('the late-report window is one day', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pull(dev).expect(200);
    await pool.query(`UPDATE r7.commands SET leased_at=now()-interval '25 hours', expires_at=now()-interval '25 hours' WHERE id=$1`, [id]);
    expect((await ack(dev, id).expect(409)).body.code).toBe('COMMAND_NOT_ACTIVE');
    await pull(dev).expect(200); // the sweep closes it
    const s = await status(user, id);
    expect([s.state, s.failureCode]).toEqual(['expired', 'DEVICE_DID_NOT_REPORT']);

    const d2 = await device(user); const id2 = (await queue(user, d2).expect(202)).body.id;
    await pull(d2).expect(200); await ack(d2, id2).expect(200);
    await pool.query(`UPDATE r7.commands SET acknowledged_at=now()-interval '25 hours' WHERE id=$1`, [id2]);
    const out = (await result(d2, id2, evidence({observedAt: new Date(Date.now() - 25 * 3600000).toISOString()})).expect(200)).body;
    expect(out.outcome).toBe('not_verified');
    expect(out.reasons.join(' ')).toMatch(/too late/);
  });

  test('a device that reports it could not lock is shown as failed, never confirmed', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pull(dev).expect(200);
    await ack(dev, id, 'failed', 'NOT_DEVICE_OWNER').expect(200);
    const s = await status(user, id);
    expect([s.state, s.failureCode]).toEqual(['failed', 'NOT_DEVICE_OWNER']);
  });

  test('lock evidence cannot verify any other command', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev, 'REQUEST_LOCATION').expect(202)).body.id;
    await pull(dev).expect(200); await ack(dev, id).expect(200);
    expect((await result(dev, id).expect(409)).body.code).toBe('RESULT_NOT_APPLICABLE');
  });

  test('wake-up outbox: transient failures retry with backoff, then the row ends honestly', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    push.wakeDeviceResult.mockResolvedValueOnce({configured: true, tokens: 1, sent: 0, transient: true});
    expect((await outbox.runOnce()).retry).toBe(1);
    const row = await one('SELECT state, attempts, last_error_code, available_at > now() AS later FROM r7.command_wake_outbox WHERE command_id=$1', [id]);
    expect(row).toEqual({state: 'pending', attempts: 1, last_error_code: 'PUSH_TRANSIENT', later: true});
    expect((await outbox.runOnce()).retry).toBe(0); // not due yet
    await pool.query('UPDATE r7.command_wake_outbox SET available_at=now() WHERE command_id=$1', [id]);
    expect((await outbox.runOnce()).sent).toBe(1);
    expect(await one('SELECT state, attempts FROM r7.command_wake_outbox WHERE command_id=$1', [id])).toEqual({state: 'sent', attempts: 2});
  });

  test('wake-up outbox: no token, Firebase off, a collected or expired command, and a crashed lease', async () => {
    const user = await owner();
    const cases = [
      [{configured: true, tokens: 0, sent: 0, transient: false}, 'skipped', 'NO_PUSH_TOKEN'],
      [{configured: false, tokens: 0, sent: 0, transient: false}, 'skipped', 'PUSH_NOT_CONFIGURED'],
      [{configured: true, tokens: 1, sent: 0, transient: false}, 'failed', 'PUSH_TOKEN_REJECTED'],
    ];
    for (const [answer, state, code] of cases) {
      const dev = await device(user); const id = (await queue(user, dev).expect(202)).body.id;
      push.wakeDeviceResult.mockResolvedValueOnce(answer);
      await outbox.runOnce();
      expect(await one('SELECT state, last_error_code FROM r7.command_wake_outbox WHERE command_id=$1', [id])).toEqual({state, last_error_code: code});
    }
    const collected = await device(user); const c1 = (await queue(user, collected).expect(202)).body.id;
    await pull(collected).expect(200);
    const expired = await device(user); const c2 = (await queue(user, expired).expect(202)).body.id;
    await pool.query(`UPDATE r7.commands SET expires_at=now()-interval '1 second' WHERE id=$1`, [c2]);
    const crashed = await device(user); const c3 = (await queue(user, crashed).expect(202)).body.id;
    await pool.query(`UPDATE r7.command_wake_outbox SET state='leased', lease_until=now()-interval '1 second', attempts=1 WHERE command_id=$1`, [c3]);
    await outbox.runOnce();
    expect(await one('SELECT last_error_code FROM r7.command_wake_outbox WHERE command_id=$1', [c1])).toEqual({last_error_code: 'COMMAND_NOT_WAITING'});
    expect(await one('SELECT last_error_code FROM r7.command_wake_outbox WHERE command_id=$1', [c2])).toEqual({last_error_code: 'COMMAND_NOT_WAITING'});
    expect(await one('SELECT state FROM r7.command_wake_outbox WHERE command_id=$1', [c3])).toEqual({state: 'sent'});
    expect(push.wakeDeviceResult).not.toHaveBeenCalledWith(user.id, collected.id, 'COMMAND');
  });

  test('an offline device leaves the command waiting until it expires, then the owner sees it expired', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pool.query(`UPDATE r7.commands SET expires_at=now()-interval '1 second' WHERE id=$1`, [id]);
    const s = await status(user, id);
    expect([s.state, s.failureCode]).toEqual(['expired', 'DEVICE_DID_NOT_COLLECT']);
    expect((await pull(dev).expect(200)).body.commands).toEqual([]);
  });

  test('the signed management-state report is stored for the signing key and validated', async () => {
    const user = await owner(); const dev = await device(user, {report: false});
    const report = {managementMode: 'DEVICE_OWNER', adminActive: true, deviceSecure: true, apiLevel: 34, observedAt: new Date().toISOString()};
    expect((await request(app).post('/r7/agent/management-state').set(dev.agent).send({report}).expect(200)).body).toEqual({recorded: true, androidLockEligible: true});
    expect(await one('SELECT management_mode, verified_key_id FROM r7.agent_management_state WHERE device_id=$1', [dev.id])).toEqual({management_mode: 'DEVICE_OWNER', verified_key_id: dev.key});
    await queue(user, dev).expect(202);
    for (const bad of [{...report, managementMode: 'ROOT'}, {...report, extra: 1}, {...report, observedAt: '2020-01-01T00:00:00Z'}, {...report, apiLevel: 'x'}]) {
      expect((await request(app).post('/r7/agent/management-state').set(dev.agent).send({report: bad}).expect(400)).body.code).toBe('BAD_REPORT');
    }
    await request(app).post('/r7/agent/management-state').send({report}).expect(401);
  });

  test('the server, not the client, picks the lock provider from its own records', async () => {
    const {selectLockProvider} = require('../src/r7/android-lock.cjs');
    const user = await owner();
    const agentPhone = await device(user);
    expect(await selectLockProvider(pool, {deviceId: agentPhone.id, ownerId: user.id})).toEqual({provider: 'android_device_owner_agent', reason: null});
    const adminOnly = await device(user, {mode: 'DEVICE_ADMIN'});
    expect(await selectLockProvider(pool, {deviceId: adminOnly.id, ownerId: user.id})).toEqual({provider: 'tenant_mdm', reason: 'DEVICE_OWNER_REQUIRED'});
    const managed = await device(user);
    await pool.query(`INSERT INTO patps_management_enrollments(device_id,status) VALUES($1,'VERIFIED')`, [managed.id]);
    expect((await selectLockProvider(pool, {deviceId: managed.id, ownerId: user.id})).provider).toBe('tenant_mdm');
    expect(await selectLockProvider(pool, {deviceId: 'no-such-device', ownerId: user.id})).toEqual({provider: 'tenant_mdm', reason: 'NO_VERIFIED_AGENT'});
    const stranger = await owner();
    expect((await selectLockProvider(pool, {deviceId: agentPhone.id, ownerId: stranger.id})).provider).toBe('tenant_mdm');
    // Selecting is read-only: nothing queued, nothing audited.
    expect((await pool.query('SELECT 1 FROM r7.commands WHERE device_id=$1', [agentPhone.id])).rowCount).toBe(0);
    expect(await audits(agentPhone.id)).toEqual([]);
  });

  test('status is owner-only', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    const stranger = await owner();
    await request(app).get(`/r7/commands/${id}`).set(stranger.headers).expect(404);
    await request(app).get('/r7/commands/not-a-uuid').set(user.headers).expect(404);
  });

  // ---- the late-report rules: every acknowledgment and result is bound to the command, the device, the key and the owner it was issued for

  test('rule 1: only the key the command was delivered to can acknowledge it or report its result', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pull(dev).expect(200);
    expect(await one('SELECT delivered_key_id FROM r7.commands WHERE id=$1', [id])).toEqual({delivered_key_id: dev.key});
    const otherKey = {...dev.agent, 'x-test-key': 'some-other-key'};
    expect((await ack(dev, id, 'executed', null, otherKey).expect(409)).body.code).toBe('DEVICE_KEY_MISMATCH');
    await ack(dev, id).expect(200);
    expect((await result(dev, id, evidence(), {headers: otherKey}).expect(409)).body.code).toBe('DEVICE_KEY_MISMATCH');
    expect(await resultCount(id)).toBe(0);
    expect((await result(dev, id).expect(200)).body.outcome).toBe('verified');
  });

  test('rule 1: a lock is handed only to the device\'s current trusted key', async () => {
    const user = await owner(); const dev = await device(user);
    await queue(user, dev).expect(202);
    expect((await pull(dev, {...dev.agent, 'x-test-key': 'stale-key'}).expect(200)).body.commands).toEqual([]);
    expect((await pull(dev).expect(200)).body.commands).toHaveLength(1);
  });

  test('rule 3: evidence observed before the command was issued or collected is not confirmed', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pull(dev).expect(200); await ack(dev, id).expect(200);
    // Android's observation is 2 minutes old, the acknowledgment right after it, but the command was issued and collected only 1 minute ago.
    const observed = new Date(Date.now() - 120000);
    await pool.query(`UPDATE r7.commands SET created_at=now()-interval '1 minute', leased_at=now()-interval '1 minute', acknowledged_at=$2 WHERE id=$1`, [id, new Date(observed.getTime() + 5000)]);
    const out = (await result(dev, id, evidence({observedAt: observed.toISOString()})).expect(200)).body;
    expect(out.outcome).toBe('not_verified');
    expect(out.reasons.join(' ')).toMatch(/before the command was issued/);
    expect(out.reasons.join(' ')).toMatch(/before the phone collected the command/);
  });

  test('rule 4: the evidence must name this command and echo its one-time nonce', async () => {
    const user = await owner(); const dev = await device(user);
    const queued = (await queue(user, dev).expect(202)).body;
    expect(queued.nonce).toBeUndefined(); // the challenge goes to the device, never to the browser
    const id = queued.id;
    const delivered = (await pull(dev).expect(200)).body.commands[0];
    expect(delivered.nonce).toMatch(/^[a-f0-9]{64}$/);
    await ack(dev, id).expect(200);
    const other = await device(user); const otherId = (await queue(user, other).expect(202)).body.id;
    for (const ev of [evidence(), {...evidence(), commandId: id}, {...evidence(), commandId: id, nonce: 'f'.repeat(64)}, {...evidence(), commandId: otherId, nonce: delivered.nonce}]) {
      expect((await result(dev, id, ev, {bind: false}).expect(409)).body.code).toBe('EVIDENCE_NOT_BOUND');
    }
    expect(await resultCount(id)).toBe(0); // refused outright: nothing recorded, the genuine report still counts
    expect((await result(dev, id, {...evidence(), commandId: id, nonce: delivered.nonce}, {bind: false}).expect(200)).body.outcome).toBe('verified');
    expect(otherId).toBeTruthy();
  });

  test('rule 6: a transferred device cannot acknowledge, or report a result for, the previous owner\'s lock', async () => {
    const user = await owner(); const buyer = await owner();
    const d1 = await device(user); const id1 = (await queue(user, d1).expect(202)).body.id;
    await pull(d1).expect(200);
    await pool.query('UPDATE r7.device_trust SET owner_id=$2 WHERE device_id=$1', [d1.id, buyer.id]);
    expect((await ack(d1, id1).expect(409)).body.code).toBe('OWNER_CHANGED');

    const d2 = await device(user); const id2 = (await queue(user, d2).expect(202)).body.id;
    await pull(d2).expect(200); await ack(d2, id2).expect(200);
    await pool.query('UPDATE r7.device_trust SET owner_id=$2 WHERE device_id=$1', [d2.id, buyer.id]);
    expect((await result(d2, id2).expect(409)).body.code).toBe('OWNER_CHANGED');
    expect(await resultCount(id2)).toBe(0);
    expect((await status(user, id2)).state).not.toBe('execution_confirmed');
  });

  test('rule 6: a rotated or revoked key, or a device no longer verified, cannot produce a success', async () => {
    const user = await owner();
    const d1 = await device(user); const id1 = (await queue(user, d1).expect(202)).body.id;
    await pull(d1).expect(200); await ack(d1, id1).expect(200);
    const rotated = await rotateKey(user, d1);
    expect((await result(d1, id1).expect(409)).body.code).toBe('DEVICE_KEY_MISMATCH'); // old key: no longer current
    expect((await result(rotated, id1).expect(409)).body.code).toBe('DEVICE_KEY_MISMATCH'); // new key: never received this command

    const d2 = await device(user); const id2 = (await queue(user, d2).expect(202)).body.id;
    await pull(d2).expect(200); await ack(d2, id2).expect(200);
    await pool.query(`UPDATE r6_device_keys SET status='revoked' WHERE device_id=$1`, [d2.id]);
    expect((await result(d2, id2).expect(409)).body.code).toBe('DEVICE_KEY_MISMATCH');

    const d3 = await device(user); const id3 = (await queue(user, d3).expect(202)).body.id;
    await pull(d3).expect(200); await ack(d3, id3).expect(200);
    await pool.query(`UPDATE r7.device_trust SET state='revoked' WHERE device_id=$1`, [d3.id]);
    expect((await result(d3, id3).expect(409)).body.code).toBe('DEVICE_NOT_VERIFIED');
    for (const id of [id1, id2, id3]) expect(await resultCount(id)).toBe(0);
  });

  test('rule 1/6: after a key rotation, an already-delivered lock cannot be acknowledged by the old key or by the new one', async () => {
    const user = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pull(dev).expect(200); // delivered to the original key
    const rotated = await rotateKey(user, dev);
    expect((await ack(dev, id).expect(409)).body.code).toBe('DEVICE_KEY_MISMATCH'); // the delivered key is no longer current
    expect((await ack(dev, id, 'executed', null, rotated.agent).expect(409)).body.code).toBe('DEVICE_KEY_MISMATCH'); // the new key never received it
    expect(await one('SELECT state, acknowledged_at FROM r7.commands WHERE id=$1', [id])).toEqual({state: 'leased', acknowledged_at: null});
    expect((await pool.query('SELECT 1 FROM r7.command_receipts WHERE command_id=$1', [id])).rowCount).toBe(0);
    expect((await pull(rotated).expect(200)).body.commands).toEqual([]); // and it is not handed out again while its lease runs
    expect((await status(user, id)).state).not.toMatch(/acknowledged|execution_confirmed/);
  });

  test('rule 6/7: a cancelled command stays cancelled whatever arrives later', async () => {
    const user = await owner(); const buyer = await owner(); const dev = await device(user);
    const id = (await queue(user, dev).expect(202)).body.id;
    await pull(dev).expect(200);
    await pool.query('UPDATE r7.device_trust SET owner_id=$2 WHERE device_id=$1', [dev.id, buyer.id]);
    await pull(dev).expect(200); // the sweep cancels the previous owner's command
    await pool.query('UPDATE r7.device_trust SET owner_id=$2 WHERE device_id=$1', [dev.id, user.id]); // even if it comes back
    expect((await ack(dev, id).expect(409)).body.code).toBe('COMMAND_NOT_ACTIVE');
    expect((await result(dev, id).expect(409)).body.code).toBe('COMMAND_NOT_ACKNOWLEDGED');
    expect((await status(user, id)).state).toBe('cancelled');
  });
});
