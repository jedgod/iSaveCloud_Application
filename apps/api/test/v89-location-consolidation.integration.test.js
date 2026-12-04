/**
 * v8.9: every location writer goes through the one shared location service and the one table, so Dashboard, My Devices and Recovery agree.
 * Throwaway scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v8.9 location writers are consolidated (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;
  const B = '/api/v1';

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
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  async function createCase(userId, deviceId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status,"openedAt") VALUES ($1,$2,$3,'STOLEN','LOST_MODE_ACTIVE',NOW() - interval '1 hour')`, [id, userId, deviceId]);
    return id;
  }
  const auth = (u) => ({Authorization: `Bearer ${u.token}`});
  const post = (u, path, body) => request(app).post(`${B}${path}`).set(auth(u)).send(body);
  const get = (u, path) => request(app).get(`${B}${path}`).set(auth(u));
  const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
  const stored = async (deviceId) => (await db.query(`SELECT lat, lng, source, suspicious FROM device_locations WHERE "deviceId"=$1 ORDER BY "recordedAt" DESC`, [deviceId])).rows;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v89_consolidation_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v89-consolidation',
      COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      RECOVERY_BACKUPS_S3_BUCKET: 'test-bucket',
      AWS_REGION: 'us-east-1',
      AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST',
      AWS_SECRET_ACCESS_KEY: 'test-secret-test-secret-test-secret-12',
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
  }, 180000);

  afterAll(async () => {
    try { await db?.end(); } finally { await scratch?.drop(); }
  }, 60000);

  describe('heartbeat GPS', () => {
    it('GPS in a heartbeat is stored once, in the shared table, with its own provenance', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const res = await post(u, '/device-agent/heartbeat', {deviceId, battery: 77, gps: {lat: 48.8566, lng: 2.3522, accuracy: 9}});
      expect(res.status).toBe(201);
      expect(await stored(deviceId)).toEqual([expect.objectContaining({lat: 48.8566, lng: 2.3522, source: 'DEVICE_HEARTBEAT', suspicious: false})]);
      const latest = (await get(u, '/devices/location/latest')).body.find((r) => r.deviceId === deviceId);
      expect(latest).toMatchObject({lat: 48.8566, lng: 2.3522, accuracy: 9, source: 'DEVICE_HEARTBEAT'});
    });
    it('a heartbeat with unusable GPS is still a heartbeat, but plants no location', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      for (const gps of [{lat: 200, lng: 5}, {lat: null, lng: null}, {lat: 'x', lng: 'y'}, {}]) {
        expect((await post(u, '/device-agent/heartbeat', {deviceId, gps})).status).toBe(201);
      }
      expect(await stored(deviceId)).toEqual([]);
    });
    it('0,0 from a heartbeat is a valid position', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      await post(u, '/device-agent/heartbeat', {deviceId, gps: {lat: 0, lng: 0}});
      expect((await stored(deviceId)).length).toBe(1);
    });
    it('an older heartbeat position cannot overwrite a newer one', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      await post(u, '/device-agent/heartbeat', {deviceId, gps: {lat: 10, lng: 10}});
      await post(u, '/device-agent/heartbeat', {deviceId, gps: {lat: 11, lng: 11, recordedAt: ago(1800)}});
      expect((await get(u, '/devices/location/latest')).body.find((r) => r.deviceId === deviceId)).toMatchObject({lat: 10, lng: 10});
    });
    it('another account cannot post a heartbeat for this device', async () => {
      const owner = await createUser(); const other = await createUser(); const deviceId = await createDevice(owner.id);
      expect((await post(other, '/device-agent/heartbeat', {deviceId, gps: {lat: 1, lng: 1}})).status).toBe(404);
      expect(await stored(deviceId)).toEqual([]);
    });
  });

  describe('manual entry (/devices/locations)', () => {
    it('is validated like every other report and stored with provenance PANEL', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      expect((await post(u, '/devices/locations', {deviceId, lat: null, lng: null})).status).toBe(400); // used to insert a row with no coordinates
      expect((await post(u, '/devices/locations', {deviceId, lat: 95, lng: 0})).status).toBe(400);
      const ok = await post(u, '/devices/locations', {deviceId, lat: 51.5, lng: -0.12, address: 'London', city: 'London', country: 'UK'});
      expect(ok.status).toBe(201);
      expect(await stored(deviceId)).toEqual([expect.objectContaining({lat: 51.5, lng: -0.12, source: 'PANEL'})]);
    });
    it('cannot be used on another account\'s device', async () => {
      const owner = await createUser(); const other = await createUser(); const deviceId = await createDevice(owner.id);
      expect((await post(other, '/devices/locations', {deviceId, lat: 1, lng: 1})).status).toBe(404);
    });
  });

  describe('recovery report (/recovery/locations)', () => {
    it('goes into the shared table (no second location store) and appears on the case timeline', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id); const caseId = await createCase(u.id, deviceId);
      const before = (await db.query(`SELECT count(*)::int c FROM recovery_location_points`)).rows[0].c;
      const res = await post(u, '/recovery/locations', {recoveryCaseId: caseId, deviceId, lat: 35.6762, lng: 139.6503, accuracy: 15, source: 'IGNORED'});
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({recoveryCaseId: caseId, deviceId, lat: 35.6762, lng: 139.6503, accuracy: 15, source: 'RECOVERY_REPORT'});
      expect((await db.query(`SELECT count(*)::int c FROM recovery_location_points`)).rows[0].c).toBe(before); // nothing written to the legacy table
      expect(await stored(deviceId)).toEqual([expect.objectContaining({source: 'RECOVERY_REPORT'})]);
      const timeline = (await get(u, `/recovery/cases/${caseId}/locations`)).body;
      expect(timeline.map((p) => [p.lat, p.lng])).toEqual([[35.6762, 139.6503]]);
    });
    it('keeps showing positions that were saved in the legacy case table', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id); const caseId = await createCase(u.id, deviceId);
      await db.query(`INSERT INTO recovery_location_points (id, "recoveryCaseId", "deviceId", lat, lng, accuracy, source) VALUES ($1,$2,$3,1.5,2.5,30,'LEGACY')`, [crypto.randomUUID(), caseId, deviceId]);
      const timeline = (await get(u, `/recovery/cases/${caseId}/locations`)).body;
      expect(timeline.map((p) => p.source)).toEqual(['LEGACY']);
    });
    it('rejects bad input, a device that is not the case device, and other accounts', async () => {
      const owner = await createUser(); const other = await createUser();
      const deviceId = await createDevice(owner.id); const second = await createDevice(owner.id); const caseId = await createCase(owner.id, deviceId);
      expect((await post(owner, '/recovery/locations', {recoveryCaseId: caseId, deviceId, lat: null, lng: 5})).status).toBe(400);
      expect((await post(owner, '/recovery/locations', {recoveryCaseId: caseId, deviceId, lat: 91, lng: 5})).status).toBe(400);
      expect((await post(owner, '/recovery/locations', {recoveryCaseId: caseId, deviceId: second, lat: 1, lng: 1})).status).toBe(400);
      expect((await post(other, '/recovery/locations', {recoveryCaseId: caseId, deviceId, lat: 1, lng: 1})).status).toBe(404);
      expect(await stored(deviceId)).toEqual([]);
    });
  });

  describe('one authoritative record, three consistent maps', () => {
    it('whichever channel reported, Dashboard, My Devices and Recovery show the same latest coordinates', async () => {
      const u = await createUser(); const caseDevice = await createDevice(u.id); const caseId = await createCase(u.id, caseDevice);
      const sources = [
        ['/mobile/location/heartbeat', (c) => ({deviceId: caseDevice, latitude: c[0], longitude: c[1]})],
        ['/device-agent/location-heartbeat', (c) => ({deviceId: caseDevice, lat: c[0], lng: c[1]})],
        ['/device-agent/heartbeat', (c) => ({deviceId: caseDevice, gps: {lat: c[0], lng: c[1]}})],
        ['/recovery/locations', (c) => ({recoveryCaseId: caseId, deviceId: caseDevice, lat: c[0], lng: c[1]})],
        ['/devices/locations', (c) => ({deviceId: caseDevice, lat: c[0], lng: c[1]})],
      ];
      let seconds = 600;
      for (const [index, [path, body]] of sources.entries()) {
        const coords = [30 + index * 0.001, 40 + index * 0.001]; // nearby points: ordinary movement, never flagged
        expect((await post(u, path, {...body(coords), recordedAt: ago(seconds)})).status).toBe(201);
        seconds -= 100;
      }
      const lastCoords = [30.004, 40.004];
      const dash = (await get(u, '/devices/location/latest')).body.find((r) => r.deviceId === caseDevice);
      const mine = (await get(u, '/devices/last-known-locations')).body.find((r) => r.deviceId === caseDevice);
      const recovery = (await get(u, `/recovery/cases/${caseId}/locations`)).body[0];
      expect([dash.lat, dash.lng]).toEqual(lastCoords);
      expect([mine.lat, mine.lng]).toEqual(lastCoords);
      expect([recovery.lat, recovery.lng]).toEqual(lastCoords);
      expect(new Set((await stored(caseDevice)).map((r) => r.source))).toEqual(new Set(['MOBILE_REALTIME', 'DEVICE_AGENT', 'DEVICE_HEARTBEAT', 'RECOVERY_REPORT', 'PANEL']));
    });

    it('a flagged jump is shown as suspicious on all three read paths and is not hidden', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id); const caseId = await createCase(u.id, deviceId);
      await post(u, '/mobile/location/heartbeat', {deviceId, latitude: 34.05, longitude: -118.24, recordedAt: ago(120)});
      await post(u, '/mobile/location/heartbeat', {deviceId, latitude: 40.71, longitude: -74.0});
      expect((await get(u, '/devices/location/latest')).body.find((r) => r.deviceId === deviceId).suspicious).toBe(true);
      expect((await get(u, '/devices/last-known-locations')).body.find((r) => r.deviceId === deviceId).suspicious).toBe(true);
      expect((await get(u, `/recovery/cases/${caseId}/locations`)).body[0].suspicious).toBe(true);
    });
  });
});
