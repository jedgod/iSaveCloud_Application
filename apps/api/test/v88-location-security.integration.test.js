/**
 * v8.8: location reporting and the live stream are secure and well ordered.
 * Ownership of reports, out-of-order/offline reports, clock skew, implausible jumps, freshness, retention, stream authentication,
 * session revocation closing an open stream, and the per-account stream cap. Throwaway scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const http = require('http');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v8.8 location security and ordering (real PostgreSQL)', () => {
  let scratch;
  let app;
  let server;
  let port;
  let db;
  let signAccessToken;
  const openStreams = [];

  async function createUser() {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file)
       VALUES ($1,$2,'Test User',TRUE,'USER','pro','pro','active',25,3,TRUE)`,
      [id, email],
    );
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,$3,$4,$5,$6)`,
      [sid, id, 'x', crypto.randomUUID(), new Date(Date.now() + 86400000), new Date()],
    );
    return {id, sid, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  const auth = (u) => ({Authorization: `Bearer ${u.token}`});
  const mobileReport = (u, body) => request(app).post('/api/v1/mobile/location/heartbeat').set(auth(u)).send(body);
  const agentReport = (u, body) => request(app).post('/api/v1/device-agent/location-heartbeat').set(auth(u)).send(body);
  const latest = async (u, deviceId) => (await request(app).get('/api/v1/devices/location/latest').set(auth(u))).body.find((r) => r.deviceId === deviceId);
  const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
  const rows = async (deviceId) => (await db.query(`SELECT lat, lng FROM device_locations WHERE "deviceId"=$1`, [deviceId])).rows;

  function openStream(u, path = '/api/v1/devices/location/stream') {
    return new Promise((resolve, reject) => {
      const req = http.request({host: '127.0.0.1', port, path, headers: auth(u)}, (res) => {
        const stream = {req, res, status: res.statusCode, text: '', ended: new Promise((done) => res.on('close', done))};
        res.on('data', (chunk) => { stream.text += chunk.toString(); });
        openStreams.push(stream);
        resolve(stream);
      });
      req.on('error', reject);
      req.end();
    });
  }

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v88_location_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v88-location-security',
      COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      RECOVERY_BACKUPS_S3_BUCKET: 'test-bucket',
      AWS_REGION: 'us-east-1',
      AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST',
      AWS_SECRET_ACCESS_KEY: 'test-secret-test-secret-test-secret-12',
      STREAM_SESSION_CHECK_MS: '200',
      STREAM_MAX_PER_USER: '2',
    });
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    await applyRepoMigrations(db);
    const {initializeDatabase} = require('../src/db');
    const authModule = require('../src/routes/auth');
    await initializeDatabase();
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await require('../src/services/ownership-documents').ensureOwnershipDocumentSchema(db);
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await addUpdatedAtDefaults(db);
    app = require('../src/index').buildApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  }, 180000);

  afterAll(async () => {
    for (const s of openStreams) { try { s.req.destroy(); s.res.destroy(); } catch { /* already closed */ } }
    await new Promise((resolve) => server?.close(resolve));
    try { await db?.end(); } finally { await scratch?.drop(); }
  }, 60000);

  describe('who may report a position', () => {
    it("an account cannot post positions for someone else's device (agent channel)", async () => {
      const owner = await createUser(); const intruder = await createUser();
      const deviceId = await createDevice(owner.id);
      const res = await agentReport(intruder, {deviceId, lat: 10, lng: 10});
      expect(res.status).toBe(404);
      expect(await rows(deviceId)).toEqual([]);
      expect((await agentReport(owner, {deviceId, lat: 10, lng: 10})).status).toBe(201); // the owner still can
    });
    it("an account cannot post positions for someone else's device (mobile channel)", async () => {
      const owner = await createUser(); const intruder = await createUser();
      const deviceId = await createDevice(owner.id);
      expect((await mobileReport(intruder, {deviceId, latitude: 10, longitude: 10})).status).toBe(404);
      expect(await rows(deviceId)).toEqual([]);
    });
    it('both channels apply the same validation', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      for (const send of [(b) => agentReport(u, b), (b) => mobileReport(u, b)]) {
        expect((await send({deviceId, lat: 91, lng: 0, latitude: 91, longitude: 0})).status).toBe(400);
        expect((await send({deviceId, lat: null, lng: 5, latitude: null, longitude: 5})).status).toBe(400);
        expect((await send({deviceId, lat: '', lng: '', latitude: '', longitude: ''})).status).toBe(400);
        expect((await send({deviceId, lat: 1, lng: 1, latitude: 1, longitude: 1, recordedAt: 'not a time'})).status).toBe(400);
        expect((await send({deviceId, lat: 1, lng: 1, latitude: 1, longitude: 1, recordedAt: ago(31 * 86400)})).body.code).toBe('LOCATION_TOO_OLD');
      }
      expect(await rows(deviceId)).toEqual([]);
    });
    it('0,0 is a valid place and is stored and returned', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      expect((await mobileReport(u, {deviceId, latitude: 0, longitude: 0})).status).toBe(201);
      expect(await latest(u, deviceId)).toMatchObject({lat: 0, lng: 0});
    });
  });

  describe('ordering, offline reports and clocks', () => {
    it('an older report arriving late cannot overwrite a newer position', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      await mobileReport(u, {deviceId, latitude: 40, longitude: -74}); // now
      await mobileReport(u, {deviceId, latitude: 41, longitude: -75, recordedAt: ago(3600)}); // taken an hour ago, delivered now
      expect(await latest(u, deviceId)).toMatchObject({lat: 40, lng: -74});
      expect((await rows(deviceId)).length).toBe(2); // the old one is kept as history
    });
    it('an offline report is stored at the time it was taken, not when it arrived', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      await mobileReport(u, {deviceId, latitude: 12, longitude: 34, recordedAt: ago(7200)});
      const row = await latest(u, deviceId);
      const ageMinutes = (Date.now() - new Date(row.recordedAt).getTime()) / 60000;
      expect(ageMinutes).toBeGreaterThan(115);
      expect(ageMinutes).toBeLessThan(125);
      expect(row.freshness).toBe('stale');
    });
    it('a capture time in the future is clamped to now (wrong or spoofed clock)', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      await mobileReport(u, {deviceId, latitude: 5, longitude: 5, recordedAt: new Date(Date.now() + 3600_000).toISOString()});
      const row = await latest(u, deviceId);
      expect(new Date(row.recordedAt).getTime()).toBeLessThanOrEqual(Date.now() + 5000);
      expect(row.freshness).toBe('recent');
    });
    it('a report flagged as an implausible jump is stored, flagged and audited', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      await mobileReport(u, {deviceId, latitude: 34.05, longitude: -118.24, recordedAt: ago(120)}); // Los Angeles
      const res = await mobileReport(u, {deviceId, latitude: 40.71, longitude: -74.0}); // New York two minutes later
      expect(res.status).toBe(201);
      expect(res.body.suspicious).toBe(true);
      const audit = await db.query(`SELECT severity FROM device_audit_logs WHERE "deviceId"=$1 AND action='LOCATION_SUSPICIOUS_MOVEMENT'`, [deviceId]);
      expect(audit.rowCount).toBe(1);
      expect(audit.rows[0].severity).toBe('WARNING');
      // ordinary movement is not flagged
      const walk = await mobileReport(u, {deviceId, latitude: 40.7105, longitude: -74.0005});
      expect(walk.body.suspicious).toBeUndefined();
    });
    it('freshness distinguishes recent, stale and unavailable', async () => {
      const u = await createUser();
      const fresh = await createDevice(u.id); const old = await createDevice(u.id); await createDevice(u.id);
      await mobileReport(u, {deviceId: fresh, latitude: 1, longitude: 1});
      await mobileReport(u, {deviceId: old, latitude: 2, longitude: 2, recordedAt: ago(3 * 3600)});
      expect((await latest(u, fresh)).freshness).toBe('recent');
      expect((await latest(u, old)).freshness).toBe('stale');
      const known = (await request(app).get('/api/v1/devices/last-known-locations').set(auth(u))).body;
      expect(known.filter((k) => k.freshness === 'unavailable').length).toBe(1); // the device that never reported
    });
  });

  describe('retention', () => {
    it('purges old history but keeps positions inside an open recovery case', async () => {
      const {purgeExpiredLocations} = require('../src/services/location-records');
      const u = await createUser(); const plain = await createDevice(u.id); const inCase = await createDevice(u.id);
      const old = (deviceId) => db.query(`INSERT INTO device_locations (id,"userId","deviceId",lat,lng,source,"recordedAt") VALUES ($1,$2,$3,1,1,'T',NOW() - interval '200 days')`, [crypto.randomUUID(), u.id, deviceId]);
      await old(plain);
      await old(inCase);
      await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status,"openedAt") VALUES ($1,$2,$3,'STOLEN','LOST_MODE_ACTIVE',NOW() - interval '300 days')`, [crypto.randomUUID(), u.id, inCase]);
      const removed = await purgeExpiredLocations(db, {days: 90});
      expect(removed).toBe(1);
      expect((await rows(plain)).length).toBe(0);
      expect((await rows(inCase)).length).toBe(1); // evidence of an open case is kept
      await expect(purgeExpiredLocations(db, {days: 0})).rejects.toThrow();
    });
  });

  describe('live stream', () => {
    it('refuses an unauthenticated stream and ignores a userId in the query', async () => {
      const victim = await createUser();
      const res = await request(app).get(`/api/v1/devices/location/stream?userId=${victim.id}`);
      expect(res.status).toBe(401);
    });
    it('delivers only the signed-in account\'s positions', async () => {
      const a = await createUser(); const b = await createUser();
      const devA = await createDevice(a.id); const devB = await createDevice(b.id);
      const streamA = await openStream(a);
      expect(streamA.status).toBe(200);
      await mobileReport(b, {deviceId: devB, latitude: 7, longitude: 7});
      await mobileReport(a, {deviceId: devA, latitude: 8, longitude: 8});
      await new Promise((r) => setTimeout(r, 400));
      expect(streamA.text).toContain(devA);
      expect(streamA.text).not.toContain(devB);
      streamA.req.destroy();
    });
    it('an older (out-of-order) report does not move the live marker', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      await mobileReport(u, {deviceId, latitude: 20, longitude: 20});
      const stream = await openStream(u);
      await new Promise((r) => setTimeout(r, 300));
      const before = stream.text.length;
      await mobileReport(u, {deviceId, latitude: 21, longitude: 21, recordedAt: ago(1800)});
      await new Promise((r) => setTimeout(r, 300));
      expect(stream.text.slice(before)).not.toContain('"lat":21');
      stream.req.destroy();
    });
    it('closes an open stream when the session is revoked', async () => {
      const u = await createUser();
      const stream = await openStream(u);
      expect(stream.status).toBe(200);
      await db.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1`, [u.sid]);
      await Promise.race([stream.ended, new Promise((_, reject) => setTimeout(() => reject(new Error('stream stayed open after the session was revoked')), 4000))]);
      expect(stream.text).toContain('session-ended');
      expect(stream.text).toContain('session-revoked');
    });
    it('refuses a new stream once the session is revoked', async () => {
      const u = await createUser();
      await db.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1`, [u.sid]);
      expect((await openStream(u)).status).toBe(401);
    });
    it('caps concurrent streams per account', async () => {
      const u = await createUser();
      const one = await openStream(u); const two = await openStream(u);
      expect([one.status, two.status]).toEqual([200, 200]);
      expect((await openStream(u)).status).toBe(429);
      one.req.destroy();
      let again;
      for (let i = 0; i < 30; i += 1) { // the server notices the closed connection a moment later
        await new Promise((r) => setTimeout(r, 150));
        again = await openStream(u);
        if (again.status === 200) break;
      }
      expect(again.status).toBe(200); // a slot was released
      again.req.destroy(); two.req.destroy();
    });
  });

  describe('recovery case authorization', () => {
    it("another account cannot read a recovery case's location history", async () => {
      const owner = await createUser(); const other = await createUser();
      const deviceId = await createDevice(owner.id);
      const caseId = crypto.randomUUID();
      await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status,"openedAt") VALUES ($1,$2,$3,'STOLEN','LOST_MODE_ACTIVE',NOW() - interval '1 hour')`, [caseId, owner.id, deviceId]);
      await mobileReport(owner, {deviceId, latitude: 3, longitude: 3});
      expect((await request(app).get(`/api/v1/recovery/cases/${caseId}/locations`).set(auth(owner))).body.length).toBe(1);
      expect((await request(app).get(`/api/v1/recovery/cases/${caseId}/locations`).set(auth(other))).status).toBe(404);
    });
  });
});
