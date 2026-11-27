/**
 * v9.9: Device Protection Settings. Stored per device in PostgreSQL, owner-only, validated (unknown keys, wrong types, values outside the options, SMS and consent
 * rules refused), optimistic versions, step-up for recovery controls, audit records, restore, and the four states (enabled / pending_sync / unsupported /
 * verified_active) driven by the enrolled agent's report. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v9.9 device protection settings (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let service;
  async function createUser({mfa = true} = {}) {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Settings User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    // a user whose last check is old: step-up needs "recent", so the stale one is what proves the check is applied
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,$5,$6)`,
      [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : new Date(Date.now() - 3600 * 1000), mfa ? new Date() : null]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId, {enrolled = false, os = 'Android', model = 'Galaxy A03s'} = {}) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE',$4,$5,'verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`, os, model]);
    if (enrolled) await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)`, [id, userId, crypto.randomUUID()]);
    return id;
  }
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const read = async (u, d) => (await as(u, 'get', `/devices/${d}/protection-settings`)).body;
  const put = (u, d, settings, expectedVersion) => as(u, 'put', `/devices/${d}/protection-settings`).send({settings, expectedVersion});

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v99_protection_settings_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v99-protection-settings'});
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    service = require('../src/services/protection-settings');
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
  }, 240000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  it('a device with nothing saved shows the supported defaults at version 0', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const body = await read(u, d);
    expect([body.version, body.saved, body.settings.monitoring, body.settings.remoteLock, body.platform]).toEqual([0, false, true, false, 'android']);
    expect(body.statuses.monitoring).toBe('enabled'); // on, saved nowhere yet but enforced once enrolled; not enrolled, so not "pending"
    expect(body.statuses.remoteLock).toBe('off');
  });

  it('saves to PostgreSQL, bumps the version and writes an audit record', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const res = await put(u, d, {autoScans: true, scanType: 'full', offlineThresholdMinutes: 30, backupFrequency: 'daily'}, 0);
    expect(res.status).toBe(200);
    expect([res.body.version, res.body.changed.sort()]).toEqual([1, ['autoScans', 'backupFrequency', 'offlineThresholdMinutes', 'scanType']]);
    const row = (await db.query('SELECT settings, version FROM device_protection_settings WHERE device_id=$1', [d])).rows[0];
    expect([row.version, row.settings.scanType, row.settings.autoScans]).toEqual([1, 'full', true]);
    expect((await read(u, d)).settings).toMatchObject({scanType: 'full', offlineThresholdMinutes: 30, backupFrequency: 'daily', autoScans: true});
    const log = await db.query(`SELECT metadata FROM device_audit_logs WHERE "deviceId"=$1 AND action='DEVICE_PROTECTION_SETTINGS_UPDATED'`, [d]);
    expect(log.rowCount).toBe(1);
    expect(log.rows[0].metadata.version).toBe(1);
  });

  it('is private to the owner: another account gets 404 and cannot change anything; signed-out is 401', async () => {
    const owner = await createUser(); const other = await createUser(); const d = await createDevice(owner.id);
    expect((await as(other, 'get', `/devices/${d}/protection-settings`)).status).toBe(404);
    expect((await put(other, d, {autoScans: true}, 0)).status).toBe(404);
    expect((await as(other, 'post', `/devices/${d}/protection-settings/restore`).send({expectedVersion: 0})).status).toBe(404);
    expect((await request(app).get(`/api/v1/devices/${d}/protection-settings`)).status).toBe(401);
    expect((await db.query('SELECT 1 FROM device_protection_settings WHERE device_id=$1', [d])).rowCount).toBe(0);
  });

  it('refuses unknown keys, wrong types, values outside the options, SMS, and location features without consent', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const cases = [
      [{hackTheDevice: true}, 'UNKNOWN_SETTING'], [{monitoring: 'yes'}, 'INVALID_SETTING'], [{scanType: 'paranoid'}, 'INVALID_SETTING'], [{offlineThresholdMinutes: 7}, 'INVALID_SETTING'],
      [{alertSeverity: 'none'}, 'INVALID_SETTING'], [{notificationChannels: ['push', 'sms']}, 'CHANNEL_UNAVAILABLE'], [{notificationChannels: []}, 'INVALID_SETTING'],
      [{locationMonitoring: true}, 'CONSENT_REQUIRED'], [{trustedNetworks: ['x'.repeat(65)]}, 'INVALID_SETTING'], [{trustedNetworks: Array.from({length: 21}, (_, i) => `n${i}`)}, 'INVALID_SETTING'],
    ];
    for (const [change, code] of cases) {
      const res = await put(u, d, change, 0);
      expect([res.status, res.body.code]).toEqual([400, code]);
    }
    expect((await put(u, d, {autoScans: true}, undefined)).status).toBe(400); // expectedVersion is required
    expect((await db.query('SELECT 1 FROM device_protection_settings WHERE device_id=$1', [d])).rowCount).toBe(0);
    expect((await put(u, d, {locationConsent: true, locationMonitoring: true}, 0)).status).toBe(200); // with consent it is accepted
  });

  it('a stale version is refused (409) and nothing is overwritten', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    expect((await put(u, d, {autoScans: true}, 0)).status).toBe(200);
    const stale = await put(u, d, {riskDetection: true}, 0);
    expect([stale.status, stale.body.code]).toEqual([409, 'VERSION_CONFLICT']);
    expect((await read(u, d)).settings.riskDetection).toBe(false);
  });

  it('recovery controls need a recent sign-in check; ordinary settings do not', async () => {
    const u = await createUser({mfa: false}); const d = await createDevice(u.id); // this session's last check is an hour old
    expect((await put(u, d, {autoScans: true}, 0)).status).toBe(200);
    const sensitive = await put(u, d, {remoteLock: true}, 1);
    expect(sensitive.status).toBeGreaterThanOrEqual(400);
    expect(sensitive.status).toBeLessThan(500);
    expect((await read(u, d)).settings.remoteLock).toBe(false);
    const fresh = await createUser(); const d2 = await createDevice(fresh.id);
    expect((await put(fresh, d2, {remoteLock: true, lostMode: true}, 0)).status).toBe(200);
  });

  it('shows Unsupported where the device cannot do it, whatever is saved', async () => {
    const u = await createUser(); const d = await createDevice(u.id, {os: 'iOS', model: 'iPhone 13'});
    const res = await put(u, d, {simAlerts: true, remoteWipe: true, rootDetection: true, monitoring: true}, 0);
    expect(res.status).toBe(200);
    expect(res.body.statuses).toMatchObject({simAlerts: 'unsupported', remoteWipe: 'unsupported', rootDetection: 'enabled', monitoring: 'enabled'});
    const android = await createDevice(u.id);
    expect((await put(u, android, {remoteWipe: true, simAlerts: true}, 0)).body.statuses).toMatchObject({remoteWipe: 'unsupported', simAlerts: 'enabled'});
  });

  it('Pending synchronization for an enrolled device, Verified active only after the agent confirms this exact version', async () => {
    const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
    let res = await put(u, d, {autoScans: true, riskDetection: true, offlineAlerts: true}, 0);
    expect(res.body.statuses).toMatchObject({autoScans: 'pending_sync', riskDetection: 'pending_sync', offlineAlerts: 'enabled', monitoring: 'pending_sync'});
    expect(res.body.enrolled).toBe(true);

    const fetched = await service.forAgent(db, {deviceId: d});
    expect(fetched.version).toBe(1);
    expect(fetched.settings.autoScans).toBe(true);
    expect(fetched.settings).not.toHaveProperty('offlineAlerts'); // server-enforced switches are not sent to the device

    await service.recordAgentReport(db, {deviceId: d, version: 1, applied: {autoScans: 'active', riskDetection: 'unsupported', monitoring: 'failed'}});
    let body = await read(u, d);
    expect(body.statuses).toMatchObject({autoScans: 'verified_active', riskDetection: 'unsupported', monitoring: 'pending_sync'}); // a failed apply is not "active"
    expect(body.agentReportedAt).not.toBeNull();

    res = await put(u, d, {scanType: 'full'}, 1); // a new version: the old confirmation no longer counts
    expect(res.body.statuses.autoScans).toBe('pending_sync');
  });

  it('the agent report is strict: stale versions, unknown switches and unknown states are refused', async () => {
    const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
    await put(u, d, {autoScans: true}, 0);
    await expect(service.recordAgentReport(db, {deviceId: d, version: 0, applied: {autoScans: 'active'}})).rejects.toMatchObject({status: 409});
    await expect(service.recordAgentReport(db, {deviceId: d, version: 1, applied: {offlineAlerts: 'active'}})).rejects.toMatchObject({status: 400}); // not an agent switch
    await expect(service.recordAgentReport(db, {deviceId: d, version: 1, applied: {autoScans: 'sure'}})).rejects.toMatchObject({status: 400});
    expect((await read(u, d)).statuses.autoScans).toBe('pending_sync');
  });

  it('Restore returns the supported defaults, keeps history in the audit trail, and needs the recent check', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    await put(u, d, {autoScans: true, scanType: 'full', trustedNetworks: ['Home Wi-Fi']}, 0);
    const res = await as(u, 'post', `/devices/${d}/protection-settings/restore`).send({expectedVersion: 1});
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({autoScans: false, scanType: 'quick', trustedNetworks: [], monitoring: true});
    expect(res.body.version).toBe(2);
    expect((await db.query(`SELECT 1 FROM device_audit_logs WHERE "deviceId"=$1 AND action='DEVICE_PROTECTION_SETTINGS_RESTORED'`, [d])).rowCount).toBe(1);
    const old = await createUser({mfa: false}); const d2 = await createDevice(old.id);
    expect((await as(old, 'post', `/devices/${d2}/protection-settings/restore`).send({expectedVersion: 0})).status).toBeGreaterThanOrEqual(400);
  });

  it('trusted networks are trimmed, de-duplicated and stored', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const res = await put(u, d, {trustedNetworks: ['  Home ', 'Home', 'Office']}, 0);
    expect([res.status, res.body.settings.trustedNetworks]).toEqual([200, ['Home', 'Office']]);
  });

  it('a change that changes nothing does not bump the version', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    await put(u, d, {autoScans: true}, 0);
    const same = await put(u, d, {autoScans: true}, 1);
    expect([same.status, same.body.version, same.body.changed]).toEqual([200, 1, []]);
  });
});
