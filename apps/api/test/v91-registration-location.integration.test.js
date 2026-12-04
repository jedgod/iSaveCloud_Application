/**
 * v9.1 / R8.3: device registration location (DRLOT). Consent, validation through the shared location service, ownership, write-once and
 * immutable storage, "First Known Location" labelling, retention independence, persistence across restart and reconnection, legal hold,
 * privacy erase, R6 enforcement and R7 trust capture. Throwaway scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v9.1 registration location (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;
  let service;
  let locations;

  async function createUser() {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file)
       VALUES ($1,$2,'Reg Loc User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`,
      [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  const as = (u, method, path) => request(app)[method](path).set('Authorization', `Bearer ${u.token}`);
  const fix = (deviceId, extra = {}) => ({
    deviceId, latitude: 38.9896, longitude: -76.9378, accuracy: 12.5, capturedAt: new Date().toISOString(),
    source: 'DEVICE_GPS', method: 'AUTO_DETECT', consent: {granted: true, version: service.CONSENT_VERSION}, ...extra,
  });
  const post = (u, body) => as(u, 'post', '/api/v1/devices/registration-location').send(body);
  const count = async (sql, params = []) => (await db.query(sql, params)).rows[0].c;
  const rows = (deviceId) => count(`SELECT count(*)::int c FROM device_registration_locations WHERE "deviceId"=$1`, [deviceId]);
  const audits = async (userId) => (await db.query(`SELECT action, metadata FROM device_audit_logs WHERE "userId"=$1 ORDER BY "createdAt"`, [userId])).rows;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v91_regloc_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v91-registration-location'});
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
    service = require('../src/services/registration-location');
    locations = require('../src/services/location-records');
    app = require('../src/index').buildApp();
  }, 180000);

  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe('consent and validation', () => {
    it('refuses without consent, with the wrong consent version, and never records anything', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const none = await post(u, fix(d, {consent: undefined}));
      expect([none.status, none.body.code]).toEqual([400, 'CONSENT_REQUIRED']);
      const denied = await post(u, fix(d, {consent: {granted: false, version: service.CONSENT_VERSION}}));
      expect(denied.body.code).toBe('CONSENT_REQUIRED');
      const old = await post(u, fix(d, {consent: {granted: true, version: 'old'}}));
      expect(old.body.code).toBe('CONSENT_VERSION_MISMATCH');
      expect(await rows(d)).toBe(0);
    });

    it.each([
      ['a non-numeric latitude', {latitude: 'north'}, 'LOCATION_UNAVAILABLE'],
      ['a missing longitude', {longitude: undefined}, 'LOCATION_UNAVAILABLE'],
      ['an out-of-range latitude', {latitude: 91}, 'LOCATION_OUT_OF_RANGE'],
      ['a bad capture time', {capturedAt: 'yesterday-ish'}, 'LOCATION_BAD_TIME'],
      ['a missing capture time', {capturedAt: undefined}, 'CAPTURE_TIME_REQUIRED'],
      ['a capture time in the future', {capturedAt: new Date(Date.now() + 3 * 60 * 1000).toISOString()}, 'CAPTURE_TIME_IN_FUTURE'],
      ['a fix that is too old', {capturedAt: new Date(Date.now() - 30 * 60 * 1000).toISOString()}, 'LOCATION_STALE'],
      ['an unknown source', {source: 'IP_ADDRESS'}, 'SOURCE_INVALID'],
      ['an unknown method', {method: 'TELEPATHY'}, 'METHOD_INVALID'],
      ['a manual registration claiming a browser fix', {method: 'MANUAL', source: 'BROWSER_GEOLOCATION'}, 'METHOD_SOURCE_MISMATCH'],
    ])('refuses %s', async (_name, change, code) => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await post(u, fix(d, change));
      expect([res.status, res.body.code]).toEqual([400, code]);
      expect(await rows(d)).toBe(0);
    });

    it('stores exactly what the device reported: accuracy stays empty when none was given, and no address is invented', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await post(u, fix(d, {accuracy: undefined, latitude: 0, longitude: 0}));
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({lat: 0, lng: 0, accuracy: null, label: 'Registration Location', attestation: 'UNATTESTED', source: 'DEVICE_GPS', method: 'AUTO_DETECT'});
      expect(Object.keys(res.body)).not.toEqual(expect.arrayContaining(['address', 'city', 'userId']));
    });

    it('registration works without any location: no row, no marker, nothing made up', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const list = await as(u, 'get', '/api/v1/devices/registration-locations');
      expect(list.status).toBe(200);
      expect(list.body.find((x) => x.deviceId === d)).toMatchObject({registration: null, firstKnown: null});
    });
  });

  describe('ownership, audit and privacy', () => {
    it("cannot record for, read, or delete another user's device; the refusal is audited", async () => {
      const owner = await createUser(); const other = await createUser(); const d = await createDevice(owner.id);
      expect((await post(other, fix(d))).status).toBe(404);
      expect(await rows(d)).toBe(0);
      expect((await post(owner, fix(d))).status).toBe(201);
      expect((await as(other, 'get', `/api/v1/devices/${d}/registration-location`)).status).toBe(404);
      expect((await as(other, 'get', '/api/v1/devices/registration-locations')).body.find((x) => x.deviceId === d)).toBeUndefined();
      expect((await as(other, 'delete', `/api/v1/devices/${d}/registration-location`)).status).toBe(404);
      expect(await rows(d)).toBe(1);
      expect((await audits(other.id)).map((a) => a.action)).toContain('REGISTRATION_LOCATION_REFUSED:DEVICE_NOT_FOUND');
    });

    it('audits the record without writing coordinates into the audit trail', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      expect((await post(u, fix(d))).status).toBe(201);
      const entry = (await audits(u.id)).find((a) => a.action === 'REGISTRATION_LOCATION_RECORDED');
      expect(entry.metadata).toMatchObject({source: 'DEVICE_GPS', method: 'AUTO_DETECT', attestation: 'UNATTESTED', accuracyM: 12.5});
      expect(JSON.stringify(entry.metadata)).not.toMatch(/38\.98|76\.93/);
    });

    it('requires authentication', async () => {
      expect((await request(app).post('/api/v1/devices/registration-location').send({})).status).toBe(401);
      expect((await request(app).get('/api/v1/devices/registration-locations')).status).toBe(401);
    });

    it('the owner can delete it; the delete is audited and the device keeps working', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await post(u, fix(d));
      expect((await as(u, 'delete', `/api/v1/devices/${d}/registration-location`)).status).toBe(200);
      expect(await rows(d)).toBe(0);
      expect((await audits(u.id)).map((a) => a.action)).toContain('REGISTRATION_LOCATION_DELETED');
      expect((await as(u, 'get', `/api/v1/devices/${d}/registration-location`)).body).toMatchObject({registration: null});
    });
  });

  describe('written once, immutable, never backfilled', () => {
    it('a second registration location is refused and the first is untouched', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const first = await post(u, fix(d));
      const again = await post(u, fix(d, {latitude: 10, longitude: 10}));
      expect([again.status, again.body.code]).toEqual([409, 'REGISTRATION_LOCATION_EXISTS']);
      const stored = (await as(u, 'get', `/api/v1/devices/${d}/registration-location`)).body.registration;
      expect([stored.lat, stored.lng, stored.capturedAt]).toEqual([first.body.lat, first.body.lng, first.body.capturedAt]);
    });

    it('the database itself refuses to change the position, time, source or consent', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await post(u, fix(d));
      for (const set of ['lat = 1', 'lng = 1', 'accuracy_m = 1', `"capturedAt" = NOW() - interval '1 day'`, `source = 'DEVICE_USB'`, `attestation = 'SIGNED'`, `consent_version = 'x'`]) {
        await expect(db.query(`UPDATE device_registration_locations SET ${set} WHERE "deviceId" = $1`, [d])).rejects.toMatchObject({code: '23000'});
      }
    });

    it('later GPS reports never fill or replace it, and are labelled First Known Location only when there is no registration location', async () => {
      const u = await createUser(); const withReg = await createDevice(u.id); const without = await createDevice(u.id);
      await post(u, fix(withReg));
      for (const id of [withReg, without]) {
        const hb = await as(u, 'post', '/api/v1/mobile/location/heartbeat').send({deviceId: id, latitude: 40.7128, longitude: -74.006, accuracy: 20});
        expect(hb.status).toBeLessThan(300);
      }
      const list = (await as(u, 'get', '/api/v1/devices/registration-locations')).body;
      const a = list.find((x) => x.deviceId === withReg); const b = list.find((x) => x.deviceId === without);
      expect(a.registration).toMatchObject({lat: 38.9896, lng: -76.9378, label: 'Registration Location'});
      expect(a.firstKnown).toBeNull();
      expect(b.registration).toBeNull();
      expect(b.firstKnown).toMatchObject({label: 'First Known Location', lat: 40.7128, lng: -74.006});
      expect(await rows(without)).toBe(0); // the label is computed when read; nothing was stored as a registration location
    });
  });

  describe('retention, restart and reconnection', () => {
    it('the history-retention job removes old routine reports but never the registration location', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await post(u, fix(d));
      await db.query(`UPDATE device_registration_locations SET "recordedAt" = NOW() - interval '400 days' WHERE "deviceId" = $1`, [d]).catch(() => {}); // refused: immutable
      await locations.ensureLocationSchema(db);
      for (const days of [400, 200, 100]) {
        await db.query(`INSERT INTO device_locations (id,"userId","deviceId",lat,lng,source,"recordedAt") VALUES ($1,$2,$3,1,1,'MOBILE_REALTIME',NOW() - make_interval(days => $4))`, [crypto.randomUUID(), u.id, d, days]);
      }
      const removed = await locations.purgeExpiredLocations(db, {days: 30});
      expect(removed).toBeGreaterThanOrEqual(3);
      expect(await count(`SELECT count(*)::int c FROM device_locations WHERE "deviceId"=$1`, [d])).toBe(0);
      expect(await rows(d)).toBe(1);
    });

    it('survives a reload and a server restart, and a device reconnecting changes nothing', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const created = (await post(u, fix(d))).body;
      const read = async () => (await as(u, 'get', `/api/v1/devices/${d}/registration-location`)).body.registration;
      expect(await read()).toEqual(created); // reload
      service.resetSchemaCacheForTests(); // restart: a new process has no schema cache and a freshly built app
      app = require('../src/index').buildApp();
      expect(await read()).toEqual(created);
      for (let i = 0; i < 3; i += 1) {
        await as(u, 'post', '/api/v1/mobile/location/heartbeat').send({deviceId: d, latitude: 41 + i, longitude: -75, accuracy: 9});
      }
      await db.query(`UPDATE devices SET status = 'OFFLINE' WHERE id = $1`, [d]);
      await db.query(`UPDATE devices SET status = 'ONLINE', "lastSyncAt" = NOW() WHERE id = $1`, [d]);
      expect(await read()).toEqual(created);
    });
  });

  describe('legal hold and deletion', () => {
    it('a held registration location cannot be deleted, its device cannot be removed, and a privacy erase keeps it', async () => {
      const u = await createUser(); const d = await createDevice(u.id); const free = await createDevice(u.id);
      await post(u, fix(d)); await post(u, fix(free));
      expect(await service.setLegalHold(db, {deviceId: d, hold: true, reason: 'case 42'})).toBe(true);

      const del = await as(u, 'delete', `/api/v1/devices/${d}/registration-location`);
      expect([del.status, del.body.code]).toEqual([423, 'LEGAL_HOLD']);
      const remove = await as(u, 'delete', `/api/v1/devices/${d}`);
      expect([remove.status, remove.body.code]).toEqual([423, 'LEGAL_HOLD']);
      const removeAlt = await as(u, 'delete', `/api/v1/devices/${d}/remove`);
      expect(removeAlt.status).toBe(423);
      await expect(db.query('DELETE FROM device_registration_locations WHERE "deviceId" = $1', [d])).rejects.toMatchObject({code: 'LH001'});
      await expect(db.query('DELETE FROM devices WHERE id = $1', [d])).rejects.toMatchObject({code: 'LH001'}); // the cascade is blocked too
      expect(await count('SELECT count(*)::int c FROM devices WHERE id=$1', [d])).toBe(1);

      expect(await service.eraseForUser(db, u.id)).toEqual({erased: 1, held: 1});
      expect(await rows(d)).toBe(1);
      expect(await rows(free)).toBe(0);
      expect((await audits(u.id)).map((a) => a.action)).toContain('REGISTRATION_LOCATION_DELETE_BLOCKED_LEGAL_HOLD');

      await service.setLegalHold(db, {deviceId: d, hold: false});
      expect((await as(u, 'delete', `/api/v1/devices/${d}`)).status).toBe(200);
      expect(await rows(d)).toBe(0); // gone with the device once the hold is released
    });

    it('removing a device removes its registration location', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await post(u, fix(d));
      expect((await as(u, 'delete', `/api/v1/devices/${d}`)).status).toBe(200);
      expect(await rows(d)).toBe(0);
    });
  });

  describe('R6 signing and R7 trust', () => {
    it('records the R7 trust state and risk at the moment of capture', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)`, [d, u.id, crypto.randomUUID()]);
      const res = await post(u, fix(d));
      expect(res.body.trust).toEqual({state: 'verified', risk: 10});
    });

    it('a request carrying a verified R6 device signature is stored as SIGNED, with the key id', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const row = await service.recordRegistrationLocation(db, {userId: u.id, deviceId: d, body: fix(d), r6Device: {deviceId: d, keyId: 'key-123'}});
      expect([row.attestation, row.r6_key_id]).toEqual(['SIGNED', 'key-123']);
    });

    it('in required mode an unsigned request for an unenrolled device is refused before anything is stored', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      process.env.R6_AGENT_SIGNING = 'required';
      try {
        const res = await post(u, fix(d));
        expect([res.status, res.body.code]).toEqual([403, 'DEVICE_NOT_ENROLLED']);
      } finally { delete process.env.R6_AGENT_SIGNING; }
      expect(await rows(d)).toBe(0);
    });
  });
});
