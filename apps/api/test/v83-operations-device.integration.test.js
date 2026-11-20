/**
 * v8.3 regression tests: operations policies, billing-authority plan overrides, session-bound device identity,
 * backup-chunk quota. Runs in a throwaway scratch database. Opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v8.3 operations policy, device binding, chunk quota (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;
  let resetRateLimits;
  let processRevenueCatEvent;
  let expireAdminOverrides;

  // ---------- fixtures
  async function createSession(userId, {stepUp = true, deviceId = null} = {}) {
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,device_id,client_kind) VALUES($1,$2,'x',$3,$4,$5,$6,'web')`,
      [sid, userId, crypto.randomUUID(), new Date(Date.now() + 86400000), stepUp ? new Date() : null, deviceId],
    );
    return sid;
  }
  async function createUser({role = 'USER', plan = 'free', status = 'active', maxDevices = 5, stepUp = true, email} = {}) {
    const id = crypto.randomUUID();
    const mail = email || `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file)
       VALUES ($1,$2,'Test User',TRUE,$3,$4::text,$4::text,$5,$6,3,$7)`,
      [id, mail, role, plan, status, maxDevices, plan !== 'free'],
    );
    const sid = await createSession(id, {stepUp});
    return {id, email: mail, sid, token: signAccessToken({sub: id, email: mail, sid})};
  }
  const tokenFor = (user, sid) => signAccessToken({sub: user.id, email: user.email, sid});
  async function createDevice(userId, {installationId = null} = {}) {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO devices (id,"userId",name,type,trust_status,registration_metadata,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',$4::jsonb,NOW())`,
      [id, userId, `dev-${id.slice(0, 6)}`, JSON.stringify(installationId ? {installationId} : {})],
    );
    return id;
  }
  const as = (u, method, p, sid) => request(app)[method](p).set('Authorization', `Bearer ${sid ? tokenFor(u, sid) : u.token}`);
  const count = async (sql, params) => (await db.query(sql, params)).rows[0].c;
  const opsAudit = async action => count(`SELECT count(*)::int c FROM operations_audit WHERE action=$1`, [action]);

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83_policy_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v83-hardening-0123456789',
      COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      BACKUP_CHUNK_ROOT: path.join(os.tmpdir(), `isavecloud-v83-chunks-${crypto.randomBytes(4).toString('hex')}`),
    });
    const {Pool} = require('pg');
    const pool = new Pool({connectionString: scratch.url, max: 2});
    const {installSchema} = require('./helpers/schema-install');
    const installed = await installSchema(pool); // THE clean-install path: no skips, no fixture-only patches
    await pool.end();
    db = installed.appPool;
    ({signAccessToken} = require('../src/middleware/auth'));
    ({resetRateLimits} = require('../src/lib/rate-limit'));
    ({processRevenueCatEvent, expireAdminOverrides} = require('../src/lib/billing-reconcile'));
    app = require('../src/index').buildApp();
  }, 240000);

  beforeEach(() => resetRateLimits());
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.OPERATIONS_LIMIT_USER_SEARCH;
    delete process.env.OCR_EXTERNAL_ENABLED;
  });
  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  // ------------------------------------------------------------------------------------------ plan overrides
  describe('plan changes go through the billing authority', () => {
    const override = (actor, target, body) => as(actor, 'patch', `/api/v1/operations/users/${target.id}`).send({action: 'plan', ...body});

    it('only a Super Admin may override a plan, a reason is required, and the denial is audited', async () => {
      const admin = await createUser({role: 'ADMIN'});
      const superAdmin = await createUser({role: 'SUPER_ADMIN'});
      const customer = await createUser();

      const denied = await override(admin, customer, {value: 'pro', reason: 'customer paid by invoice'});
      expect(denied.status).toBe(403);
      expect((await db.query('SELECT plan_id FROM users WHERE id=$1', [customer.id])).rows[0].plan_id).toBe('free');
      expect(await opsAudit('Plan override denied')).toBeGreaterThanOrEqual(1);

      expect((await override(superAdmin, customer, {value: 'pro'})).status).toBe(400); // no reason
      expect((await override(superAdmin, customer, {value: 'pro', reason: 'short'})).status).toBe(400);
      expect((await override(superAdmin, customer, {value: 'pro', reason: 'goodwill upgrade for outage', days: 200})).status).toBe(400);
      expect((await override(superAdmin, customer, {value: 'enterprise-plus', reason: 'goodwill upgrade for outage'})).status).toBe(400);
      expect((await db.query('SELECT plan_id FROM users WHERE id=$1', [customer.id])).rows[0].plan_id).toBe('free');
    });

    it('applies plan, limits, ledger row and an audit event together', async () => {
      const superAdmin = await createUser({role: 'SUPER_ADMIN'});
      const customer = await createUser();
      const res = await override(superAdmin, customer, {value: 'pro', reason: 'goodwill upgrade for the outage', days: 14});
      expect(res.status).toBe(200);
      const user = (await db.query('SELECT plan_id, plan, max_devices, storage_limit_gb, subscription_status FROM users WHERE id=$1', [customer.id])).rows[0];
      expect(user).toMatchObject({plan_id: 'pro', plan: 'pro', max_devices: 25, storage_limit_gb: 20, subscription_status: 'active'});
      const sub = (await db.query(`SELECT plan_id, status, current_period_end FROM subscriptions WHERE user_id=$1 AND provider='admin_override'`, [customer.id])).rows[0];
      expect(sub).toMatchObject({plan_id: 'pro', status: 'active'});
      expect(new Date(sub.current_period_end).getTime()).toBeGreaterThan(Date.now() + 13 * 86400000);
      const event = (await db.query(`SELECT metadata FROM billing_events WHERE user_id=$1 AND action='ADMIN_PLAN_OVERRIDE'`, [customer.id])).rows[0];
      expect(event.metadata).toMatchObject({from: 'free', to: 'pro', reason: 'goodwill upgrade for the outage', actorId: superAdmin.id});
    });

    it('provider reconciliation respects an active override but a higher provider entitlement wins; expiry returns control', async () => {
      const superAdmin = await createUser({role: 'SUPER_ADMIN'});
      const customer = await createUser();
      await override(superAdmin, customer, {value: 'pro', reason: 'goodwill upgrade for the outage', days: 30});
      const event = id => ({id, type: 'RENEWAL', app_user_id: customer.id});
      const provider = entitlements => async () => ({configured: true, subscriber: {entitlements}});
      const future = new Date(Date.now() + 30 * 86400000).toISOString();

      // provider says nothing is subscribed: the override stands
      const r1 = await processRevenueCatEvent({pool: db, event: event('evt_ovr_1'), getSubscriber: provider({})});
      expect(r1.results[0]).toMatchObject({changed: false, reason: 'admin_override_active'});
      expect((await db.query('SELECT plan_id FROM users WHERE id=$1', [customer.id])).rows[0].plan_id).toBe('pro');

      // provider says enterprise: higher than the override, so provider state applies
      await processRevenueCatEvent({pool: db, event: event('evt_ovr_2'), getSubscriber: provider({enterprise_access: {expires_date: future}})});
      expect((await db.query('SELECT plan_id FROM users WHERE id=$1', [customer.id])).rows[0].plan_id).toBe('enterprise');

      // override expires: provider truth (nothing) takes over
      await db.query(`UPDATE users SET plan_id='pro', plan='pro' WHERE id=$1`, [customer.id]);
      await db.query(`UPDATE subscriptions SET current_period_end = NOW() - INTERVAL '1 hour' WHERE user_id=$1 AND provider='admin_override'`, [customer.id]);
      await processRevenueCatEvent({pool: db, event: event('evt_ovr_3'), getSubscriber: provider({})});
      expect((await db.query('SELECT plan_id FROM users WHERE id=$1', [customer.id])).rows[0].plan_id).toBe('free');
      expect((await db.query(`SELECT status FROM subscriptions WHERE user_id=$1 AND provider='admin_override'`, [customer.id])).rows[0].status).toBe('expired');
    });

    it('expireAdminOverrides downgrades expired overrides for accounts with no provider relationship only', async () => {
      const superAdmin = await createUser({role: 'SUPER_ADMIN'});
      const plain = await createUser();
      const subscribed = await createUser();
      await db.query(`UPDATE users SET revenuecat_customer_id='rc_cust' WHERE id=$1`, [subscribed.id]);
      for (const c of [plain, subscribed]) {
        await override(superAdmin, c, {value: 'basic', reason: 'temporary access while billing is fixed'});
        await db.query(`UPDATE subscriptions SET current_period_end = NOW() - INTERVAL '1 minute' WHERE user_id=$1 AND provider='admin_override'`, [c.id]);
      }
      const result = await expireAdminOverrides(db);
      expect(result.downgraded).toContain(plain.id);
      expect(result.downgraded).not.toContain(subscribed.id);
      expect((await db.query('SELECT plan_id, max_devices FROM users WHERE id=$1', [plain.id])).rows[0]).toMatchObject({plan_id: 'free', max_devices: 1});
      expect((await db.query('SELECT plan_id FROM users WHERE id=$1', [subscribed.id])).rows[0].plan_id).toBe('basic'); // left to reconciliation
    });
  });

  // ------------------------------------------------------------------------------------------ search / enumeration / limits
  describe('staff search cannot be used to enumerate customers', () => {
    it('staff: exact email or id only, no listing, no substring or name search; admins keep the broad search', async () => {
      const staff = await createUser({role: 'STAFF'});
      const admin = await createUser({role: 'ADMIN'});
      const customer = await createUser({email: 'zelda.private@example.com'});
      const search = (actor, q) => as(actor, 'get', `/api/v1/operations/users?q=${encodeURIComponent(q)}`);

      expect((await search(staff, '')).body.users).toEqual([]);
      expect((await search(staff, 'zelda')).body.users).toEqual([]);
      expect((await search(staff, 'private@example.com')).body.users).toEqual([]);
      expect((await search(staff, 'Test User')).body.users).toEqual([]);
      const exact = (await search(staff, 'ZELDA.private@example.com')).body.users;
      expect(exact).toHaveLength(1);
      expect(exact[0].id).toBe(customer.id);
      expect(exact[0].email).not.toBe('zelda.private@example.com'); // still masked for staff
      expect((await search(staff, customer.id)).body.users).toHaveLength(1);
      expect((await search(admin, 'zelda')).body.users.length).toBeGreaterThanOrEqual(1);
    });

    it('searches are audited with a fingerprint, never the raw term; support lookup is exact-match too', async () => {
      const staff = await createUser({role: 'STAFF'});
      await createUser({email: 'lookup.target@example.com'});
      const term = 'lookup.target@example.com';
      await as(staff, 'get', `/api/v1/operations/users?q=${encodeURIComponent(term)}`);
      const row = (await db.query(`SELECT target, detail FROM operations_audit WHERE action='Account search' AND actor_id=$1`, [staff.id])).rows[0];
      expect(row.target).toMatch(/^[0-9a-f]{16}$/);
      expect(JSON.stringify(row)).not.toContain('lookup.target');

      expect((await as(staff, 'get', '/api/v1/operations/lookup?q=lookup.tar')).body.matches).toEqual([]); // prefix no longer enumerates
      expect((await as(staff, 'get', `/api/v1/operations/lookup?q=${term}`)).body.matches).toHaveLength(1);
      expect(await opsAudit('Customer lookup searched')).toBeGreaterThanOrEqual(2);
    });

    it('sensitive operations are rate limited per account (429 + Retry-After) and the excess is audited', async () => {
      process.env.OPERATIONS_LIMIT_USER_SEARCH = '3';
      const staff = await createUser({role: 'STAFF'});
      const other = await createUser({role: 'STAFF'});
      const statuses = [];
      for (let i = 0; i < 5; i += 1) statuses.push((await as(staff, 'get', '/api/v1/operations/users?q=x@example.com')).status);
      expect(statuses.slice(0, 3)).toEqual([200, 200, 200]);
      expect(statuses.slice(3)).toEqual([429, 429]);
      const limited = await as(staff, 'get', '/api/v1/operations/users?q=x@example.com');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect((await as(other, 'get', '/api/v1/operations/users?q=x@example.com')).status).toBe(200); // other accounts unaffected
      await new Promise(r => setTimeout(r, 300));
      expect(await opsAudit('Rate limit exceeded')).toBeGreaterThanOrEqual(1);
    });
  });

  // ------------------------------------------------------------------------------------------ approvals + races
  describe('approvals and atomic administrative actions', () => {
    it('approvals need a fresh step-up on the approver\'s own session', async () => {
      const stale = await createUser({role: 'ADMIN', stepUp: false});
      const res = await as(stale, 'post', `/api/v1/operations/records/${crypto.randomUUID()}/decision`).send({decision: 'APPROVED'});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('STEP_UP_REQUIRED');

      const fresh = await createUser({role: 'ADMIN', stepUp: true});
      const passed = await as(fresh, 'post', `/api/v1/operations/records/${crypto.randomUUID()}/decision`).send({decision: 'APPROVED'});
      expect(passed.status).toBe(404); // got past authorization; the record simply does not exist
    });

    it('parallel quota requests for one customer create exactly one pending request', async () => {
      const staff = await createUser({role: 'STAFF'});
      const customer = await createUser();
      const verify = await as(staff, 'post', '/api/v1/operations/lookup/verify').send({userId: customer.id, method: 'email_code', confirmed: true});
      expect(verify.status).toBe(201);
      const body = {userId: customer.id, grant: verify.body.grant, quotaGb: 50, reason: 'Business or work need', customerConfirmed: true};
      const results = await Promise.all(Array.from({length: 8}, () => as(staff, 'post', '/api/v1/operations/quota-requests').send(body)));
      expect(results.filter(r => r.status === 201)).toHaveLength(1);
      expect(results.filter(r => r.status === 409)).toHaveLength(7);
      expect(await count(`SELECT count(*)::int c FROM operations_records WHERE kind='review' AND status='PENDING' AND payload->>'userId'=$1`, [customer.id])).toBe(1);
    });
  });

  // ------------------------------------------------------------------------------------------ OCR
  describe('identity documents are not sent to an external processor by default', () => {
    it('OCR is disabled unless explicitly enabled', async () => {
      const u = await createUser();
      const off = await as(u, 'post', '/api/v1/ocr/extract-id').send({dataUrl: 'data:image/png;base64,AAAA'});
      expect(off.status).toBe(503);
      expect(off.body.code).toBe('OCR_EXTERNAL_DISABLED');
      process.env.OCR_EXTERNAL_ENABLED = 'true';
      const on = await as(u, 'post', '/api/v1/ocr/extract-id').send({dataUrl: 'not-a-data-url'});
      expect(on.status).toBe(400); // past the gate, rejected by input validation
    });
  });

  // ------------------------------------------------------------------------------------------ chunk quota
  describe('backup chunks cannot exceed an atomic storage reservation', () => {
    const chunk = (u, backupId, index, bytes, extra = {}) => {
      const buffer = Buffer.alloc(bytes, index + 1);
      const metadata = {checksum: crypto.createHash('sha256').update(buffer).digest('hex'), chunkIndex: index, totalChunks: 10, ...extra};
      return as(u, 'post', `/api/v1/backups/${backupId}/chunks`).field('metadata', JSON.stringify(metadata)).attach('chunk', buffer, 'c.bin');
    };
    async function backupFor(u) {
      const device = await createDevice(u.id);
      const id = crypto.randomUUID();
      await db.query(`INSERT INTO device_backups (id,"userId","deviceId","backupType","fileKey","sizeBytes","updatedAt") VALUES ($1,$2,$3,'FULL','k',1,NOW())`, [id, u.id, device]);
      return id;
    }

    it('chunks must fit the reserved total; the reservation is made once, atomically, through the quota authority', async () => {
      const u = await createUser({plan: 'pro'});
      const backupId = await backupFor(u);
      expect((await chunk(u, backupId, 0, 60, {totalBytes: 100})).status).toBe(201);
      const over = await chunk(u, backupId, 1, 60, {totalBytes: 100});
      expect(over.status).toBe(413);
      expect(over.body.code).toBe('BACKUP_RESERVATION_EXCEEDED');
      expect((await chunk(u, backupId, 1, 40, {totalBytes: 100})).status).toBe(201); // exactly fills the reservation
      expect((await chunk(u, backupId, 0, 60, {totalBytes: 100})).status).toBe(201); // retrying an existing chunk is idempotent
      expect(await count(`SELECT count(*)::int c FROM storage_reservations WHERE backup_id=$1 AND status='ACTIVE'`, [backupId])).toBe(1);
    });

    it('parallel chunks can never jointly exceed the reservation, and parallel first chunks reserve once', async () => {
      const u = await createUser({plan: 'pro'});
      const backupId = await backupFor(u);
      const results = await Promise.all(Array.from({length: 6}, (_, i) => chunk(u, backupId, i, 40, {totalBytes: 100})));
      expect(results.every(r => [201, 413].includes(r.status))).toBe(true);
      expect(results.filter(r => r.status === 201)).toHaveLength(2); // 2 x 40 = 80 <= 100 < 120
      const stored = await count(`SELECT COALESCE(SUM(size_bytes),0)::int c FROM backup_chunks WHERE backup_id=$1`, [backupId]);
      expect(stored).toBeLessThanOrEqual(100);
      expect(await count(`SELECT count(*)::int c FROM storage_reservations WHERE backup_id=$1 AND status='ACTIVE'`, [backupId])).toBe(1);
    });

    it('plan allowance and subscription status are enforced by the same authority', async () => {
      const pro = await createUser({plan: 'pro'});
      const hugeBackup = await backupFor(pro);
      const tooBig = await chunk(pro, hugeBackup, 0, 10, {totalBytes: 50 * 1024 ** 3}); // pro allows 20 GB
      expect(tooBig.status).toBe(413);
      expect(tooBig.body.code).toBe('BACKUP_QUOTA_EXCEEDED');

      const lapsed = await createUser({plan: 'free', status: 'expired'});
      const lapsedBackup = await backupFor(lapsed);
      const refused = await chunk(lapsed, lapsedBackup, 0, 10, {totalBytes: 100});
      expect(refused.status).toBe(402);
      expect(refused.body.code).toBe('BACKUP_SUBSCRIPTION_REQUIRED');
      expect(await count(`SELECT count(*)::int c FROM backup_chunks WHERE backup_id=ANY($1::text[])`, [[hugeBackup, lapsedBackup]])).toBe(0);
    });

    it('invalid chunk indexes are rejected', async () => {
      const u = await createUser({plan: 'pro'});
      const backupId = await backupFor(u);
      expect((await chunk(u, backupId, 12, 10, {totalBytes: 100})).status).toBe(400); // index >= totalChunks
      expect((await chunk(u, backupId, 0, 10, {totalBytes: 100, totalChunks: 1000000})).status).toBe(400);
    });
  });

  // ------------------------------------------------------------------------------------------ device binding
  describe('session-bound device identity', () => {
    it('enrolling a device (register-mobile) binds the enrolling session to it, server-side', async () => {
      const u = await createUser({plan: 'pro'});
      const res = await as(u, 'post', '/api/v1/devices/register-mobile').field('metadata', JSON.stringify({
        platform: 'android', ownershipConfirmed: true, serialNumber: 'SNBIND0001', installationId: 'inst-bind-1', deviceFingerprint: 'fp-bind-1',
      }));
      expect(res.status).toBe(201);
      expect((await db.query('SELECT device_id FROM auth_sessions WHERE id=$1', [u.sid])).rows[0].device_id).toBe(res.body.id);
    });

    it('same-device blocking uses the server-bound device; a client cannot remove or redirect the restriction', async () => {
      const u = await createUser();
      const phone = await createDevice(u.id);
      const tablet = await createDevice(u.id);
      const boundSid = await createSession(u.id, {deviceId: phone});
      const cmd = (sid, target, extra = {}, headers = {}) =>
        as(u, 'post', `/api/v1/devices/${target}/commands`, sid).set('Idempotency-Key', crypto.randomUUID()).set(headers).send({commandType: 'REMOTE_LOCK', ...extra});

      expect((await cmd(boundSid, phone)).status).toBe(403); // no client claim at all
      expect((await cmd(boundSid, phone, {currentDeviceId: tablet}, {'x-current-device-id': tablet})).status).toBe(403); // lying does not help
      expect((await cmd(boundSid, tablet)).status).toBe(202); // acting on ANOTHER device is fine
      // an unbound session (web) declaring itself as the target is still restricted (declared ids only add restrictions)
      expect((await cmd(u.sid, phone, {currentDeviceId: phone})).status).toBe(403);
      expect((await cmd(u.sid, phone)).status).toBe(202); // web with no device: allowed
    });

    it('an ALLOW decision (store-data) cannot be obtained by declaring a device id', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const boundSid = await createSession(u.id, {deviceId: device});
      const store = (sid, extra = {}) => as(u, 'post', `/api/v1/mobile/devices/${device}/store-data`, sid).send({currentDeviceId: device, ...extra});

      const declared = await store(u.sid); // unbound session claiming to be the device
      expect(declared.status).toBe(403);
      expect(declared.body.error).toBe('INVALID_SOURCE_DEVICE');
      const bound = await store(boundSid);
      expect(bound.body.error).not.toBe('INVALID_SOURCE_DEVICE'); // authorised by the server-side binding; later validation may still reject the payload
    });

    it('bind-session needs fresh authentication and the enrolled installation id; another user\'s device is never bindable', async () => {
      const u = await createUser({stepUp: false});
      const other = await createUser();
      const device = await createDevice(u.id, {installationId: 'inst-ok'});
      const foreign = await createDevice(other.id, {installationId: 'inst-foreign'});
      const bind = (target, installationId, user = u) => as(user, 'post', `/api/v1/devices/${target}/bind-session`).send({installationId});

      const noStepUp = await bind(device, 'inst-ok');
      expect(noStepUp.status).toBe(403);
      expect(noStepUp.body.code).toBe('STEP_UP_REQUIRED');

      await db.query(`UPDATE auth_sessions SET last_step_up_at=NOW() WHERE id=$1`, [u.sid]);
      expect((await bind(device, 'wrong-installation')).status).toBe(404);
      expect((await bind(foreign, 'inst-foreign')).status).toBe(404); // not the caller's device
      expect((await bind(device, '')).status).toBe(400);
      expect((await db.query('SELECT device_id FROM auth_sessions WHERE id=$1', [u.sid])).rows[0].device_id).toBeNull();

      expect((await bind(device, 'inst-ok')).status).toBe(200);
      expect((await db.query('SELECT device_id FROM auth_sessions WHERE id=$1', [u.sid])).rows[0].device_id).toBe(device);
      const actions = (await db.query(`SELECT action FROM device_audit_logs WHERE "userId"=$1`, [u.id])).rows.map(r => r.action);
      expect(actions).toEqual(expect.arrayContaining(['DEVICE_SESSION_BOUND', 'DEVICE_SESSION_BIND_DENIED']));
    });

    it('operations: device revocation hits only sessions bound to that device; account-wide revocation is a separate, authorised, audited action', async () => {
      const admin = await createUser({role: 'ADMIN'});
      const superAdmin = await createUser({role: 'SUPER_ADMIN'});
      const owner = await createUser();
      const phone = await createDevice(owner.id);
      const tablet = await createDevice(owner.id);
      const sPhone = await createSession(owner.id, {deviceId: phone});
      const sTablet = await createSession(owner.id, {deviceId: tablet});
      const sWeb = owner.sid; // unbound
      const live = async sid => (await db.query('SELECT revoked_at FROM auth_sessions WHERE id=$1', [sid])).rows[0].revoked_at === null;

      const scoped = await as(admin, 'post', '/api/v1/operations/devices/revoke-sessions').send({deviceIds: [phone]});
      expect(scoped.status).toBe(200);
      expect(scoped.body.revoked).toBe(1);
      expect([await live(sPhone), await live(sTablet), await live(sWeb)]).toEqual([false, true, true]);

      // account-wide: needs a reason, a fresh step-up, and respects the administrator rule
      expect((await as(admin, 'post', '/api/v1/operations/accounts/revoke-sessions').send({userId: owner.id})).status).toBe(400);
      const stale = await createUser({role: 'ADMIN', stepUp: false});
      expect((await as(stale, 'post', '/api/v1/operations/accounts/revoke-sessions').send({userId: owner.id, reason: 'suspected account takeover'})).body.code).toBe('STEP_UP_REQUIRED');
      expect((await as(admin, 'post', '/api/v1/operations/accounts/revoke-sessions').send({userId: superAdmin.id, reason: 'attempting to sign out a super admin'})).status).toBeGreaterThanOrEqual(403);
      const all = await as(admin, 'post', '/api/v1/operations/accounts/revoke-sessions').send({userId: owner.id, reason: 'suspected account takeover'});
      expect(all.status).toBe(200);
      expect([await live(sTablet), await live(sWeb)]).toEqual([false, false]);
      expect(await opsAudit('Account sessions revoked')).toBe(1);
    });
  });
});
