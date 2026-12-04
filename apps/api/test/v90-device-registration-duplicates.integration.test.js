/**
 * v9.0: device registration refuses identifiers that cannot be genuine, and catches double registration by IMEI or serial number
 * on both registration routes. Throwaway scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const {luhnValid} = require('../src/lib/device-identifier-quality');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v9.0 device registration: identifier quality and duplicate detection (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;

  async function createUser() {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file)
       VALUES ($1,$2,'Reg User',TRUE,'USER','pro','pro','active',25,3,TRUE)`,
      [id, email],
    );
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`,
      [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)],
    );
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  const imeiFor = () => {
    const body = `35${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`;
    for (let d = 0; d < 10; d += 1) if (luhnValid(`${body}${d}`)) return `${body}${d}`;
    throw new Error('unreachable');
  };
  const serialFor = () => `RS${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const typed = (u, body) => request(app).post('/api/v1/devices').set('Authorization', `Bearer ${u.token}`).send({name: 'Phone', type: 'PHONE', ...body});
  const mobile = (u, meta) => request(app).post('/api/v1/devices/register-mobile').set('Authorization', `Bearer ${u.token}`)
    .field('metadata', JSON.stringify({platform: 'android', ownershipConfirmed: true, installationId: `inst-${crypto.randomUUID()}`, ...meta}));
  const count = async (sql, params = []) => (await db.query(sql, params)).rows[0].c;
  const devicesOf = (u) => count(`SELECT count(*)::int c FROM devices WHERE "userId"=$1`, [u.id]);
  const disputesBy = (u) => count(`SELECT count(*)::int c FROM device_ownership_disputes WHERE "claimantUserId"=$1`, [u.id]);

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v90_dupes_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v90-duplicates',
      DEVICE_REGISTRATION_RATE_LIMIT_PER_HOUR: '200',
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
    await require('../src/lib/device-conflicts').ensureDeviceConflictSchema();
    app = require('../src/index').buildApp();
  }, 180000);

  afterAll(async () => {
    try { await db?.end(); } finally { await scratch?.drop(); }
  }, 60000);

  describe('identifiers that cannot be genuine are refused, not claimed', () => {
    it.each([
      ['IMEI with a wrong check digit', {imei: '123456789012345'}],
      ['IMEI of all zeros', {imei: '000000000000000'}],
      ['IMEI that is too short', {imei: '35209900176148'}],
      ['serial number "N/A"', {serialNumber: 'N/A'}],
      ['serial number "unknown"', {serialNumber: 'unknown'}],
      ['serial number "To Be Filled By O.E.M."', {serialNumber: 'To Be Filled By O.E.M.'}],
      ['serial number of zeros', {serialNumber: '00000000'}],
      ['serial number that is a plain run', {serialNumber: '123456789'}],
      ['serial number that is too short', {serialNumber: 'AB12'}],
    ])('%s is refused on both routes and nothing is stored', async (_label, ids) => {
      const u = await createUser();
      const a = await typed(u, ids);
      expect([a.status, a.body.code]).toEqual([400, 'IDENTIFIER_INVALID']);
      const b = await mobile(u, ids);
      expect([b.status, b.body.code]).toEqual([400, 'IDENTIFIER_INVALID']);
      expect(await devicesOf(u)).toBe(0);
      expect(await count(`SELECT count(*)::int c FROM device_identifier_registry WHERE "userId"=$1`, [u.id])).toBe(0);
    });

    it('two unrelated people typing the same placeholder no longer open an ownership dispute against each other', async () => {
      const a = await createUser(); const b = await createUser();
      expect((await typed(a, {serialNumber: 'N/A'})).status).toBe(400);
      expect((await typed(b, {serialNumber: 'N/A'})).status).toBe(400);
      expect(await disputesBy(a)).toBe(0);
      expect(await disputesBy(b)).toBe(0);
    });

    it('registering with NO identifiers is still fine (they are optional), for two different people alike', async () => {
      const a = await createUser(); const b = await createUser();
      expect((await typed(a, {})).status).toBe(201);
      expect((await typed(b, {})).status).toBe(201);
      expect((await mobile(a, {})).status).toBe(201);
    });

    it('a genuine-shaped IMEI and serial are accepted, and the message names the problem when not', async () => {
      const u = await createUser();
      expect((await typed(u, {imei: imeiFor(), serialNumber: serialFor()})).status).toBe(201);
      const bad = await typed(u, {serialNumber: 'N/A'});
      expect(bad.body.error).toMatch(/placeholder/i);
    });
  });

  describe('double registration by IMEI', () => {
    it('the same account registering the same IMEI twice gets DEVICE_ALREADY_REGISTERED and still has one device', async () => {
      const u = await createUser(); const imei = imeiFor();
      const first = await typed(u, {imei});
      expect(first.status).toBe(201);
      const again = await typed(u, {imei});
      expect([again.status, again.body.code, again.body.deviceId]).toEqual([409, 'DEVICE_ALREADY_REGISTERED', first.body.id]);
      expect(await devicesOf(u)).toBe(1);
    });

    it('another account presenting that IMEI is refused neutrally and a dispute is opened (the owner is not named)', async () => {
      const owner = await createUser(); const other = await createUser(); const imei = imeiFor();
      const first = await typed(owner, {imei});
      const clash = await typed(other, {imei});
      expect([clash.status, clash.body.code]).toEqual([409, 'DEVICE_REGISTRATION_CONFLICT']);
      expect(JSON.stringify(clash.body)).not.toContain(owner.id);
      expect(JSON.stringify(clash.body)).not.toContain(first.body.id);
      expect(await devicesOf(other)).toBe(0);
      expect(await disputesBy(other)).toBe(1);
    });

    it('the same IMEI written with spaces or dashes on the mobile route is the same device', async () => {
      const owner = await createUser(); const other = await createUser(); const imei = imeiFor();
      expect((await mobile(owner, {imei})).status).toBe(201);
      const dashed = `${imei.slice(0, 2)}-${imei.slice(2, 8)}-${imei.slice(8, 14)}-${imei.slice(14)}`;
      expect((await mobile(other, {imei: dashed})).body.code).toBe('DEVICE_REGISTRATION_CONFLICT');
    });

    it("a dual-SIM phone's second IMEI is also its identity: it cannot be registered as another account's first IMEI", async () => {
      const owner = await createUser(); const other = await createUser(); const imei1 = imeiFor(); const imei2 = imeiFor();
      expect((await mobile(owner, {imei: imei1, imei2})).status).toBe(201);
      expect((await typed(other, {imei: imei2})).body.code).toBe('DEVICE_REGISTRATION_CONFLICT');
      expect((await mobile(other, {imei: imei2})).body.code).toBe('DEVICE_REGISTRATION_CONFLICT');
    });

    it('the same IMEI cannot be used for both slots of one registration', async () => {
      const u = await createUser(); const imei = imeiFor();
      const res = await mobile(u, {imei, imei2: imei});
      expect([res.status, res.body.code]).toEqual([400, 'IDENTIFIER_INVALID']);
    });

    it('the typed route and the mobile route see each other', async () => {
      const owner = await createUser(); const other = await createUser(); const imei = imeiFor();
      expect((await typed(owner, {imei})).status).toBe(201);
      expect((await mobile(other, {imei})).body.code).toBe('DEVICE_REGISTRATION_CONFLICT');
    });
  });

  describe('double registration by serial number', () => {
    it('case, spaces and punctuation do not make a different serial', async () => {
      const u = await createUser(); const owner = await createUser();
      const serial = 'R58M30ABCDE';
      const first = await typed(owner, {serialNumber: serial});
      expect(first.status).toBe(201);
      for (const variant of ['r58m30abcde', 'R58M-30ABCDE', ' R58M 30 ABCDE ', 'r58m30.abcde']) {
        const clash = await typed(u, {serialNumber: variant});
        expect([variant, clash.status, clash.body.code]).toEqual([variant, 409, 'DEVICE_REGISTRATION_CONFLICT']);
      }
      expect(await devicesOf(u)).toBe(0);
    });

    it('the same account re-registering the same serial is told it already has the device', async () => {
      const u = await createUser(); const serial = serialFor();
      const first = await typed(u, {serialNumber: serial});
      const again = await typed(u, {serialNumber: serial.toLowerCase()});
      expect([again.status, again.body.code, again.body.deviceId]).toEqual([409, 'DEVICE_ALREADY_REGISTERED', first.body.id]);
    });

    it('a matching serial is enough to clash even when the IMEI is different', async () => {
      const owner = await createUser(); const other = await createUser(); const serial = serialFor();
      expect((await typed(owner, {serialNumber: serial, imei: imeiFor()})).status).toBe(201);
      expect((await typed(other, {serialNumber: serial, imei: imeiFor()})).body.code).toBe('DEVICE_REGISTRATION_CONFLICT');
      expect(await devicesOf(other)).toBe(0);
    });

    it('a failed duplicate leaves no half-registered device or stray claim behind', async () => {
      const owner = await createUser(); const other = await createUser(); const serial = serialFor(); const freshImei = imeiFor();
      await typed(owner, {serialNumber: serial});
      await typed(other, {serialNumber: serial, imei: freshImei}); // refused on the serial
      // the IMEI it also presented was rolled back with the rest, so the real owner of that IMEI is not blocked by the failed attempt
      expect((await typed(await createUser(), {imei: freshImei})).status).toBe(201);
    });
  });

  describe('retries and races', () => {
    it('two identical requests at the same moment produce one device', async () => {
      const u = await createUser(); const imei = imeiFor();
      const [a, b] = await Promise.all([typed(u, {imei}), typed(u, {imei})]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(await devicesOf(u)).toBe(1);
    });

    it('two different accounts racing for one IMEI: exactly one wins', async () => {
      const a = await createUser(); const b = await createUser(); const imei = imeiFor();
      const [ra, rb] = await Promise.all([typed(a, {imei}), typed(b, {imei})]);
      expect([ra.status, rb.status].sort()).toEqual([201, 409]);
      expect((await devicesOf(a)) + (await devicesOf(b))).toBe(1);
    });

    it('a retried mobile registration (same installation) returns the existing device instead of a second one', async () => {
      const u = await createUser(); const installationId = `inst-${crypto.randomUUID()}`;
      const first = await mobile(u, {installationId, imei: imeiFor()});
      const retry = await mobile(u, {installationId});
      expect(first.status).toBe(201);
      expect([retry.status, retry.body.id, retry.body.replayed]).toEqual([200, first.body.id, true]);
      expect(await devicesOf(u)).toBe(1);
    });
  });
});
