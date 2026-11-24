/**
 * v8.7: the three maps (Dashboard, My Devices, Lost/Stolen Recovery) read one consistent set of positions.
 * Throwaway scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v8.7 map locations are consistent across Dashboard, My Devices and Recovery (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;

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
  const report = (userId, deviceId, lat, lng, secondsAgo, extra = {}) =>
    db.query(
      `INSERT INTO device_locations (id,"userId","deviceId",lat,lng,address,accuracy,source,"recordedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,'MOBILE_APP',NOW() - make_interval(secs => $8::int))`,
      [crypto.randomUUID(), userId, deviceId, lat, lng, extra.address || null, extra.accuracy ?? null, secondsAgo],
    );
  const heartbeat = (deviceId, lat, lng, secondsAgo) =>
    db.query(
      `INSERT INTO device_heartbeats (id,"deviceId",gps,"createdAt") VALUES ($1,$2,$3::jsonb,NOW() - make_interval(secs => $4::int))`,
      [crypto.randomUUID(), deviceId, JSON.stringify({lat, lng}), secondsAgo],
    );
  const as = (u, path) => request(app).get(path).set({Authorization: `Bearer ${u.token}`});

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v87_map_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v87-map-locations',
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

  it('Dashboard latest positions include mobile location reports; raw heartbeat GPS is only a fallback for devices with no location records', async () => {
    const u = await createUser();
    const reportedOnly = await createDevice(u.id);
    const both = await createDevice(u.id);
    const legacyOnly = await createDevice(u.id);
    const none = await createDevice(u.id);
    await report(u.id, reportedOnly, 37.78, -122.41, 30, {address: '1 Market St', accuracy: 12});
    await report(u.id, both, 10, 10, 600); // the authoritative record
    await heartbeat(both, 51.5, -0.12, 60); // a raw heartbeat row is stamped with its arrival time and must not outrank the record
    await heartbeat(legacyOnly, 35.0, 139.0, 120); // data from before consolidation: no location records for this device
    const res = await as(u, '/api/v1/devices/location/latest');
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.map((r) => [r.deviceId, r]));
    expect(byId[reportedOnly]).toMatchObject({lat: 37.78, lng: -122.41, address: '1 Market St', accuracy: 12});
    expect(typeof byId[reportedOnly].recordedAt).toBe('string'); // the dashboard reads recordedAt
    expect(byId[both]).toMatchObject({lat: 10, lng: 10});
    expect(byId[legacyOnly]).toMatchObject({lat: 35.0, lng: 139.0});
    expect(byId[none]).toBeUndefined(); // no position: nothing invented
  });

  it('drops out-of-range and missing fixes, but keeps 0,0 (a valid place) rather than treating it as unset', async () => {
    const u = await createUser();
    const zero = await createDevice(u.id);
    const bad = await createDevice(u.id);
    const missing = await createDevice(u.id);
    await report(u.id, zero, 0, 0, 10);
    await heartbeat(bad, 123.4, 10, 10);
    await db.query(`INSERT INTO device_heartbeats (id,"deviceId",gps,"createdAt") VALUES ($1,$2,$3::jsonb,NOW())`, [crypto.randomUUID(), missing, JSON.stringify({lat: null, lng: null})]);
    const res = await as(u, '/api/v1/devices/location/latest');
    expect(res.body.map((r) => r.deviceId)).toEqual([zero]);
    expect([res.body[0].lat, res.body[0].lng]).toEqual([0, 0]);
  });

  it("never returns another account's positions", async () => {
    const a = await createUser(); const b = await createUser();
    const dev = await createDevice(a.id);
    await report(a.id, dev, 48.85, 2.35, 5);
    expect((await as(b, '/api/v1/devices/location/latest')).body).toEqual([]);
  });

  it('My Devices last-known and Dashboard latest agree on the same coordinates', async () => {
    const u = await createUser(); const dev = await createDevice(u.id);
    await report(u.id, dev, 35.68, 139.69, 20);
    const latest = (await as(u, '/api/v1/devices/location/latest')).body.find((r) => r.deviceId === dev);
    const known = (await as(u, '/api/v1/devices/last-known-locations')).body.find((r) => r.deviceId === dev);
    expect([latest.lat, latest.lng]).toEqual([known.lat, known.lng]);
  });

  it('Recovery timeline includes device-reported positions since the case opened (it used to forget them on reload)', async () => {
    const u = await createUser(); const dev = await createDevice(u.id);
    const caseId = crypto.randomUUID();
    await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status,"openedAt") VALUES ($1,$2,$3,'STOLEN','LOST_MODE_ACTIVE',NOW() - interval '1 hour')`, [caseId, u.id, dev]);
    await report(u.id, dev, 40.7, -74.0, 3600 * 24 * 3); // before the case opened: not part of it
    await report(u.id, dev, 40.71, -74.01, 120);
    await report(u.id, dev, 40.72, -74.02, 30);
    const res = await as(u, `/api/v1/recovery/cases/${caseId}/locations`);
    expect(res.status).toBe(200);
    expect(res.body.map((p) => [p.lat, p.lng])).toEqual([[40.72, -74.02], [40.71, -74.01]]); // newest first, older history excluded
  });
});
