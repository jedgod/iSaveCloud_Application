/**
 * v11.0: the device list exposes what the phone itself reported at registration (battery, storage, network) as a labelled snapshot with its time, converts the app's battery
 * fraction to a percentage, and never invents a value: missing, malformed or impossible numbers come back as null. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v11.0 device telemetry snapshot (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  const uuid = () => crypto.randomUUID();

  async function createUser() {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Snap User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,'x',$3,$4)`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  const device = async (userId, metadata) => {
    const id = uuid();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,registration_metadata,"updatedAt") VALUES ($1,$2,'Phone','PHONE','Android','SM-A037U',$3::jsonb,NOW())`, [id, userId, JSON.stringify(metadata)]);
    return id;
  };
  const list = async (u) => (await request(app).get('/api/v1/devices').set('Authorization', `Bearer ${u.token}`)).body;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v110_snapshot_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v110-snapshot'});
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
    // columns the dashboard route reads, which a bare scratch schema does not have until the app creates them lazily
    for (const [column, type] of [['recovery_pin_hash', 'TEXT'], ['biometric_preference_enabled', 'BOOLEAN'], ['onboarding_complete', 'BOOLEAN'], ['location_permission_granted', 'BOOLEAN'], ['notification_permission_granted', 'BOOLEAN']]) {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${column} ${type}`);
    }
    app = require('../src/index').buildApp();
  }, 300000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  it('reports the phone snapshot with its time: battery fraction -> percent, storage bytes, network, API level', async () => {
    const u = await createUser();
    await device(u.id, {batteryLevel: 0.57, isCharging: false, totalStorageBytes: 22981623808, availableStorageBytes: 1125462016, networkType: 'WIFI', apiLevel: 33, detectedAt: '2026-11-26T03:49:03.066Z'});
    const [d] = await list(u);
    expect(d.snapshot).toEqual({reportedAt: '2026-11-26T03:49:03.066Z', batteryPercent: 57, charging: false, storageTotalBytes: 22981623808, storageAvailableBytes: 1125462016, networkType: 'WIFI', apiLevel: 33});
  });

  it('a battery of exactly 1 is a full battery (the app stores a fraction); a value above 1 is read as a percentage', async () => {
    const u = await createUser();
    await device(u.id, {batteryLevel: 1, isCharging: true});
    await device(u.id, {batteryLevel: 42});
    const levels = (await list(u)).map((d) => d.snapshot.batteryPercent).sort((a, b) => a - b);
    expect(levels).toEqual([42, 100]);
  });

  it('never invents a value: missing, non-numeric, negative or impossible numbers come back as null', async () => {
    const u = await createUser();
    await device(u.id, {});
    await device(u.id, {batteryLevel: 'high', totalStorageBytes: 'big', availableStorageBytes: -5, isCharging: 'yes'});
    await device(u.id, {totalStorageBytes: 1000, availableStorageBytes: 5000, batteryLevel: -1});
    for (const d of await list(u)) {
      expect(d.snapshot.batteryPercent).toBeNull();
      expect(d.snapshot.charging).toBeNull();
      expect(d.snapshot.storageAvailableBytes).toBeNull();
    }
    const empty = (await list(u)).find((d) => d.snapshot.storageTotalBytes === null);
    expect(empty.snapshot).toEqual({reportedAt: null, batteryPercent: null, charging: null, storageTotalBytes: null, storageAvailableBytes: null, networkType: null, apiLevel: null});
  });

  it('a device own disk figure comes from what the phone reported, not the stored registration defaults', async () => {
    const u = await createUser();
    const reported = await device(u.id, {totalStorageBytes: 22981623808, availableStorageBytes: 1125462016});
    const silent = await device(u.id, {});
    await db.query(`UPDATE devices SET "storageTotalGb" = 128, "storageUsedGb" = 0 WHERE id = ANY($1)`, [[reported, silent]]);
    const byId = Object.fromEntries((await list(u)).map((d) => [d.id, d]));
    expect([byId[reported].storageTotalGb, byId[reported].storageUsedGb]).toEqual([23, 21.9]);
    expect([byId[silent].storageTotalGb, byId[silent].storageUsedGb]).toEqual([128, 0]); // nothing reported: the stored columns, unchanged
  });

  it('the dashboard storage is the SUBSCRIPTION allowance (same as /storage/usage), never the sum of the device disks', async () => {
    const u = await createUser(); // Pro: 20 GB
    const a = await device(u.id, {}); const b = await device(u.id, {});
    await db.query(`UPDATE devices SET "storageTotalGb" = 128 WHERE id = $1`, [a]);
    await db.query(`UPDATE devices SET "storageTotalGb" = 64 WHERE id = $1`, [b]); // 128 + 64 = 192 is what the phone used to show
    const dashRes = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${u.token}`);
    expect(dashRes.body.error).toBeUndefined();
    expect(dashRes.status).toBe(200);
    const dash = dashRes.body;
    expect(dash.storage).toMatchObject({totalGb: 20, usedGb: 0, plan: 'pro', entitlementStatus: 'ACTIVE'});
    const usage = (await request(app).get('/api/v1/storage/usage').set('Authorization', `Bearer ${u.token}`)).body;
    expect(dash.storage.totalBytes).toBe(usage.totalBytes);
    expect(dash.storage.usedBytes).toBe(usage.usedBytes);
  });

  it('a Free account is shown its own 3 GB allowance', async () => {
    const id = uuid(); const email = `f-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Free User',TRUE,'USER','free','free','active',1,3,FALSE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,'x',$3,$4)`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    const token = signAccessToken({sub: id, email, sid});
    const dash = (await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${token}`)).body;
    expect(dash.storage).toMatchObject({totalGb: 3, plan: 'free'});
  });

  it('only the owner sees it', async () => {
    const a = await createUser(); const b = await createUser();
    await device(a.id, {batteryLevel: 0.5});
    expect(await list(b)).toEqual([]);
  });
});
