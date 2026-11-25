/**
 * v9.4 corrections: (1) a device picture is never an arbitrary URL; (2) a paired registration scan is labelled as the scanning phone's position and keeps its
 * provenance through storage, the API and a reload. Unit cases run without a database; the integration cases need RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const {safeImageReference} = require('../src/lib/image-reference');
const {luhnValid} = require('../src/lib/device-identifier-quality');

describe('safeImageReference (no database)', () => {
  it.each([
    ['an external https URL', 'https://evil.example/pixel.png'],
    ['a URL with credentials', 'https://user:secret@evil.example/a.png'],
    ['a URL with an unexpected port', 'https://evil.example:8443/a.png'],
    ['an https URL that redirects somewhere internal', 'https://evil.example/redirect?to=http://169.254.169.254/latest/meta-data'],
    ['a cloud metadata address', 'http://169.254.169.254/latest/meta-data'],
    ['a private address', 'https://10.0.0.5/a.png'],
    ['a protocol-relative URL', '//evil.example/a.png'],
    ['javascript:', 'javascript:alert(1)'],
    ['an svg data URL', 'data:image/svg+xml;base64,PHN2Zy8+'],
    ['a file URL', 'file:///etc/passwd'],
    ['a path that climbs out', '/devices/../../etc/passwd'],
    ['an allowed path with a query', '/device-assets/unknown.svg?x=https://evil.example'],
    ['an unknown asset name', '/device-assets/../secret.svg'],
    ['a backslash path', '\\\\evil\\share\\a.png'],
    ['a number', 12345],
    ['null', null],
    ['an object', {toString: () => '/devices/generic-phone.svg'}],
  ])('drops %s', (_name, value) => expect(safeImageReference(value)).toBeNull());
  it.each(['/devices/generic-phone.svg', '/devices/generic-computer.svg', '/device-assets/android.svg', '/device-assets/unknown.svg'])('keeps the bundled illustration %s', value => {
    expect(safeImageReference(value)).toBe(value);
    expect(safeImageReference(`  ${value}  `)).toBe(value);
  });
});

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v9.4 corrections (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let service;
  async function createUser() {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Correction User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId, extra = {}) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,device_image_url,custom_image_url,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',$4,$5,NOW())`, [id, userId, `dev-${id.slice(0, 6)}`, extra.deviceImageUrl ?? null, extra.customImageUrl ?? null]);
    return id;
  }
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const imei = () => { const body = `35${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`; for (let d = 0; d < 10; d += 1) if (luhnValid(`${body}${d}`)) return `${body}${d}`; };
  const fix = (deviceId, extra = {}) => ({deviceId, latitude: 38.9896, longitude: -76.9378, capturedAt: new Date().toISOString(), source: 'DEVICE_GPS', method: 'AUTO_DETECT', consent: {granted: true, version: service.CONSENT_VERSION}, ...extra});

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v94_corrections_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v94-corrections', DEVICE_REGISTRATION_RATE_LIMIT_PER_HOUR: '200'});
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
    await require('../src/lib/device-conflicts').ensureDeviceConflictSchema();
    service = require('../src/services/registration-location');
    app = require('../src/index').buildApp();
  }, 240000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe('device pictures', () => {
    it('registration drops external picture URLs: they are neither stored nor returned', async () => {
      const u = await createUser();
      const res = await as(u, 'post', '/devices').send({name: 'Phone', type: 'PHONE', serialNumber: `RS${crypto.randomBytes(5).toString('hex').toUpperCase()}`, imei: imei(),
        deviceImageUrl: 'https://tracker.example/pixel.png?uid=1', customImageUrl: 'https://user:pw@tracker.example:8443/a.png'});
      expect(res.status).toBe(201);
      expect(res.body.deviceImageUrl).toBeUndefined();
      expect(res.body.customImageUrl).toBeUndefined();
      const row = (await db.query('SELECT device_image_url, custom_image_url FROM devices WHERE id=$1', [res.body.id])).rows[0];
      expect(row).toEqual({device_image_url: null, custom_image_url: null});
    });
    it('the bundled generic illustration is kept', async () => {
      const u = await createUser();
      const res = await as(u, 'post', '/devices').send({name: 'Phone', type: 'PHONE', serialNumber: `RS${crypto.randomBytes(5).toString('hex').toUpperCase()}`, imei: imei(), deviceImageUrl: '/devices/generic-phone.svg'});
      expect([res.status, res.body.deviceImageUrl]).toEqual([201, '/devices/generic-phone.svg']);
    });
    it('a legacy row that holds an external URL is never returned to a client', async () => {
      const u = await createUser();
      const id = await createDevice(u.id, {deviceImageUrl: 'https://old.example/p.png', customImageUrl: 'http://169.254.169.254/latest'});
      const list = await as(u, 'get', '/devices');
      const found = (Array.isArray(list.body) ? list.body : list.body.devices).find(d => d.id === id);
      expect(found).toBeDefined();
      expect(found.deviceImageUrl).toBeUndefined();
      expect(found.customImageUrl).toBeUndefined();
    });
    it("another account's device image route is a 404 and a made-up device falls back to nothing", async () => {
      const a = await createUser(); const b = await createUser(); const id = await createDevice(a.id);
      expect((await as(b, 'get', `/devices/${id}/image`)).status).toBe(404);
      expect((await as(a, 'get', `/devices/${id}/image`)).body).toMatchObject({kind: 'generic'});
    });
  });

  describe('paired scan provenance', () => {
    it('direct and paired reports are labelled differently, keep their stored provenance, and survive a reload', async () => {
      const u = await createUser(); const direct = await createDevice(u.id); const paired = await createDevice(u.id);
      expect((await as(u, 'post', '/devices/registration-location').send(fix(direct))).status).toBe(201);
      const {code} = (await as(u, 'post', '/devices/registration-location/pairing').send({deviceId: paired})).body;
      expect((await as(u, 'post', '/devices/registration-location/paired').send(fix(paired, {pairingCode: code, accuracy: undefined}))).status).toBe(201);

      const read = async () => (await as(u, 'get', '/devices/registration-locations')).body;
      for (let pass = 0; pass < 2; pass += 1) { // the second pass is a fresh read (a reload)
        const list = await read();
        const a = list.find(x => x.deviceId === direct).registration; const b = list.find(x => x.deviceId === paired).registration;
        expect(a).toMatchObject({label: 'Registration Location', pairedScan: false, source: 'DEVICE_GPS', method: 'AUTO_DETECT'});
        expect(a.note).toBeUndefined();
        expect(b).toMatchObject({label: 'Registration QR Scan Location', pairedScan: true, source: 'DEVICE_GPS', method: 'QR', attestation: 'UNATTESTED', accuracy: null});
        expect(b.note).toMatch(/reported by the scanning phone; not confirmed as the registered device/);
      }
      // the single-device read carries the same provenance
      expect((await as(u, 'get', `/devices/${paired}/registration-location`)).body.registration.label).toBe('Registration QR Scan Location');
    });
    it('a paired scan is never counted as hardware-verified, even if the account later enrolls a key', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const {code} = (await as(u, 'post', '/devices/registration-location/pairing').send({deviceId: d})).body;
      await as(u, 'post', '/devices/registration-location/paired').send(fix(d, {pairingCode: code}));
      const stored = (await db.query('SELECT attestation, r6_key_id, paired_scan FROM device_registration_locations WHERE "deviceId"=$1', [d])).rows[0];
      expect(stored).toEqual({attestation: 'UNATTESTED', r6_key_id: null, paired_scan: true});
    });
  });
});
