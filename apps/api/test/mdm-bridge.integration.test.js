'use strict';
/**
 * The platform side of the MDM bridge (src/routes/mdm-bridge.js): service authentication, replay protection, de-duplication, and the forward-only,
 * ownership-checked effects on recovery cases, Lost Mode sessions and device trust. Runs against the real development database.
 */
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const {pool} = require('../src/db');
const {createMdmBridgeRouter, expectedSignature} = require('../src/routes/mdm-bridge');

const SECRET = 'bridge-secret-'.padEnd(48, 'x');
const id = prefix => `${prefix}_${crypto.randomBytes(5).toString('hex')}`;

function buildApp() {
  const app = express();
  app.use(express.json({verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); }}));
  app.use('/api/internal/mdm', createMdmBridgeRouter({pool}));
  return app;
}

function signed(agent, body, over = {}) {
  const raw = JSON.stringify(body);
  const timestamp = over.timestamp ?? Date.now();
  const nonce = over.nonce ?? crypto.randomBytes(16).toString('hex');
  const signature = over.signature ?? expectedSignature(over.secret ?? SECRET, timestamp, nonce, Buffer.from(raw));
  return agent.post('/api/internal/mdm/events').set('content-type', 'application/json').set({'x-mdm-timestamp': String(timestamp), 'x-mdm-nonce': nonce, 'x-mdm-signature': signature}).send(raw);
}

describe('MDM bridge (platform side)', () => {
  const created = {users: [], devices: [], cases: []};
  let app;
  let userId;
  let otherUserId;
  let deviceId;
  let caseId;
  let hasPending = false; // the PENDING/STOPPING Lost Mode states come from migration 20261129000000, which a given database may not have applied yet
  const eventKey = () => `evt-${crypto.randomUUID()}`;

  beforeAll(async () => {
    process.env.MDM_SERVICE_SECRET = SECRET;
    app = buildApp();
    userId = id('mdmbridge_u');
    otherUserId = id('mdmbridge_o');
    for (const u of [userId, otherUserId]) {
      await pool.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [u, `${u}@test.invalid`]);
      created.users.push(u);
    }
    deviceId = id('mdmbridge_d');
    await pool.query(`INSERT INTO devices (id, "userId", name, type, "updatedAt") VALUES ($1,$2,'Bridge phone','phone', now())`, [deviceId, userId]);
    created.devices.push(deviceId);
    caseId = id('mdmbridge_c');
    await pool.query(`INSERT INTO recovery_cases (id, "userId", "deviceId", type) VALUES ($1,$2,$3,'MISSING')`, [caseId, userId, deviceId]);
    created.cases.push(caseId);
    const labels = (await pool.query(`SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'LostModeStatus'`)).rows.map(r => r.enumlabel);
    hasPending = labels.includes('PENDING');
    await pool.query(`INSERT INTO lost_mode_sessions (id, "userId", "deviceId", "recoveryCaseId", status, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())`, [id('mdmbridge_l'), userId, deviceId, caseId, hasPending ? 'PENDING' : 'ACTIVE']);
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM recovery_evidence WHERE "recoveryCaseId" = ANY($1)`, [created.cases]);
    await pool.query(`DELETE FROM lost_mode_sessions WHERE "recoveryCaseId" = ANY($1)`, [created.cases]);
    await pool.query(`DELETE FROM recovery_cases WHERE id = ANY($1)`, [created.cases]);
    await pool.query(`DELETE FROM devices WHERE id = ANY($1)`, [created.devices]);
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [created.users]);
    delete process.env.MDM_SERVICE_SECRET;
    await pool.end();
  });

  const result = (over = {}) => ({topic: 'recovery.command_result', payload: {dedupeKey: eventKey(), commandUuid: crypto.randomUUID(), commandType: 'EnableLostMode', status: 'ACKNOWLEDGED', legacyDeviceId: deviceId, userId, recoveryCaseId: caseId, occurredAt: new Date().toISOString(), ...over}});
  const sessionStatus = async () => (await pool.query(`SELECT status, "activatedAt", "stoppedAt" FROM lost_mode_sessions WHERE "recoveryCaseId"=$1`, [caseId])).rows[0];

  describe('service authentication', () => {
    test('refuses unsigned, wrongly signed, stale and malformed requests', async () => {
      const body = result();
      expect((await request(app).post('/api/internal/mdm/events').send(body)).status).toBe(401);
      expect((await signed(request(app), body, {secret: 'wrong-secret'.padEnd(48, 'y')})).status).toBe(401);
      expect((await signed(request(app), body, {timestamp: Date.now() - 6 * 60 * 1000})).status).toBe(401);
      expect((await signed(request(app), body, {timestamp: Date.now() + 6 * 60 * 1000})).status).toBe(401);
      expect((await signed(request(app), body, {nonce: 'not-hex'})).status).toBe(401);
      expect((await signed(request(app), body, {signature: 'a'.repeat(64)})).status).toBe(401);
      expect((await sessionStatus()).status).toBe(hasPending ? 'PENDING' : 'ACTIVE');
    });

    test('is closed (503) when no shared secret is configured, and rejects short secrets', async () => {
      const saved = process.env.MDM_SERVICE_SECRET;
      process.env.MDM_SERVICE_SECRET = 'short';
      expect((await signed(request(app), result())).status).toBe(503);
      delete process.env.MDM_SERVICE_SECRET;
      expect((await signed(request(app), result())).status).toBe(503);
      process.env.MDM_SERVICE_SECRET = saved;
    });

    test('a captured request cannot be replayed (nonce reuse), even within the time window', async () => {
      const body = result({commandType: 'DeviceLock', status: 'ACKNOWLEDGED'});
      const nonce = crypto.randomBytes(16).toString('hex');
      const timestamp = Date.now();
      expect((await signed(request(app), body, {nonce, timestamp})).status).toBe(200);
      const replay = await signed(request(app), body, {nonce, timestamp});
      expect(replay.status).toBe(401);
      expect(replay.body.code).toBe('REPLAYED');
    });

    test('rejects a body altered after signing', async () => {
      const raw = JSON.stringify(result());
      const timestamp = Date.now();
      const nonce = crypto.randomBytes(16).toString('hex');
      const signature = expectedSignature(SECRET, timestamp, nonce, Buffer.from(raw));
      const tampered = raw.replace('ACKNOWLEDGED', 'ERROR');
      const res = await request(app).post('/api/internal/mdm/events').set('content-type', 'application/json').set({'x-mdm-timestamp': String(timestamp), 'x-mdm-nonce': nonce, 'x-mdm-signature': signature}).send(tampered);
      expect(res.status).toBe(401);
    });
  });

  describe('Lost Mode follows the device, forward only', () => {
    // Needs the PENDING state; reports itself as not applicable (rather than failing) on a database without the lifecycle migration.
    const itPending = (name, fn) => test(name, async () => { if (!hasPending) { console.warn(`not applicable: ${name} (LostModeStatus.PENDING is not in this database)`); return; } await fn(); });
    itPending('a failure is recorded as evidence but does not activate Lost Mode', async () => {
      const res = await signed(request(app), result({status: 'ERROR', errorCode: '4000'}));
      expect(res.body).toMatchObject({ok: true, applied: true});
      expect((await sessionStatus()).status).toBe('PENDING');
      const evidence = await pool.query(`SELECT type FROM recovery_evidence WHERE "recoveryCaseId"=$1 ORDER BY "createdAt"`, [caseId]);
      expect(evidence.rows.map(r => r.type)).toContain('MDM_ENABLELOSTMODE_FAILED');
    });

    itPending('a device-confirmed EnableLostMode activates the session once; a later stray result cannot undo it', async () => {
      const res = await signed(request(app), result());
      expect(res.body.applied).toBe(true);
      const active = await sessionStatus();
      expect(active.status).toBe('ACTIVE');
      expect(active.activatedAt).not.toBeNull();
      // A failed or expired late result must not move an ACTIVE session backwards.
      await signed(request(app), result({status: 'EXPIRED'}));
      await signed(request(app), result({status: 'ERROR'}));
      expect((await sessionStatus()).status).toBe('ACTIVE');
    });

    test('a device-confirmed DisableLostMode stops it, and a repeated confirmation does not reactivate it', async () => {
      await pool.query(`UPDATE lost_mode_sessions SET status='ACTIVE', "activatedAt"=NOW(), "stoppedAt"=NULL WHERE "recoveryCaseId"=$1`, [caseId]);
      await signed(request(app), result({commandType: 'DisableLostMode'}));
      const stopped = await sessionStatus();
      expect(stopped.status).toBe('STOPPED');
      expect(stopped.stoppedAt).not.toBeNull();
      await signed(request(app), result({commandType: 'EnableLostMode'})); // activation only moves PENDING -> ACTIVE: a STOPPED session stays STOPPED
      expect((await sessionStatus()).status).toBe('STOPPED');
    });

    test('is de-duplicated: the same event key applies once', async () => {
      const event = result({commandType: 'DeviceLock'});
      const first = await signed(request(app), event);
      const second = await signed(request(app), event);
      expect(first.body.duplicate).toBeUndefined();
      expect(second.body.duplicate).toBe(true);
    });
  });

  describe('the service is not trusted about who owns what', () => {
    test('an event naming another user\'s identity for this case has no effect', async () => {
      await pool.query(`UPDATE lost_mode_sessions SET status='ACTIVE', "activatedAt"=NOW(), "stoppedAt"=NULL WHERE "recoveryCaseId"=$1`, [caseId]);
      const res = await signed(request(app), result({userId: otherUserId, commandType: 'DisableLostMode'}));
      expect(res.body).toMatchObject({applied: false, reason: 'not_owned'});
      expect((await sessionStatus()).status).toBe('ACTIVE');
    });

    test('an event pairing the right user and case with a different device has no effect', async () => {
      const res = await signed(request(app), result({legacyDeviceId: id('some_other_device'), commandType: 'DisableLostMode'}));
      expect(res.body).toMatchObject({applied: false, reason: 'not_owned'});
      expect((await sessionStatus()).status).toBe('ACTIVE');
    });

    test('events without a case, an unknown topic and a malformed body are harmless', async () => {
      expect((await signed(request(app), result({recoveryCaseId: null}))).body.reason).toBe('no_case');
      expect((await signed(request(app), {topic: 'something.else', payload: {dedupeKey: eventKey()}})).body.reason).toBe('unknown_topic');
      expect((await signed(request(app), {topic: 'recovery.command_result'})).status).toBe(400);
      expect((await signed(request(app), {payload: {}})).status).toBe(400);
    });
  });

  describe('device trust', () => {
    test('device owner verification and compliance follow provider readback only for the owner\'s device', async () => {
      const verified = await signed(request(app), {topic: 'device.trust', payload: {dedupeKey: eventKey(), legacyDeviceId: deviceId, userId, enrollmentState: 'POLICY_VERIFIED', deviceOwnerVerified: true}});
      expect(verified.body.applied).toBe(true);
      expect((await pool.query(`SELECT device_owner_verified, compliance_state FROM devices WHERE id=$1`, [deviceId])).rows[0]).toEqual({device_owner_verified: true, compliance_state: 'COMPLIANT'});
      await signed(request(app), {topic: 'device.trust', payload: {dedupeKey: eventKey(), legacyDeviceId: deviceId, userId, enrollmentState: 'DEGRADED', deviceOwnerVerified: false}});
      expect((await pool.query(`SELECT device_owner_verified, compliance_state FROM devices WHERE id=$1`, [deviceId])).rows[0]).toEqual({device_owner_verified: false, compliance_state: 'NONCOMPLIANT'});
    });

    test('cannot change another user\'s device', async () => {
      await pool.query(`UPDATE devices SET device_owner_verified=false WHERE id=$1`, [deviceId]);
      const res = await signed(request(app), {topic: 'device.trust', payload: {dedupeKey: eventKey(), legacyDeviceId: deviceId, userId: otherUserId, enrollmentState: 'POLICY_VERIFIED', deviceOwnerVerified: true}});
      expect(res.body.applied).toBe(false);
      expect((await pool.query(`SELECT device_owner_verified FROM devices WHERE id=$1`, [deviceId])).rows[0].device_owner_verified).toBe(false);
    });
  });
});
