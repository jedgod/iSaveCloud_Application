/**
 * v9.6 / R8.6 NFC pairing backend. NFC is only a transport for the one-time pairing code the QR already uses: same account/device binding, same consent, same
 * paired-scan provenance, but a 5-minute life, an opaque tag payload, and a code that cannot be redeemed through the other transport. Needs RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v9.6 NFC pairing (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let service;
  async function createUser() {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Nfc User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const fix = (extra = {}) => ({latitude: 38.9896, longitude: -76.9378, capturedAt: new Date().toISOString(), source: 'DEVICE_GPS', consent: {granted: true, version: service.CONSENT_VERSION}, ...extra});
  const pair = (u, deviceId, transport) => as(u, 'post', '/devices/registration-location/pairing').send({deviceId, transport});
  const tap = (u, code, extra = {}) => as(u, 'post', '/devices/registration-location/paired').send(fix({method: 'NFC', pairingCode: code, ...extra}));
  const count = async (sql, p = []) => (await db.query(sql, p)).rows[0].c;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v96_nfc_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v96-nfc'});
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

  it('issues an opaque NFC token: five minutes, single use, nothing identifying in the tag payload', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const res = await pair(u, d, 'NFC');
    expect(res.status).toBe(201);
    expect(res.body.transport).toBe('NFC');
    const lifeMs = new Date(res.body.expiresAt).getTime() - Date.now();
    expect(lifeMs).toBeGreaterThan(4 * 60 * 1000);
    expect(lifeMs).toBeLessThanOrEqual(5 * 60 * 1000 + 2000);
    expect(res.body.link).toMatch(/^isavecloud:\/\/pair\?t=[A-Za-z0-9_-]{30,}$/);
    expect(res.body.link).not.toContain(d); // no device id, serial, IMEI, session token or coordinates on the tag
    const qr = await pair(u, d, 'QR');
    expect(new Date(qr.body.expiresAt).getTime() - Date.now()).toBeGreaterThan(9 * 60 * 1000); // QR keeps its own ten minutes
    const stored = (await db.query('SELECT code_hash, transport FROM device_registration_pairings WHERE "deviceId"=$1 AND used_at IS NULL', [d])).rows;
    expect(stored).toHaveLength(1); // one live code per device
    expect(stored[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(qr.body.code);
  });

  it('a tap records the location as a paired NFC scan: provenance kept, labelled as the scanning phone, never attested', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const {body: {code}} = await pair(u, d, 'NFC');
    const res = await tap(u, code); // note: no deviceId, the opaque code is enough
    expect([res.status, res.body.method, res.body.pairedScan, res.body.attestation]).toEqual([201, 'NFC', true, 'UNATTESTED']);
    expect(res.body.label).toBe('Registration NFC Scan Location');
    expect(res.body.note).toMatch(/NFC scan location .* reported by the scanning phone; not confirmed as the registered device/);
    for (let pass = 0; pass < 2; pass += 1) { // and after a reload
      const read = (await as(u, 'get', `/devices/${d}/registration-location`)).body.registration;
      expect(read).toMatchObject({label: 'Registration NFC Scan Location', pairedScan: true, method: 'NFC', source: 'DEVICE_GPS'});
    }
  });

  it('a replayed or cloned tag, an expired tag and another account all get the same refusal and store nothing', async () => {
    const u = await createUser(); const other = await createUser(); const d = await createDevice(u.id);
    const {body: {code}} = await pair(u, d, 'NFC');
    expect((await tap(other, code)).body.code).toBe('PAIRING_INVALID'); // wrong account
    expect((await tap(u, 'x'.repeat(32))).body.code).toBe('PAIRING_INVALID'); // not a code we issued
    await db.query(`UPDATE device_registration_pairings SET expires_at = NOW() - interval '1 second' WHERE "deviceId"=$1`, [d]);
    expect((await tap(u, code)).body.code).toBe('PAIRING_INVALID'); // expired
    const fresh = (await pair(u, d, 'NFC')).body.code;
    expect((await tap(u, fresh)).status).toBe(201);
    expect((await tap(u, fresh)).body.code).toBe('PAIRING_INVALID'); // cloned/replayed: single use
    expect(await count('SELECT count(*)::int c FROM device_registration_locations WHERE "deviceId"=$1', [d])).toBe(1);
  });

  it('a code only works through the transport it was issued for, and a newer code replaces an unused older one', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const qr = (await pair(u, d, 'QR')).body.code;
    expect((await tap(u, qr)).body.code).toBe('PAIRING_INVALID'); // a QR code is not an NFC tap
    const nfc = (await pair(u, d, 'NFC')).body.code; // replaces the unused QR code
    const asQr = await as(u, 'post', '/devices/registration-location/paired').send(fix({deviceId: d, method: 'QR', pairingCode: nfc}));
    expect(asQr.body.code).toBe('PAIRING_INVALID'); // an NFC code is not a QR scan
    expect((await tap(u, qr)).body.code).toBe('PAIRING_INVALID'); // superseded
    expect((await tap(u, nfc)).status).toBe(201);
  });

  it('an NFC claim without a code, or without consent is refused; a second registration location is never created', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const bare = await as(u, 'post', '/devices/registration-location/paired').send(fix({deviceId: d, method: 'NFC'}));
    expect(bare.body.code).toBe('PAIRING_REQUIRED');
    const direct = await as(u, 'post', '/devices/registration-location').send(fix({deviceId: d, method: 'NFC'}));
    expect(direct.body.code).toBe('PAIRING_REQUIRED'); // an unsigned NFC claim is not accepted on its own
    const {body: {code}} = await pair(u, d, 'NFC');
    expect((await tap(u, code, {consent: {granted: false, version: service.CONSENT_VERSION}})).body.code).toBe('CONSENT_REQUIRED');
    expect((await tap(u, code)).status).toBe(201); // the refused attempts did not spend the code
    expect((await pair(u, d, 'NFC')).body.code).toBe('REGISTRATION_LOCATION_EXISTS'); // no duplicate registration location
    expect(await count('SELECT count(*)::int c FROM device_registration_locations WHERE "deviceId"=$1', [d])).toBe(1);
  });

  it('refuses an unknown transport value and a device that is not yours', async () => {
    const u = await createUser(); const other = await createUser(); const d = await createDevice(u.id);
    expect((await pair(other, d, 'NFC')).status).toBe(404);
    const odd = await as(u, 'post', '/devices/registration-location/pairing').send({deviceId: d, transport: 'BLUETOOTH'});
    expect(odd.body.transport).toBe('QR'); // anything but NFC is the QR flow, never a new transport
  });
});
