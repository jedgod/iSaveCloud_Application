/**
 * v8.1 P1 regression tests: database entitlement authority, atomic device registration, trial fail-closed,
 * middleware scope. Runs against a throwaway scratch database. Opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v8.1 entitlement authority and device registration (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;

  async function createUser({plan = 'free', status = 'active', maxDevices = 1, trialExpiresAt = null, cardOnFile = false, email} = {}) {
    const id = crypto.randomUUID();
    const mail = email || `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file, trial_expires_at)
       VALUES ($1,$2,'Real Name',TRUE,$3::text,$3::text,$4,$5,3,$6,$7)`,
      [id, mail, plan, status, maxDevices, cardOnFile, trialExpiresAt],
    );
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,$3,$4,$5)`,
      [sid, id, 'x', crypto.randomUUID(), new Date(Date.now() + 86400000)],
    );
    // The token deliberately carries plan claims; the API must ignore them.
    const token = signAccessToken({sub: id, email: mail, sid, planId: 'enterprise', tier: 'ENTERPRISE'});
    return {id, email: mail, token};
  }

  const addDevice = (token, n = crypto.randomUUID().slice(0, 8)) =>
    request(app).post('/api/v1/devices').set('Authorization', `Bearer ${token}`).send({name: `dev-${n}`, type: 'PHONE'});
  const addMobile = (token, serial = crypto.randomUUID().slice(0, 10)) =>
    request(app).post('/api/v1/devices/register-mobile').set('Authorization', `Bearer ${token}`).field('metadata', JSON.stringify({
      platform: 'android', ownershipConfirmed: true, serialNumber: `SN${serial}`, installationId: `inst-${serial}`, deviceFingerprint: `fp-${serial}`,
    }));
  const deviceCount = async id => (await db.query('SELECT count(*)::int c FROM devices WHERE "userId"=$1', [id])).rows[0].c;
  const userRow = async id => (await db.query('SELECT email, name, plan_id, max_devices FROM users WHERE id=$1', [id])).rows[0];

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v81_entitlements_test');
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-v81-hardening';
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    await db.query(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, "createdAt" TIMESTAMP NOT NULL DEFAULT now())`);
    const {initializeDatabase} = require('../src/db');
    const authModule = require('../src/routes/auth');
    await initializeDatabase();
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await db.query(`
      CREATE TABLE IF NOT EXISTS billing_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id TEXT, category TEXT NOT NULL, action TEXT NOT NULL,
        plan_id TEXT, provider TEXT, status TEXT NOT NULL DEFAULT 'success', ip_address TEXT, country_code TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now());`);
    app = require('../src/index').buildApp();

    // Warm lazily-created schema once. The registration routes run CREATE TABLE IF NOT EXISTS on every request; on a
    // brand-new database a concurrent first burst collides inside Postgres (pg_type_typname_nsp_index). Production
    // databases already have these tables, so the race is a cold-start artefact, not part of what is under test.
    const warm = await createUser({plan: 'pro', status: 'active', maxDevices: 5});
    expect((await addDevice(warm.token)).status).toBe(201);
    expect((await addMobile(warm.token)).status).toBe(201);
  }, 120000);

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('stale or forged JWT plan claims cannot bypass limits', () => {
    it('a free account whose token claims enterprise still gets the free device limit', async () => {
      const u = await createUser({plan: 'free', maxDevices: 1});
      expect((await addDevice(u.token)).status).toBe(201);
      const second = await addDevice(u.token);
      expect(second.status).toBe(402);
      expect(second.body.code).toBe('DEVICE_LIMIT_REACHED');
      expect(await deviceCount(u.id)).toBe(1);
    });

    it('a null max_devices falls back to the DATABASE plan, not the token claim', async () => {
      const u = await createUser({plan: 'free', maxDevices: null});
      expect((await addDevice(u.token)).status).toBe(201);
      expect((await addDevice(u.token)).status).toBe(402);
    });

    it('a downgrade takes effect immediately for an already-issued token', async () => {
      const u = await createUser({plan: 'pro', status: 'active', maxDevices: 25});
      expect((await addDevice(u.token)).status).toBe(201);
      expect((await addDevice(u.token)).status).toBe(201);
      await db.query(`UPDATE users SET plan='free', plan_id='free', max_devices=1, subscription_status='expired' WHERE id=$1`, [u.id]);
      const res = await addDevice(u.token); // same token still claims enterprise
      expect(res.status).toBe(402);
      expect(await deviceCount(u.id)).toBe(2); // existing devices are never deleted
    });
  });

  describe('subscription state', () => {
    it('a paid plan with an inactive subscription is refused with 403 SUBSCRIPTION_INACTIVE', async () => {
      const u = await createUser({plan: 'pro', status: 'canceled', maxDevices: 25});
      const res = await addDevice(u.token);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('SUBSCRIPTION_INACTIVE');
      expect(await deviceCount(u.id)).toBe(0);
    });

    it('a lapsed account that reconciliation moved to free keeps the free-tier allowance', async () => {
      const u = await createUser({plan: 'free', status: 'expired', maxDevices: 1});
      expect((await addDevice(u.token)).status).toBe(201);
      expect((await addDevice(u.token)).status).toBe(402);
    });
  });

  describe('atomic per-user registration limits (concurrency)', () => {
    it('POST /devices: parallel requests never exceed the limit', async () => {
      const u = await createUser({plan: 'pro', status: 'active', maxDevices: 3});
      const results = await Promise.all(Array.from({length: 14}, (_, i) => addDevice(u.token, `c${i}`)));
      expect(results.filter(r => r.status === 201)).toHaveLength(3);
      expect(results.filter(r => r.status === 402)).toHaveLength(11);
      expect(results.every(r => [201, 402].includes(r.status))).toBe(true);
      expect(await deviceCount(u.id)).toBe(3);
    });

    it('POST /devices/register-mobile: parallel requests never exceed the limit', async () => {
      const u = await createUser({plan: 'basic', status: 'active', maxDevices: 2});
      const results = await Promise.all(Array.from({length: 10}, () => addMobile(u.token)));
      expect(results.every(r => [201, 402].includes(r.status))).toBe(true);
      expect(results.filter(r => r.status === 201)).toHaveLength(2);
      expect(results.filter(r => r.status === 402)).toHaveLength(8);
      expect(await deviceCount(u.id)).toBe(2);
    });

    it('mobile registration: the same installation registered in parallel creates one device', async () => {
      const u = await createUser({plan: 'pro', status: 'active', maxDevices: 25});
      const results = await Promise.all(Array.from({length: 6}, () => addMobile(u.token, 'same-install')));
      expect(results.filter(r => r.status === 201)).toHaveLength(1);
      // A retry of the same installation now gets the existing registration back (200, replayed) instead of a 409.
      const replays = results.filter(r => r.status === 200);
      expect(replays).toHaveLength(5);
      expect(replays.every(r => r.body.replayed === true)).toBe(true);
      expect(await deviceCount(u.id)).toBe(1);
    });

    it('a failed registration rolls back and does not consume the allowance', async () => {
      const u = await createUser({plan: 'free', maxDevices: 1});
      const invalid = await request(app).post('/api/v1/devices').set('Authorization', `Bearer ${u.token}`).send({name: '', type: 'PHONE'});
      expect(invalid.status).toBe(400); // validation error before any write
      expect(await deviceCount(u.id)).toBe(0);
      expect((await addDevice(u.token)).status).toBe(201);
    });

    it('limits are per user: another account is unaffected', async () => {
      const a = await createUser({plan: 'free', maxDevices: 1});
      const b = await createUser({plan: 'free', maxDevices: 1});
      expect((await addDevice(a.token)).status).toBe(201);
      expect((await addDevice(a.token)).status).toBe(402);
      expect((await addDevice(b.token)).status).toBe(201);
    });
  });

  describe('account data integrity', () => {
    it('device registration never overwrites an existing account email or name', async () => {
      const u = await createUser({plan: 'pro', status: 'active', maxDevices: 5, email: 'real.person@example.com'});
      expect((await addDevice(u.token)).status).toBe(201);
      expect((await addMobile(u.token)).status).toBe(201);
      expect(await userRow(u.id)).toMatchObject({email: 'real.person@example.com', name: 'Real Name'});
    });
  });

  describe('trial enforcement fails closed', () => {
    it('denies protected writes (503) when entitlement state cannot be read, and writes nothing', async () => {
      const u = await createUser({plan: 'pro', status: 'active', maxDevices: 5});
      const original = db.query.bind(db);
      jest.spyOn(db, 'query').mockImplementation((sql, ...rest) =>
        typeof sql === 'string' && /FROM users\s+WHERE id::text = \$1\s+LIMIT 1/.test(sql) && /revenuecat_customer_id/.test(sql)
          ? Promise.reject(new Error('simulated database failure'))
          : original(sql, ...rest));
      const res = await addDevice(u.token);
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('ENTITLEMENT_CHECK_UNAVAILABLE');
      jest.restoreAllMocks();
      expect(await deviceCount(u.id)).toBe(0);
    });

    it('billing/account paths stay reachable while the entitlement lookup is down', async () => {
      const u = await createUser();
      const original = db.query.bind(db);
      jest.spyOn(db, 'query').mockImplementation((sql, ...rest) =>
        typeof sql === 'string' && /FROM users\s+WHERE id::text = \$1\s+LIMIT 1/.test(sql) && /revenuecat_customer_id/.test(sql)
          ? Promise.reject(new Error('simulated database failure'))
          : original(sql, ...rest));
      const res = await request(app).post('/api/v1/billing/confirm-payment').set('Authorization', `Bearer ${u.token}`).send({planId: 'pro'});
      expect(res.status).toBe(403); // reached the (disabled) billing handler, not blocked by the gate
      expect(res.body.code).toBe('PAYMENT_CONFIRMATION_DISABLED');
    });

    it('an expired trial with no payment method still blocks protected writes (402) but allows reads', async () => {
      const u = await createUser({plan: 'free', status: 'trialing', trialExpiresAt: new Date(Date.now() - 86400000)});
      const write = await addDevice(u.token);
      expect(write.status).toBe(402);
      expect(write.body.error).toBe('Trial expired');
      expect((await request(app).get('/api/v1/devices').set('Authorization', `Bearer ${u.token}`)).status).toBe(200);
    });

    it('an expired-trial user can still start checkout and reach billing/account endpoints (subscription recovery)', async () => {
      const u = await createUser({plan: 'free', status: 'trialing', trialExpiresAt: new Date(Date.now() - 86400000)});
      const checkout = await request(app).post('/api/v1/billing/checkout').set('Authorization', `Bearer ${u.token}`).send({planId: 'pro'});
      expect(checkout.status).not.toBe(402); // not blocked by the trial gate
      expect(checkout.body.error).not.toBe('Trial expired');
      expect((await request(app).get('/api/v1/me/entitlements').set('Authorization', `Bearer ${u.token}`)).status).toBe(200);
    });

    it('a forged/invalid token on a protected write is rejected, never accepted', async () => {
      const forged = `${Buffer.from(JSON.stringify({sub: 'x', exp: 9999999999})).toString('base64url')}.${'a'.repeat(43)}`;
      for (const header of [`Bearer ${forged}`, 'Bearer garbage', '']) {
        const r = request(app).post('/api/v1/devices');
        const res = await (header ? r.set('Authorization', header) : r).send({name: 'x', type: 'PHONE'});
        expect(res.status).toBe(401);
      }
    });
  });

  describe('middleware scope', () => {
    it('billing endpoints remain session-protected after narrowing the router-level guard to /billing', async () => {
      for (const path of ['/api/v1/billing/context', '/api/billing/history', '/api/v1/billing/packs/pricing-guide/download']) {
        expect((await request(app).get(path)).status).toBe(401);
      }
      expect((await request(app).post('/api/v1/billing/checkout').send({planId: 'pro'})).status).toBe(401);
    });

    it('the billing page header names the signed-in user, never a placeholder', async () => {
      const u = await createUser({plan: 'pro'});
      await db.query(`UPDATE users SET name = 'Joseph Bounty' WHERE id = $1`, [u.id]);
      const res = await request(app).get('/api/v1/billing/context').set('Authorization', `Bearer ${u.token}`);
      expect(res.status).toBe(200);
      expect(res.body.user).toEqual({id: u.id, name: 'Joseph Bounty', role: 'Account Owner'});
      await db.query(`UPDATE users SET name = '' WHERE id = $1`, [u.id]);
      const unnamed = await request(app).get('/api/v1/billing/context').set('Authorization', `Bearer ${u.token}`);
      expect(unnamed.body.user.name).toBe(u.email); // falls back to the e-mail, not "Local Demo User"
    });

    it('routers mounted after billing still enforce their own authentication', async () => {
      for (const [method, path] of [
        ['get', '/api/v1/mobile/family'],
        ['get', '/api/v1/account/profile'],
        ['post', '/api/v1/ocr/extract-id'],
        ['get', '/api/v1/devices/some-id/ownership-documents'],
        ['get', '/api/v1/account/registration-profile'],
      ]) {
        const res = await request(app)[method](path);
        expect([401, 403]).toContain(res.status);
      }
    });
  });
});
