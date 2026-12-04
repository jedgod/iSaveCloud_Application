/**
 * v8.1 P0 regression tests: billing emergency hardening.
 * Runs against a throwaway scratch database (never an existing one). Opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

const WEBHOOK_TOKEN = 'rc-webhook-test-credential';
const FUTURE = new Date(Date.now() + 30 * 86400000).toISOString();
const PAST = new Date(Date.now() - 30 * 86400000).toISOString();

describeDb('v8.1 billing hardening (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db; // app pool
  let signAccessToken;
  let revenueCatService;
  let subscriberState; // what the stubbed provider "API" currently reports, by app user id
  let providerMode; // 'ok' | 'down' | 'unconfigured'

  async function ensureFixtureSchema() {
    // Mirrors repo migrations (migrations/20260531_billing_industrial_v2.sql, db/migrations/2026_billing_revenuecat.sql).
    await db.query(`
      CREATE TABLE IF NOT EXISTS billing_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id TEXT, category TEXT NOT NULL, action TEXT NOT NULL,
        plan_id TEXT, provider TEXT, status TEXT NOT NULL DEFAULT 'success', ip_address TEXT, country_code TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS revenuecat_webhook_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(), event_id TEXT UNIQUE, event_type TEXT NOT NULL,
        app_user_id TEXT, product_id TEXT, entitlement_id TEXT, payload JSONB NOT NULL,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT now());
    `);
  }

  async function createUser({plan = 'free', status = 'trialing', maxDevices = 1} = {}) {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, email_verified, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file)
       VALUES ($1,$2,TRUE,$3::text,$3::text,$4,$5,3,FALSE)`,
      [id, email, plan, status, maxDevices],
    );
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,$3,$4,$5)`,
      [sid, id, 'x', crypto.randomUUID(), new Date(Date.now() + 86400000)],
    );
    return {id, email, token: signAccessToken({sub: id, email, sid, planId: plan})};
  }

  const userRow = async id => (await db.query('SELECT plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file FROM users WHERE id=$1', [id])).rows[0];
  const eventCount = async () => (await db.query('SELECT count(*)::int AS c FROM revenuecat_webhook_events')).rows[0].c;
  const subsFor = async id => (await db.query(`SELECT * FROM subscriptions WHERE user_id=$1 AND provider='revenuecat'`, [id])).rows;

  const post = (body, {auth = `Bearer ${WEBHOOK_TOKEN}`, path = '/api/v1/webhooks/revenuecat'} = {}) => {
    let r = request(app).post(path);
    if (auth !== null) r = r.set('Authorization', auth);
    return r.send(body);
  };
  const ev = (id, userId, type = 'INITIAL_PURCHASE', extra = {}) => ({event: {id, type, app_user_id: userId, ...extra}});
  const grant = (userId, entitlement, expires = FUTURE, product = 'isavecloud_pro_monthly') => {
    subscriberState[userId] = {entitlements: {[entitlement]: {product_identifier: product, expires_date: expires, purchase_date: new Date().toISOString()}}};
  };

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v81_billing_test');
    process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN = WEBHOOK_TOKEN;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-v81-hardening';
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    ({revenueCatService} = require('../src/services/revenuecat.service'));
    // The app assumes a base users table already exists (Prisma-managed in real deployments); its own bootstrap adds the rest.
    await db.query(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, "createdAt" TIMESTAMP NOT NULL DEFAULT now())`);
    const {initializeDatabase} = require('../src/db');
    const authModule = require('../src/routes/auth');
    await initializeDatabase();
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await ensureFixtureSchema();
    app = require('../src/index').buildApp();
  }, 120000);

  beforeEach(() => {
    subscriberState = {};
    providerMode = 'ok';
    jest.spyOn(revenueCatService, 'getSubscriber').mockImplementation(async userId => {
      if (providerMode === 'down') throw new Error('provider down');
      if (providerMode === 'unconfigured') return {configured: false, subscriber: null};
      return {configured: true, subscriber: subscriberState[userId] || {entitlements: {}}};
    });
  });

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  // ---- Critical A -------------------------------------------------------------------------------------------
  describe('POST /billing/confirm-payment (Critical A)', () => {
    it('never upgrades an authenticated free user, whatever the body claims', async () => {
      const u = await createUser();
      for (const planId of ['enterprise', 'pro', 'basic']) {
        const res = await request(app).post('/api/v1/billing/confirm-payment').set('Authorization', `Bearer ${u.token}`)
          .send({planId, productId: 'isavecloud_enterprise_monthly', billingZip: '12345', email: 'jwonder@isavecloud.com'});
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('PAYMENT_CONFIRMATION_DISABLED');
        expect(res.body.accessToken).toBeUndefined();
      }
      const row = await userRow(u.id);
      expect(row).toMatchObject({plan: 'free', plan_id: 'free', max_devices: 1, card_on_file: false});
      expect(await subsFor(u.id)).toHaveLength(0);
    });

    it('requires authentication and ignores spoofed identity headers (no demo-user fallback)', async () => {
      const before = (await db.query('SELECT count(*)::int c FROM users')).rows[0].c;
      for (const path of ['/api/v1/billing/confirm-payment', '/api/billing/confirm-payment']) {
        await request(app).post(path).send({planId: 'enterprise'}).expect(401);
        await request(app).post(path).set('x-user-id', 'local-demo-user').send({planId: 'enterprise', userId: 'local-demo-user'}).expect(401);
      }
      expect((await db.query('SELECT count(*)::int c FROM users')).rows[0].c).toBe(before); // no user was created
    });
  });

  // ---- Critical B -------------------------------------------------------------------------------------------
  describe('RevenueCat webhook authentication (Critical B)', () => {
    it('is reachable without a user session but rejects missing/wrong credentials', async () => {
      const victim = await createUser({plan: 'pro', status: 'active', maxDevices: 25});
      grant(victim.id, 'pro_access');
      for (const path of ['/api/v1/billing/revenuecat/webhook', '/api/billing/revenuecat/webhook', '/api/v1/webhooks/revenuecat', '/api/webhooks/revenuecat']) {
        const res = await post(ev(`evt_${crypto.randomUUID()}`, victim.id, 'EXPIRATION'), {auth: null, path});
        expect(res.status).toBe(401);
        expect(res.body.error).toBe('Unauthorized'); // not requireAuth's "Missing token": proves it is mounted outside session auth
        expect((await post(ev('evt_x', victim.id), {auth: 'Bearer wrong', path})).status).toBe(401);
      }
      expect((await userRow(victim.id)).plan).toBe('pro');
      expect(await eventCount()).toBe(0);
    });

    it('an ordinary signed-in user cannot use their own session token as webhook credentials', async () => {
      const attacker = await createUser();
      const victim = await createUser({plan: 'pro', status: 'active', maxDevices: 25});
      const res = await post(ev('evt_forge_1', victim.id, 'EXPIRATION'), {auth: `Bearer ${attacker.token}`});
      expect(res.status).toBe(401);
      const self = await post(ev('evt_forge_2', attacker.id, 'INITIAL_PURCHASE', {product_id: 'isavecloud_enterprise_monthly'}), {auth: `Bearer ${attacker.token}`});
      expect(self.status).toBe(401);
      expect((await userRow(attacker.id)).plan).toBe('free');
      expect((await userRow(victim.id)).plan).toBe('pro');
    });

    it('legacy billing router path no longer processes events for session-authenticated callers', async () => {
      const attacker = await createUser();
      const res = await request(app).post('/api/v1/billing/revenuecat/webhook').set('Authorization', `Bearer ${attacker.token}`)
        .send(ev('evt_legacy', attacker.id, 'INITIAL_PURCHASE', {product_id: 'isavecloud_enterprise_monthly', entitlement_id: 'enterprise_access'}));
      expect(res.status).toBe(401);
      expect((await userRow(attacker.id)).plan).toBe('free');
    });

    it('fails closed (503) when the webhook credential is not configured', async () => {
      const saved = process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN;
      delete process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN;
      try {
        const u = await createUser();
        grant(u.id, 'pro_access');
        expect((await post(ev('evt_unconf', u.id), {auth: 'Bearer '})).status).toBe(503);
        expect((await userRow(u.id)).plan).toBe('free');
      } finally {
        process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN = saved;
      }
    });
  });

  // ---- authoritative state, idempotency, ordering --------------------------------------------------------------
  describe('verified reconciliation', () => {
    it('applies the plan the provider reports (not what the payload claims)', async () => {
      const u = await createUser();
      grant(u.id, 'pro_access');
      const res = await post(ev('evt_ok_1', u.id, 'INITIAL_PURCHASE', {product_id: 'isavecloud_enterprise_monthly', entitlement_id: 'enterprise_access'}));
      expect(res.status).toBe(200);
      expect(await userRow(u.id)).toMatchObject({plan: 'pro', plan_id: 'pro', subscription_status: 'active', max_devices: 25, storage_limit_gb: 20, card_on_file: true});
      expect(await subsFor(u.id)).toHaveLength(1);
    });

    it('ignores a forged payload when the provider reports no entitlement', async () => {
      const victim = await createUser();
      const res = await post(ev('evt_forged_payload', victim.id, 'INITIAL_PURCHASE', {product_id: 'isavecloud_enterprise_monthly', entitlement_id: 'enterprise_access'}));
      expect(res.status).toBe(200);
      expect(await userRow(victim.id)).toMatchObject({plan: 'free', max_devices: 1});
      expect(await subsFor(victim.id)).toHaveLength(0);
    });

    it('does not create accounts for unknown app_user_ids', async () => {
      const before = (await db.query('SELECT count(*)::int c FROM users')).rows[0].c;
      grant('ghost-user-1', 'enterprise_access');
      expect((await post(ev('evt_ghost', 'ghost-user-1'))).status).toBe(200);
      expect((await db.query('SELECT count(*)::int c FROM users')).rows[0].c).toBe(before);
    });

    it('is idempotent: a replayed event id changes nothing and creates no extra rows', async () => {
      const u = await createUser();
      grant(u.id, 'basic_access', FUTURE, 'isavecloud_basic_monthly');
      const first = await post(ev('evt_replay', u.id));
      expect(first.body.status).toBe('processed');
      // Even if the provider state changed, a replay of an already-processed id must not re-apply.
      grant(u.id, 'enterprise_access', FUTURE, 'isavecloud_enterprise_monthly');
      const replay = await post(ev('evt_replay', u.id));
      expect(replay.status).toBe(200);
      expect(replay.body.status).toBe('duplicate');
      expect((await userRow(u.id)).plan).toBe('basic');
      expect(await subsFor(u.id)).toHaveLength(1);
    });

    it('serialises concurrent deliveries of the same event (exactly one processes)', async () => {
      const u = await createUser();
      grant(u.id, 'pro_access');
      const results = await Promise.all(Array.from({length: 12}, () => post(ev('evt_concurrent', u.id))));
      expect(results.every(r => r.status === 200)).toBe(true);
      expect(results.filter(r => r.body.status === 'processed')).toHaveLength(1);
      expect(results.filter(r => r.body.status === 'duplicate')).toHaveLength(11);
      expect(await subsFor(u.id)).toHaveLength(1);
      expect(await userRow(u.id)).toMatchObject({plan: 'pro'});
    });

    it('a delayed/out-of-order purchase event cannot restore a cancelled subscription', async () => {
      const u = await createUser();
      grant(u.id, 'pro_access');
      await post(ev('evt_order_purchase', u.id, 'INITIAL_PURCHASE')).expect(200);
      expect((await userRow(u.id)).plan).toBe('pro');

      grant(u.id, 'pro_access', PAST); // subscription lapsed at the provider
      await post(ev('evt_order_expire', u.id, 'EXPIRATION')).expect(200);
      expect(await userRow(u.id)).toMatchObject({plan: 'free', subscription_status: 'expired', max_devices: 1, card_on_file: false});

      // old purchase event is redelivered, and a delayed renewal arrives with a NEW id; provider still says expired
      await post(ev('evt_order_purchase', u.id, 'INITIAL_PURCHASE')).expect(200);
      await post(ev('evt_order_late_renewal', u.id, 'RENEWAL')).expect(200);
      expect((await userRow(u.id)).plan).toBe('free');
    });

    it('downgrade reduces limits but never deletes devices', async () => {
      const u = await createUser({plan: 'pro', status: 'active', maxDevices: 25});
      for (let i = 0; i < 3; i += 1) {
        await db.query(`INSERT INTO devices (id, "userId", name, type, "updatedAt") VALUES ($1,$2,$3,'PHONE',NOW())`, [crypto.randomUUID(), u.id, `d${i}`]);
      }
      subscriberState[u.id] = {entitlements: {}};
      await post(ev('evt_downgrade', u.id, 'EXPIRATION')).expect(200);
      expect(await userRow(u.id)).toMatchObject({plan: 'free', max_devices: 1});
      expect((await db.query('SELECT count(*)::int c FROM devices WHERE "userId"=$1', [u.id])).rows[0].c).toBe(3);
    });

    it('does not flip a free trial account to expired because of an entitlement-less event', async () => {
      const u = await createUser({plan: 'free', status: 'trialing'});
      await post(ev('evt_trial_noop', u.id, 'CANCELLATION')).expect(200);
      expect((await userRow(u.id)).subscription_status).toBe('trialing');
    });

    it('provider outage or missing provider credentials: 503, nothing changed, event NOT consumed so the retry applies', async () => {
      const u = await createUser();
      grant(u.id, 'pro_access');
      for (const mode of ['down', 'unconfigured']) {
        providerMode = mode;
        expect((await post(ev('evt_retry', u.id))).status).toBe(503);
        expect((await userRow(u.id)).plan).toBe('free');
      }
      expect((await db.query(`SELECT count(*)::int c FROM revenuecat_webhook_events WHERE event_id='evt_retry'`)).rows[0].c).toBe(0);
      providerMode = 'ok';
      const retry = await post(ev('evt_retry', u.id));
      expect(retry.body.status).toBe('processed');
      expect((await userRow(u.id)).plan).toBe('pro');
    });

    it('rejects malformed events and acknowledges TEST events without changes', async () => {
      expect((await post({})).status).toBe(400);
      expect((await post({event: {type: 'RENEWAL'}})).status).toBe(400);
      expect((await post({event: {id: "bad id with spaces", type: 'RENEWAL'}})).status).toBe(400);
      const before = await eventCount();
      expect((await post({event: {id: 'evt_test_ping', type: 'TEST', app_user_id: 'x'}})).body.status).toBe('ignored');
      expect(await eventCount()).toBe(before);
    });

    it('TRANSFER events reconcile both sides from provider state', async () => {
      const from = await createUser({plan: 'pro', status: 'active', maxDevices: 25});
      const to = await createUser();
      subscriberState[from.id] = {entitlements: {}};
      grant(to.id, 'pro_access');
      await post({event: {id: 'evt_transfer', type: 'TRANSFER', transferred_from: [from.id], transferred_to: [to.id]}}).expect(200);
      expect((await userRow(from.id)).plan).toBe('free');
      expect((await userRow(to.id)).plan).toBe('pro');
    });
  });
});
