/**
 * v8.2 regression tests: recovery + authorization hardening.
 * Runs against a throwaway scratch database built from the repo's own Prisma migrations. Opt in with RUN_DB_TESTS=1.
 * Never touches isavecloud_test.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v8.2 recovery and authorization (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;

  // ---------- fixtures
  async function createUser({plan = 'pro', status = 'active', maxDevices = 25, role = 'USER', stepUp = true, trialExpiresAt = null} = {}) {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file, trial_expires_at)
       VALUES ($1,$2,'Test User',TRUE,$3,$4::text,$4::text,$5,$6,3,$7,$8)`,
      [id, email, role, plan, status, maxDevices, plan !== 'free', trialExpiresAt],
    );
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,$3,$4,$5,$6)`,
      [sid, id, 'x', crypto.randomUUID(), new Date(Date.now() + 86400000), stepUp ? new Date() : null],
    );
    return {id, email, sid, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId, {trust = 'verified', name = 'dev'} = {}) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE',$4,NOW())`, [id, userId, `${name}-${id.slice(0, 6)}`, trust]);
    return id;
  }
  async function createCase(userId, deviceId, status = 'OPEN') {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN',$4)`, [id, userId, deviceId, status]);
    await db.query(`INSERT INTO recovery_evidence (id,"recoveryCaseId","deviceId",type,title) VALUES ($1,$2,$3,'NOTE','Existing evidence')`, [crypto.randomUUID(), id, deviceId]);
    return id;
  }
  const auth = u => ({Authorization: `Bearer ${u.token}`});
  // Same as request(app)[method](path).set(auth), but logs the body of any 5xx so failures are diagnosable.
  const as = (u, method, path) => {
    const test = request(app)[method](path).set(auth(u));
    const originalThen = test.then.bind(test);
    test.then = (resolve, reject) => originalThen(res => {
      if (res.status >= 500 && process.env.V82_DEBUG === '1') console.log('HTTP5XX', method.toUpperCase(), path, JSON.stringify(res.body));
      return resolve ? resolve(res) : res;
    }, reject);
    return test;
  };
  const auditActions = async userId => (await db.query(`SELECT action FROM device_audit_logs WHERE "userId"=$1`, [userId])).rows.map(r => r.action);
  const count = async (sql, params) => (await db.query(sql, params)).rows[0].c;
  const caseCount = userId => count(`SELECT count(*)::int c FROM recovery_cases WHERE "userId"=$1`, [userId]);
  const deviceCount = userId => count(`SELECT count(*)::int c FROM devices WHERE "userId"=$1`, [userId]);
  const mobile = (u, serial = crypto.randomUUID().slice(0, 10)) =>
    as(u, 'post', '/api/v1/devices/register-mobile').field('metadata', JSON.stringify({
      platform: 'android', ownershipConfirmed: true, serialNumber: `SN${serial}`, installationId: `inst-${serial}`, deviceFingerprint: `fp-${serial}`,
    }));

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v82_recovery_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v82-hardening',
      COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      RECOVERY_BACKUPS_S3_BUCKET: 'test-bucket',
      AWS_REGION: 'us-east-1',
      AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST',
      AWS_SECRET_ACCESS_KEY: 'test-secret-test-secret-test-secret-12',
      OCR_RATE_LIMIT_MAX: '3',
      REGISTRATION_UPLOAD_MAX_PER_USER: '2',
      OPERATIONS_LOOKUP_GRANTS_PER_HOUR: '2',
    });
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    await applyRepoMigrations(db);
    const {initializeDatabase} = require('../src/db');
    const authModule = require('../src/routes/auth');
    await initializeDatabase();
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await require('../src/services/ownership-documents').ensureOwnershipDocumentSchema(db); // lazily-created table that a repo migration extends
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    // 2026_billing_revenuecat.sql cannot apply to this schema (declares user_subscriptions.user_id UUID REFERENCES users(id), but users.id is TEXT).
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']}); // repo SQL migrations: step-up columns on auth_sessions, billing, parity, ...
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await addUpdatedAtDefaults(db);
    // recovery.js reads/writes backup_transfers, but no repo schema source creates it (Prisma migrations create "BackupTransfer").
    await db.query(`CREATE TABLE IF NOT EXISTS backup_transfers (id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "sourceDeviceId" TEXT NOT NULL, "targetDeviceId" TEXT NOT NULL, "backupId" TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'QUEUED', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT NOW(), "completedAt" TIMESTAMP(3))`);
    await db.query(`
      CREATE TABLE IF NOT EXISTS billing_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id TEXT, category TEXT NOT NULL, action TEXT NOT NULL,
        plan_id TEXT, provider TEXT, status TEXT NOT NULL DEFAULT 'success', ip_address TEXT, country_code TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now());`);
    app = require('../src/index').buildApp();
  }, 180000);

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  // ------------------------------------------------------------------------------------------------ (7) cold start
  // Deliberately the FIRST tests: no schema warm-up has happened, so request-time DDL would race here.
  describe('cold-start registration (no request-time schema races)', () => {
    it('a concurrent first burst of registrations on a brand-new database never fails with a 500', async () => {
      const u = await createUser({plan: 'pro', maxDevices: 3});
      const results = await Promise.all([
        ...Array.from({length: 8}, () => mobile(u)),
        ...Array.from({length: 6}, (_, i) => as(u, 'post', '/api/v1/devices').send({name: `d${i}`, type: 'PHONE'})),
      ]);
      expect(results.every(r => [201, 402].includes(r.status))).toBe(true);
      expect(await deviceCount(u.id)).toBe(3); // limit still exact under the race
    });
  });

  // ------------------------------------------------------------------------------------------------ (1) cross-user / cross-device
  describe('cross-user and cross-device authorization', () => {
    it('another user cannot read, activate, stop, close, or download from someone else\'s case/backup', async () => {
      const owner = await createUser();
      const intruder = await createUser();
      const device = await createDevice(owner.id);
      const caseId = await createCase(owner.id, device);
      const backupId = crypto.randomUUID();
      await db.query(`INSERT INTO device_backups (id,"userId","deviceId","backupType","fileKey","sizeBytes","updatedAt") VALUES ($1,$2,$3,'FULL',$4,10,NOW())`, [backupId, owner.id, device, `${owner.id}/b.bin`]);

      expect((await as(intruder, 'get', `/api/v1/recovery/cases/${caseId}`)).status).toBe(404);
      expect((await as(intruder, 'get', `/api/v1/recovery/cases/${caseId}/evidence`)).status).toBe(404);
      expect((await as(intruder, 'post', `/api/v1/recovery/cases/${caseId}/lost-mode`).send({})).status).toBe(404);
      expect((await as(intruder, 'post', `/api/v1/recovery/cases/${caseId}/lost-mode/stop`).send({})).status).toBe(404);
      expect((await as(intruder, 'patch', `/api/v1/recovery/cases/${caseId}/close`)).status).toBe(404);
      expect((await as(intruder, 'patch', `/api/v1/recovery/cases/${caseId}/recovered`)).status).toBe(404);
      expect((await as(intruder, 'post', `/api/v1/recovery/backups/${backupId}/signed-download-url`).send({})).status).toBe(404);
      expect((await as(intruder, 'post', '/api/v1/recovery/report').send({deviceId: device, type: 'STOLEN', description: 'x'})).status).toBe(404);
      expect((await as(intruder, 'post', '/api/v1/recovery/locations').send({recoveryCaseId: caseId, deviceId: device, lat: 1, lng: 1})).status).toBe(404);

      expect(await count(`SELECT count(*)::int c FROM recovery_cases WHERE id=$1 AND status='OPEN'`, [caseId])).toBe(1); // untouched
      expect(await count(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1`, [device])).toBe(0);
      expect((await auditActions(intruder.id)).some(a => a.startsWith('LOST_MODE_DENIED') || a.startsWith('RECOVERY_REPORT_DENIED'))).toBe(true);
    });

    it('an object key chosen by the client cannot be used to sign a URL for someone else\'s object', async () => {
      const owner = await createUser();
      const victim = await createUser();
      const device = await createDevice(owner.id);
      const backupId = crypto.randomUUID();
      await db.query(`INSERT INTO device_backups (id,"userId","deviceId","backupType","fileKey","sizeBytes","updatedAt") VALUES ($1,$2,$3,'FULL',$4,10,NOW())`, [backupId, owner.id, device, `${owner.id}/mine.bin`]);

      const forged = await as(owner, 'post', `/api/v1/recovery/backups/${backupId}/signed-download-url`).send({objectKey: `${victim.id}/secret.bin`});
      expect(forged.status).toBe(403);
      expect(forged.body.signedUrl).toBeUndefined();

      const ok = await as(owner, 'post', `/api/v1/recovery/backups/${backupId}/signed-download-url`).send({objectKey: `${owner.id}/mine.bin`});
      expect(ok.status).toBe(200);
      expect(ok.body.signedUrl).toContain(`${owner.id}/mine.bin`);
      expect(ok.body.signedUrl).not.toContain(victim.id);

      const noKey = await as(owner, 'post', `/api/v1/recovery/backups/${backupId}/signed-download-url`).send({});
      expect(noKey.body.signedUrl).toContain(`${owner.id}/mine.bin`);
      const actions = await auditActions(owner.id);
      expect(actions).toEqual(expect.arrayContaining(['BACKUP_DOWNLOAD_DENIED:KEY_MISMATCH', 'BACKUP_DOWNLOAD_URL_ISSUED']));
    });

    it('lost-mode status reports from another user are rejected and cannot tamper with commands or inject evidence', async () => {
      const owner = await createUser();
      const attacker = await createUser();
      const device = await createDevice(owner.id);
      const caseId = await createCase(owner.id, device);
      const commandId = crypto.randomUUID();
      await db.query(
        `INSERT INTO device_commands (id,"userId","deviceId",command,status,payload) VALUES ($1,$2,$3,'LOST_MODE_ACTIVATE','SENT',$4::jsonb)`,
        [commandId, owner.id, device, JSON.stringify({recoveryCaseId: caseId})],
      );
      const evidenceBefore = await count(`SELECT count(*)::int c FROM recovery_evidence WHERE "recoveryCaseId"=$1`, [caseId]);

      const res = await as(attacker, 'post', '/api/v1/device-agent/lost-mode-status').send({commandId, status: 'FAILED', failureReason: 'tampered'});
      expect(res.status).toBe(404);
      const row = (await db.query(`SELECT status, "failureReason" FROM device_commands WHERE id=$1`, [commandId])).rows[0];
      expect(row).toMatchObject({status: 'SENT', failureReason: null});
      expect(await count(`SELECT count(*)::int c FROM recovery_evidence WHERE "recoveryCaseId"=$1`, [caseId])).toBe(evidenceBefore);
      expect(await auditActions(attacker.id)).toContain('LOST_MODE_STATUS_DENIED');
    });

    it('status updates are forward-only, idempotent on replay, and terminal states are immutable', async () => {
      const owner = await createUser();
      const device = await createDevice(owner.id);
      const caseId = await createCase(owner.id, device);
      const commandId = crypto.randomUUID();
      await db.query(`INSERT INTO device_commands (id,"userId","deviceId",command,status,payload) VALUES ($1,$2,$3,'LOST_MODE_ACTIVATE','SENT',$4::jsonb)`, [commandId, owner.id, device, JSON.stringify({recoveryCaseId: caseId})]);
      const send = status => as(owner, 'post', '/api/v1/device-agent/lost-mode-status').send({commandId, status});
      const evidence = () => count(`SELECT count(*)::int c FROM recovery_evidence WHERE "recoveryCaseId"=$1 AND type LIKE 'LOST_MODE_COMMAND_%'`, [caseId]);

      expect((await send('ACKNOWLEDGED')).status).toBe(200);
      expect(await evidence()).toBe(1);
      expect((await send('ACKNOWLEDGED')).status).toBe(200); // replay
      expect(await evidence()).toBe(1); // no duplicate evidence
      expect((await send('RUNNING')).status).toBe(200);
      expect((await send('ACKNOWLEDGED')).status).toBe(409); // backwards
      expect((await send('COMPLETED')).status).toBe(200);
      const afterTerminal = await send('FAILED');
      expect(afterTerminal.status).toBe(409);
      expect(afterTerminal.body.code).toBe('INVALID_COMMAND_TRANSITION');
      expect((await db.query(`SELECT status FROM device_commands WHERE id=$1`, [commandId])).rows[0].status).toBe('COMPLETED');
      expect((await send('BOGUS')).status).toBe(400);
    });
  });

  // ------------------------------------------------------------------------------------------------ (2) concurrency at limits
  describe('concurrent recovery-case creation at subscription limits', () => {
    it('free plan (1 case): 8 parallel reports for different devices create exactly one case', async () => {
      const u = await createUser({plan: 'free', status: 'active', maxDevices: 10});
      const devices = await Promise.all(Array.from({length: 8}, () => createDevice(u.id)));
      const results = await Promise.all(devices.map(d => as(u, 'post', '/api/v1/recovery/report').send({deviceId: d, type: 'MISSING', description: 'lost it'})));
      expect(results.filter(r => r.status === 201)).toHaveLength(1);
      expect(results.filter(r => r.status === 402)).toHaveLength(7);
      expect(results.find(r => r.status === 402).body.code).toBe('RECOVERY_CASE_LIMIT_REACHED');
      expect(await caseCount(u.id)).toBe(1);
    });

    it('basic plan (5 cases): 12 parallel reports create exactly five', async () => {
      const u = await createUser({plan: 'basic', maxDevices: 20});
      const devices = await Promise.all(Array.from({length: 12}, () => createDevice(u.id)));
      const results = await Promise.all(devices.map(d => as(u, 'post', '/api/v1/recovery/report').send({deviceId: d, type: 'STOLEN', description: 'stolen'})));
      expect(results.filter(r => r.status === 201)).toHaveLength(5);
      expect(await caseCount(u.id)).toBe(5);
    });

    it('re-reporting the same device in parallel is idempotent: one case, one pending lock command', async () => {
      const u = await createUser({plan: 'pro'});
      const device = await createDevice(u.id);
      const results = await Promise.all(Array.from({length: 6}, () => as(u, 'post', '/api/v1/recovery/report').send({deviceId: device, type: 'STOLEN', description: 'again'})));
      expect(results.every(r => r.status === 201)).toBe(true);
      expect(await caseCount(u.id)).toBe(1);
      expect(await count(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1 AND command='LOST_MODE'`, [device])).toBe(1);
    });

    it('v2 case creation (POST /recovery/cases) enforces the same plan limit atomically and is idempotent per device', async () => {
      const u = await createUser({plan: 'free', status: 'active', maxDevices: 10});
      const devices = await Promise.all(Array.from({length: 6}, () => createDevice(u.id)));
      const results = await Promise.all(devices.map(d => as(u, 'post', '/api/v1/recovery/cases').send({deviceId: d})));
      expect(results.filter(r => r.status === 201)).toHaveLength(1);
      expect(results.filter(r => r.status === 402)).toHaveLength(5);
      expect(await count(`SELECT count(*)::int c FROM recovery_cases_v2 WHERE "userId"=$1`, [u.id])).toBe(1);

      const pro = await createUser({plan: 'pro'});
      const device = await createDevice(pro.id);
      const same = await Promise.all(Array.from({length: 6}, () => as(pro, 'post', '/api/v1/recovery/cases').send({deviceId: device})));
      expect(same.filter(r => r.status === 201)).toHaveLength(1);
      expect(same.filter(r => r.status === 409)).toHaveLength(5);
      expect(await auditActions(pro.id)).toContain('RECOVERY_CASE_CREATED');

      const lapsed = await createUser({plan: 'pro', status: 'canceled'});
      const d = await createDevice(lapsed.id);
      const res = await as(lapsed, 'post', '/api/v1/recovery/cases').send({deviceId: d});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('SUBSCRIPTION_INACTIVE');
    });

    it('an inactive paid subscription cannot open new cases (403), a database failure opens none', async () => {
      const lapsed = await createUser({plan: 'pro', status: 'canceled'});
      const d1 = await createDevice(lapsed.id);
      const res = await as(lapsed, 'post', '/api/v1/recovery/report').send({deviceId: d1, type: 'MISSING', description: 'x'});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('SUBSCRIPTION_INACTIVE');
      expect(await caseCount(lapsed.id)).toBe(0);

      const u = await createUser({plan: 'pro'});
      const d2 = await createDevice(u.id);
      // Fail the entitlement read that sits inside the report transaction. Only promise-style connect() calls (what the
      // route handlers use) are intercepted; pg-pool's own callback-style connect() is left alone.
      const realConnect = db.connect.bind(db);
      jest.spyOn(db, 'connect').mockImplementation((...args) => {
        if (args.length) return realConnect(...args);
        return realConnect().then(client => {
          const q = client.query.bind(client);
          const release = client.release;
          client.query = (sql, ...rest) => (typeof sql === 'string' && sql.includes('recovery_case_limit') ? Promise.reject(new Error('simulated database failure')) : q(sql, ...rest));
          client.release = (...a) => { delete client.query; client.release = release; return release(...a); };
          return client;
        });
      });
      const failed = await as(u, 'post', '/api/v1/recovery/report').send({deviceId: d2, type: 'MISSING', description: 'x'});
      jest.restoreAllMocks();
      expect(failed.status).toBeGreaterThanOrEqual(500);
      expect(await caseCount(u.id)).toBe(0);
    });
  });

  // ------------------------------------------------------------------------------------------------ (3) same-device rule
  describe('same-device remote lock and lost-mode rejection', () => {
    it('lost mode cannot be activated against the device that is making the request', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const other = await createDevice(u.id);
      const caseId = await createCase(u.id, device);

      const same = await as(u, 'post', `/api/v1/recovery/cases/${caseId}/lost-mode`).send({currentDeviceId: device});
      expect(same.status).toBe(403);
      expect(same.body.error).toBe('COMMAND_BLOCKED_SAME_DEVICE');
      const viaHeader = await as(u, 'post', `/api/v1/recovery/cases/${caseId}/lost-mode`).set('x-current-device-id', device).send({});
      expect(viaHeader.status).toBe(403);
      expect(await count(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1`, [device])).toBe(0);
      expect(await auditActions(u.id)).toContain('LOST_MODE_DENIED:SAME_DEVICE');

      // a DIFFERENT current device (or the web, which has none) may act on it
      expect((await as(u, 'post', `/api/v1/recovery/cases/${caseId}/lost-mode`).send({currentDeviceId: other})).status).toBe(200);
    });

    it('reporting the current device lost/stolen is refused (it would lock itself), and opens no case', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const res = await as(u, 'post', '/api/v1/recovery/report').send({deviceId: device, type: 'STOLEN', description: 'x', currentDeviceId: device});
      expect(res.status).toBe(403);
      expect(await caseCount(u.id)).toBe(0);
    });

    it('secure remote commands (the live path) enforce the same rule, and other devices/web are unaffected', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const other = await createDevice(u.id);
      const key = () => crypto.randomUUID();
      const issue = (deviceId, type, extra = {}, headers = {}) =>
        as(u, 'post', `/api/v1/devices/${deviceId}/commands`).set('Idempotency-Key', key()).set(headers).send({commandType: type, ...extra});

      for (const type of ['REMOTE_LOCK', 'LOST_MODE', 'LOCATE_DEVICE']) {
        const res = await issue(device, type, {currentDeviceId: device});
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('COMMAND_BLOCKED_SAME_DEVICE');
      }
      expect((await issue(device, 'REMOTE_LOCK', {}, {'x-current-device-id': device})).status).toBe(403);
      expect(await count(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1`, [device])).toBe(0);

      expect((await issue(device, 'REMOTE_LOCK', {currentDeviceId: other})).status).toBe(202);
      expect((await issue(device, 'LOCATE_DEVICE')).status).toBe(202); // from the web: no current device
      expect(await auditActions(u.id)).toEqual(expect.arrayContaining(['DEVICE_COMMAND_DENIED:SAME_DEVICE', 'DEVICE_COMMAND_ISSUED:REMOTE_LOCK']));
    });
  });

  // ------------------------------------------------------------------------------------------------ (4) expired subscription
  describe('expired subscription preserves ownership evidence and existing recovery records', () => {
    it('a lapsed account keeps its cases and evidence, can complete recovery, but cannot start new remote actions', async () => {
      const u = await createUser({plan: 'free', status: 'trialing', trialExpiresAt: new Date(Date.now() - 86400000)});
      const device = await createDevice(u.id);
      const caseId = await createCase(u.id, device);
      const evidenceBefore = await count(`SELECT count(*)::int c FROM recovery_evidence WHERE "recoveryCaseId"=$1`, [caseId]);

      // reads stay available
      expect((await as(u, 'get', '/api/v1/recovery/cases')).status).toBe(200);
      expect((await as(u, 'get', '/api/v1/recovery/cases')).body.map(c => c.id)).toContain(caseId);
      expect((await as(u, 'get', `/api/v1/recovery/cases/${caseId}/evidence`)).status).toBe(200);

      // evidence-preserving writes stay available
      expect((await as(u, 'post', '/api/v1/recovery/locations').send({recoveryCaseId: caseId, deviceId: device, lat: 10, lng: 20})).status).toBe(201);
      expect((await as(u, 'patch', `/api/v1/recovery/cases/${caseId}/recovered`)).status).toBe(200);

      // everything else is still gated by the trial gate
      for (const [method, path, body] of [
        ['post', '/api/v1/recovery/report', {deviceId: device, type: 'STOLEN', description: 'x'}],
        ['post', `/api/v1/recovery/cases/${caseId}/lost-mode`, {}],
        ['post', '/api/v1/devices', {name: 'new', type: 'PHONE'}],
      ]) {
        const res = await as(u, method, path).send(body);
        expect(res.status).toBe(402);
      }
      // nothing was deleted
      expect(await count(`SELECT count(*)::int c FROM recovery_evidence WHERE "recoveryCaseId"=$1`, [caseId])).toBeGreaterThanOrEqual(evidenceBefore);
      expect(await count(`SELECT count(*)::int c FROM recovery_cases WHERE id=$1`, [caseId])).toBe(1);
      expect(await count(`SELECT count(*)::int c FROM devices WHERE id=$1`, [device])).toBe(1);
    });

    it('a paid account downgraded to free keeps all existing cases; only new cases are limited', async () => {
      const u = await createUser({plan: 'pro'});
      const devices = await Promise.all([createDevice(u.id), createDevice(u.id), createDevice(u.id)]);
      const cases = await Promise.all(devices.map(d => createCase(u.id, d)));
      await db.query(`UPDATE users SET plan='free', plan_id='free', max_devices=1, subscription_status='expired', card_on_file=false WHERE id=$1`, [u.id]);

      expect((await as(u, 'get', '/api/v1/recovery/cases')).body).toHaveLength(3);
      const fresh = await createDevice(u.id);
      const res = await as(u, 'post', '/api/v1/recovery/report').send({deviceId: fresh, type: 'MISSING', description: 'x'});
      expect(res.status).toBe(402);
      expect(await caseCount(u.id)).toBe(3);
      for (const c of cases) expect(await count(`SELECT count(*)::int c FROM recovery_evidence WHERE "recoveryCaseId"=$1`, [c])).toBe(1);
    });
  });

  // ------------------------------------------------------------------------------------------------ (5) auth + DB failure handling
  describe('authentication and fresh-authorization failures', () => {
    it('recovery routes reject missing, malformed, forged and revoked-session credentials', async () => {
      const u = await createUser();
      const forged = `${Buffer.from(JSON.stringify({sub: u.id, sid: u.sid, exp: 9999999999})).toString('base64url')}.${'a'.repeat(43)}`;
      for (const header of [null, 'Bearer garbage', `Bearer ${forged}`]) {
        let r = request(app).get('/api/v1/recovery/cases');
        if (header) r = r.set('Authorization', header);
        expect((await r).status).toBe(401);
      }
      await db.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1`, [u.sid]);
      expect((await as(u, 'get', '/api/v1/recovery/cases')).status).toBe(401);
    });

    it('sensitive actions require a fresh step-up; the same session passes once stepped up', async () => {
      const u = await createUser({stepUp: false});
      const device = await createDevice(u.id);
      const caseId = await createCase(u.id, device);
      const backupId = crypto.randomUUID();
      await db.query(`INSERT INTO device_backups (id,"userId","deviceId","backupType","fileKey","sizeBytes","updatedAt") VALUES ($1,$2,$3,'FULL',$4,10,NOW())`, [backupId, u.id, device, `${u.id}/b.bin`]);
      const attempts = [
        ['post', `/api/v1/recovery/cases/${caseId}/lost-mode`, {}],
        ['post', `/api/v1/recovery/cases/${caseId}/lost-mode/stop`, {}],
        ['post', '/api/v1/recovery/report', {deviceId: device, type: 'STOLEN', description: 'x'}],
        ['post', '/api/v1/recovery/transfer-backup', {backupId, sourceDeviceId: device, targetDeviceId: device}],
        ['post', '/api/v1/recovery/restore/start', {backupId, sourceDeviceId: device, targetDeviceId: device}],
        ['post', `/api/v1/recovery/backups/${backupId}/signed-download-url`, {}],
      ];
      for (const [method, path, body] of attempts) {
        const res = await as(u, method, path).send(body);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('STEP_UP_REQUIRED');
      }
      const lock = await as(u, 'post', `/api/v1/devices/${device}/commands`).set('Idempotency-Key', crypto.randomUUID()).send({commandType: 'REMOTE_LOCK'});
      expect(lock.status).toBe(403);
      expect(lock.body.code).toBe('STEP_UP_REQUIRED');
      // low-risk command types do not need step-up
      expect((await as(u, 'post', `/api/v1/devices/${device}/commands`).set('Idempotency-Key', crypto.randomUUID()).send({commandType: 'PLAY_ALARM'})).status).toBe(202);

      await db.query(`UPDATE auth_sessions SET last_step_up_at=NOW() WHERE id=$1`, [u.sid]);
      expect((await as(u, 'post', `/api/v1/devices/${device}/commands`).set('Idempotency-Key', crypto.randomUUID()).send({commandType: 'REMOTE_LOCK'})).status).toBe(202);
      expect((await as(u, 'post', `/api/v1/recovery/cases/${caseId}/lost-mode`).send({})).status).toBe(200);
    });
  });

  // ------------------------------------------------------------------------------------------------ (6) idempotency + audit
  describe('idempotent recovery commands and audit logging', () => {
    it('lost-mode activation is idempotent, also under concurrency, and leaves an audit trail', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const caseId = await createCase(u.id, device);
      const results = await Promise.all(Array.from({length: 6}, () => as(u, 'post', `/api/v1/recovery/cases/${caseId}/lost-mode`).send({})));
      expect(results.every(r => r.status === 200)).toBe(true);
      expect(results.filter(r => r.body.alreadyActive === true)).toHaveLength(5);
      expect(await count(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1 AND command='LOST_MODE_ACTIVATE'`, [device])).toBe(1);
      expect(await count(`SELECT count(*)::int c FROM lost_mode_sessions WHERE "recoveryCaseId"=$1`, [caseId])).toBe(1);
      expect((await auditActions(u.id)).filter(a => a === 'LOST_MODE_ACTIVATED')).toHaveLength(1);

      const stop = await as(u, 'post', `/api/v1/recovery/cases/${caseId}/lost-mode/stop`).send({reason: 'found it'});
      expect(stop.status).toBe(200);
      expect(await auditActions(u.id)).toContain('LOST_MODE_STOPPED');
    });

    it('secure commands: a repeated or concurrent Idempotency-Key yields one command; a key cannot be reused across devices', async () => {
      const u = await createUser();
      const a = await createDevice(u.id);
      const b = await createDevice(u.id);
      const key = crypto.randomUUID();
      const send = (deviceId, type = 'REMOTE_LOCK') => as(u, 'post', `/api/v1/devices/${deviceId}/commands`).set('Idempotency-Key', key).send({commandType: type});
      const results = await Promise.all(Array.from({length: 8}, () => send(a)));
      expect(results.every(r => r.status === 202)).toBe(true);
      expect(new Set(results.map(r => r.body.id)).size).toBe(1);
      expect(await count(`SELECT count(*)::int c FROM device_commands WHERE "userId"=$1 AND payload->>'idempotencyKey'=$2`, [u.id, key])).toBe(1);
      expect((await send(b)).status).toBe(409); // same key, different device
      expect((await send(a, 'LOST_MODE')).status).toBe(409); // same key, different command
      expect((await auditActions(u.id)).filter(x => x === 'DEVICE_COMMAND_ISSUED:REMOTE_LOCK')).toHaveLength(1);
    });

    it('case state changes and backup transfers are audited', async () => {
      const u = await createUser();
      const d1 = await createDevice(u.id);
      const d2 = await createDevice(u.id);
      const c1 = await createCase(u.id, d1);
      const c2 = await createCase(u.id, d2);
      expect((await as(u, 'patch', `/api/v1/recovery/cases/${c1}/close`)).status).toBe(200);
      expect((await as(u, 'patch', `/api/v1/recovery/cases/${c2}/recovered`)).status).toBe(200);
      const backupId = crypto.randomUUID();
      await db.query(`INSERT INTO device_backups (id,"userId","deviceId","backupType","fileKey","sizeBytes","updatedAt") VALUES ($1,$2,$3,'FULL','k',10,NOW())`, [backupId, u.id, d1]);
      expect((await as(u, 'post', '/api/v1/recovery/transfer-backup').send({backupId, sourceDeviceId: d1, targetDeviceId: d2})).status).toBe(201);
      expect(await auditActions(u.id)).toEqual(expect.arrayContaining(['RECOVERY_CASE_CLOSED', 'RECOVERY_CASE_RECOVERED', 'BACKUP_TRANSFER_QUEUED']));
    });
  });

  // ------------------------------------------------------------------------------------------------ routers
  describe('upload, parity, and OCR routers', () => {
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
    const dataUrl = (mime, bytes) => `data:${mime};base64,${bytes.toString('base64')}`;
    const upload = (u, body) => as(u, 'post', '/api/v1/registration-uploads').send(body);

    it('uploads: type allow-list + signature check, relative path only, per-user cap', async () => {
      const u = await createUser();
      const html = await upload(u, {dataUrl: dataUrl('text/html', Buffer.from('<script>alert(1)</script>')), fileName: 'x.html'});
      expect(html.status).toBe(415);
      const spoof = await upload(u, {dataUrl: dataUrl('image/png', Buffer.from('<script>alert(1)</script>')), fileName: 'x.png'});
      expect(spoof.status).toBe(415);

      const ok = await upload(u, {dataUrl: dataUrl('image/png', PNG), fileName: 'evil.html.php'});
      expect(ok.status).toBe(201);
      expect(ok.body.storagePath).toMatch(/\.png$/); // extension comes from the verified type, not the client file name
      expect(ok.body.storagePath).not.toMatch(/^([a-zA-Z]:|[\\/])/); // never an absolute server path
      expect((await upload(u, {dataUrl: dataUrl('image/png', PNG)})).status).toBe(201);
      expect((await upload(u, {dataUrl: dataUrl('image/png', PNG)})).status).toBe(429); // cap = 2 in this test run
    });

    it('link-device only links uploads to a device the caller owns', async () => {
      const owner = await createUser();
      const other = await createUser();
      const mine = await createDevice(owner.id);
      const theirs = await createDevice(other.id);
      expect((await as(owner, 'post', '/api/v1/registration-uploads/link-device').send({deviceRegistrationCode: 'code-1', deviceId: theirs})).status).toBe(404);
      expect((await as(owner, 'post', '/api/v1/registration-uploads/link-device').send({deviceRegistrationCode: 'code-1', deviceId: mine})).status).toBe(200);
    });

    it('mobile audit events may only reference the caller\'s own devices, and are size-bounded', async () => {
      const owner = await createUser();
      const other = await createUser();
      const theirs = await createDevice(other.id);
      const mine = await createDevice(owner.id);
      const event = extra => ({action: 'APP_OPENED', occurredAt: new Date().toISOString(), ...extra});
      expect((await as(owner, 'post', '/api/v1/mobile-audit-events').send(event({deviceId: theirs}))).status).toBe(404);
      expect((await as(owner, 'post', '/api/v1/mobile-audit-events').send(event({deviceId: mine, sourceEventId: crypto.randomUUID()}))).status).toBe(201);
      expect((await as(owner, 'post', '/api/v1/mobile-audit-events').send(event({metadata: {blob: 'x'.repeat(20000)}}))).status).toBe(413);
    });

    it('the OCR rate limit cannot be bypassed by spoofing X-Forwarded-For', async () => {
      const u = await createUser();
      const statuses = [];
      for (let i = 0; i < 8; i += 1) {
        const res = await as(u, 'post', '/api/v1/ocr/extract-id').set('X-Forwarded-For', `203.0.113.${i + 1}`).send({dataUrl: 'not-a-data-url'});
        statuses.push(res.status);
      }
      expect(statuses).toContain(429);
    });
  });

  // ------------------------------------------------------------------------------------------------ operations
  describe('operations: role and identity-verification controls', () => {
    const patchUser = (actor, id, body) => as(actor, 'patch', `/api/v1/operations/users/${id}`).send(body);

    it('only a Super Admin can grant Administrator access or change an Administrator account', async () => {
      const admin = await createUser({role: 'ADMIN'});
      const superAdmin = await createUser({role: 'SUPER_ADMIN'});
      const customer = await createUser();
      const otherAdmin = await createUser({role: 'ADMIN'});

      expect((await patchUser(admin, customer.id, {action: 'role', value: 'ADMIN'})).status).toBe(403); // self-service escalation path
      expect((await patchUser(admin, otherAdmin.id, {action: 'access', value: false})).status).toBe(403); // lock out a peer
      expect((await patchUser(admin, otherAdmin.id, {action: 'role', value: 'USER'})).status).toBe(403);
      expect((await db.query('SELECT role FROM users WHERE id=$1', [customer.id])).rows[0].role).toBe('USER');
      expect((await db.query('SELECT operations_suspended FROM users WHERE id=$1', [otherAdmin.id])).rows[0].operations_suspended).not.toBe(true);

      // ordinary admin work is unchanged
      expect((await patchUser(admin, customer.id, {action: 'role', value: 'STAFF'})).status).toBe(200);
      expect((await patchUser(admin, customer.id, {action: 'access', value: true})).status).toBe(200);

      // Super Admin can
      expect((await patchUser(superAdmin, customer.id, {action: 'role', value: 'ADMIN'})).status).toBe(200);
      const denied = await db.query(`SELECT count(*)::int c FROM operations_audit WHERE action='Administrator change denied'`);
      expect(denied.rows[0].c).toBeGreaterThanOrEqual(3);
    });

    it('admin invitations need a Super Admin; staff invitations do not', async () => {
      const admin = await createUser({role: 'ADMIN'});
      const superAdmin = await createUser({role: 'SUPER_ADMIN'});
      expect((await as(admin, 'post', '/api/v1/operations/invitations').send({email: 'a1@example.com', role: 'ADMIN'})).status).toBe(403);
      expect((await as(admin, 'post', '/api/v1/operations/invitations').send({email: 'a2@example.com', role: 'STAFF'})).status).toBe(201);
      expect((await as(superAdmin, 'post', '/api/v1/operations/invitations').send({email: 'a3@example.com', role: 'ADMIN'})).status).toBe(201);
    });

    it('denied role checks are audited; ordinary users get 403', async () => {
      const customer = await createUser();
      const res = await as(customer, 'get', '/api/v1/operations/users');
      expect(res.status).toBe(403);
      await new Promise(r => setTimeout(r, 400)); // the denial audit is fire-and-forget
      expect(await count(`SELECT count(*)::int c FROM operations_audit WHERE action='Operations access denied' AND actor_id=$1`, [customer.id])).toBeGreaterThanOrEqual(1);
    });

    it('identity grants: customers only, capped per hour; restore requests need a real grant', async () => {
      const staff = await createUser({role: 'STAFF'});
      const customer = await createUser();
      const colleague = await createUser({role: 'ADMIN'});
      const verify = userId => as(staff, 'post', '/api/v1/operations/lookup/verify').send({userId, method: 'email_code', confirmed: true});

      // restore request without a grant is refused
      const noGrant = await as(staff, 'post', '/api/v1/operations/records').send({kind: 'review', payload: {action: 'restore', userId: customer.id, note: 'please restore', identityVerified: true}});
      expect(noGrant.status).toBe(403);

      expect((await verify(colleague.id)).status).toBe(403); // never for staff/admin accounts
      expect((await verify(customer.id)).status).toBe(201);
      const withGrant = await as(staff, 'post', '/api/v1/operations/records').send({kind: 'review', payload: {action: 'restore', userId: customer.id, note: 'verified, restore', identityVerified: true}});
      expect(withGrant.status).toBe(201);

      expect((await verify(customer.id)).status).toBe(201); // second grant (cap is 2 in this run)
      expect((await verify(customer.id)).status).toBe(429);
    });
  });

  // ------------------------------------------------------------------------------------------------ legal hold (H2.1)
  describe('backup legal hold', () => {
    async function heldBackup(user, held = true) {
      const device = await createDevice(user.id);
      const backupId = crypto.randomUUID();
      await db.query(
        `INSERT INTO device_backups (id,"userId","deviceId","backupType","fileKey","sizeBytes","metadata","updatedAt") VALUES ($1,$2,$3,'FULL',$4,10,$5::jsonb,NOW())`,
        [backupId, user.id, device, `${user.id}/held.bin`, JSON.stringify(held ? {legalHold: true} : {})],
      );
      return backupId;
    }
    const exists = id => count(`SELECT count(*)::int c FROM device_backups WHERE id=$1`, [id]);

    it('a backup under legal hold cannot be deleted: 423, row intact, object storage never touched, refusal audited', async () => {
      const objectStorage = require('../src/services/backup-object-storage');
      const del = jest.spyOn(objectStorage, 'deleteObject').mockResolvedValue(undefined);
      const owner = await createUser({plan: 'enterprise'});
      const backupId = await heldBackup(owner);

      const response = await as(owner, 'delete', `/api/v1/backups/${backupId}`);
      expect(response.status).toBe(423);
      expect(response.body.code).toBe('LEGAL_HOLD');
      expect(await exists(backupId)).toBe(1);
      expect(del).not.toHaveBeenCalled();
      expect(await auditActions(owner.id)).toContain('BACKUP_DELETE_REFUSED_LEGAL_HOLD');
    });

    it('the SQL guard alone also refuses to remove a held row (defense in depth against a forgotten check or a race)', async () => {
      const {NOT_ON_HOLD_SQL} = require('../src/lib/legal-hold');
      const owner = await createUser();
      const held = await heldBackup(owner, true);
      const free = await heldBackup(owner, false);
      expect((await db.query(`DELETE FROM device_backups WHERE id=$1 AND ${NOT_ON_HOLD_SQL}`, [held])).rowCount).toBe(0);
      expect((await db.query(`DELETE FROM device_backups WHERE id=$1 AND ${NOT_ON_HOLD_SQL}`, [free])).rowCount).toBe(1);
      expect(await exists(held)).toBe(1);
    });

    it('releasing a hold needs recent step-up; after release the backup can be deleted', async () => {
      const objectStorage = require('../src/services/backup-object-storage');
      const del = jest.spyOn(objectStorage, 'deleteObject').mockResolvedValue(undefined);
      const stale = await createUser({plan: 'enterprise', stepUp: false});
      const backupId = await heldBackup(stale);

      const refused = await as(stale, 'patch', `/api/v1/backups/${backupId}/legal-hold`).send({enabled: false});
      expect(refused.status).toBe(403);
      expect(refused.body.code).toBe('STEP_UP_REQUIRED');
      expect((await as(stale, 'delete', `/api/v1/backups/${backupId}`)).status).toBe(423);

      await db.query(`UPDATE auth_sessions SET last_step_up_at = NOW() WHERE id = $1`, [stale.sid]); // the user re-authenticated
      const fresh = stale;
      const released = await as(fresh, 'patch', `/api/v1/backups/${backupId}/legal-hold`).send({enabled: false});
      expect(released.status).toBe(200);
      expect(await auditActions(stale.id)).toContain('BACKUP_LEGAL_HOLD_RELEASED');

      expect((await as(fresh, 'delete', `/api/v1/backups/${backupId}`)).status).toBe(200);
      expect(await exists(backupId)).toBe(0);
      expect(del).toHaveBeenCalled();
    });

    it('applying a hold does not need step-up', async () => {
      const owner = await createUser({plan: 'enterprise', stepUp: false});
      const backupId = await heldBackup(owner, false);
      const response = await as(owner, 'patch', `/api/v1/backups/${backupId}/legal-hold`).send({enabled: true});
      expect(response.status).toBe(200);
      expect(await auditActions(owner.id)).toContain('BACKUP_LEGAL_HOLD_SET');
    });
  });

  // ------------------------------------------------------------------------------------------------ secure files (H2.1)
  describe('secure-file upload hardening', () => {
    const fs = require('fs');
    const path = require('path');
    const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
    const created = [];
    const upload = (u, over = {}) =>
      as(u, 'post', '/api/v1/secure-files/upload').send({name: 'photo.png', mimeType: 'image/png', contentBase64: PNG_BYTES.toString('base64'), ...over});
    const diskPath = key => path.resolve(process.cwd(), 'storage/secure-files', String(key).replace(/^secure-files[\\/]/, ''));

    beforeAll(() => {
      process.env.FILE_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    });
    afterAll(() => {
      for (const key of created) {
        try { fs.unlinkSync(diskPath(key)); } catch { /* already gone */ }
      }
    });

    it('stores ciphertext, records the detected type, and audits the upload', async () => {
      const u = await createUser({plan: 'pro'});
      const response = await upload(u);
      expect(response.status).toBe(201);
      created.push(response.body.storageKey);
      expect(response.body.mimeType).toBe('image/png');
      expect(response.body.scanned).toBe(false);
      const onDisk = fs.readFileSync(diskPath(response.body.storageKey));
      expect(onDisk.subarray(0, 8).toString('ascii')).toBe('ISCFILE1');
      expect(onDisk.includes(PNG_BYTES)).toBe(false);
      const actions = (await db.query(`SELECT action FROM "FileActivityLog" WHERE "fileId"=$1`, [response.body.id])).rows.map(r => r.action);
      expect(actions).toEqual(expect.arrayContaining(['FILE_UPLOADED', 'ENCRYPTION_COMPLETED', 'MALWARE_SCAN_PENDING']));
    });

    it('rejects content that is not an allowed type or contradicts its declared type, and stores nothing', async () => {
      const u = await createUser({plan: 'pro'});
      const html = Buffer.from('<html><script>alert(document.cookie)</script></html>').toString('base64');
      const disguised = await upload(u, {name: 'report.pdf', mimeType: 'application/pdf', contentBase64: html});
      expect(disguised.status).toBe(415);
      expect(disguised.body.code).toBe('UNSUPPORTED_FILE_TYPE');
      const mismatch = await upload(u, {mimeType: 'text/html'});
      expect(mismatch.status).toBe(415);
      expect(mismatch.body.code).toBe('MIME_MISMATCH');
      expect(await count(`SELECT count(*)::int c FROM "SecureFile" WHERE "userId"=$1`, [u.id])).toBe(0);
    });

    it('concurrent uploads cannot together exceed the storage limit', async () => {
      const u = await createUser({plan: 'pro'});
      await db.query(`UPDATE users SET storage_limit_gb = 1 WHERE id = $1`, [u.id]);
      const claimed = 600 * 1024 * 1024; // each upload claims 600 MB of a 1 GB plan
      const results = await Promise.all([upload(u, {sizeBytes: claimed}), upload(u, {sizeBytes: claimed}), upload(u, {sizeBytes: claimed})]);
      for (const r of results) if (r.status === 201) created.push(r.body.storageKey);
      expect(results.filter(r => r.status === 201)).toHaveLength(1);
      expect(results.filter(r => r.status === 402)).toHaveLength(2);
      expect(await count(`SELECT count(*)::int c FROM "SecureFile" WHERE "userId"=$1 AND status='ACTIVE'`, [u.id])).toBe(1);
    });

    it('serves inert types inline and everything else as a nosniff attachment, and audits each read', async () => {
      const u = await createUser({plan: 'pro'});
      const png = await upload(u);
      created.push(png.body.storageKey);
      const txt = await upload(u, {name: 'notes.txt', mimeType: 'text/plain', contentBase64: Buffer.from('hello world').toString('base64')});
      expect(txt.status).toBe(201);
      created.push(txt.body.storageKey);

      const inline = await request(app).get(`/secure-files/${png.body.id}/content`).set(auth(u));
      expect(inline.status).toBe(200);
      expect(inline.headers['content-type']).toContain('image/png');
      expect(inline.headers['content-disposition']).toMatch(/^inline/);
      expect(inline.headers['x-content-type-options']).toBe('nosniff');
      expect(inline.headers['content-security-policy']).toContain('sandbox');

      const download = await request(app).get(`/secure-files/${txt.body.id}/content`).set(auth(u));
      expect(download.headers['content-type']).toContain('application/octet-stream');
      expect(download.headers['content-disposition']).toMatch(/^attachment/);

      const served = await count(`SELECT count(*)::int c FROM "FileActivityLog" WHERE "userId"=$1 AND action='FILE_CONTENT_SERVED'`, [u.id]);
      expect(served).toBe(2);
    });

    it('delete is audited and requires step-up', async () => {
      const u = await createUser({plan: 'pro'});
      const file = await upload(u);
      created.push(file.body.storageKey);
      await db.query(`UPDATE auth_sessions SET last_step_up_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [u.sid]);
      const refused = await as(u, 'delete', `/api/v1/secure-files/${file.body.id}`);
      expect(refused.status).toBe(403);
      await db.query(`UPDATE auth_sessions SET last_step_up_at = NOW() WHERE id = $1`, [u.sid]);
      expect((await as(u, 'delete', `/api/v1/secure-files/${file.body.id}`)).status).toBe(200);
      expect(await count(`SELECT count(*)::int c FROM "FileActivityLog" WHERE "fileId"=$1 AND action='FILE_DELETED'`, [file.body.id])).toBe(1);
    });
  });
});
