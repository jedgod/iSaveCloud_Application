/**
 * v10.0: IDPCS device protection evidence. A figure is shown only with fresh evidence: no verified score for an unverified or offline device, "no scan data" is not
 * "zero threats", capabilities say what an action can do and why not, security events exclude ordinary preference changes, the report is owner-only and carries no
 * secrets. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describe('IDPCS score (pure)', () => {
  const {score} = require('../src/services/device-protection');
  const part = (points, max, extra = {}) => ({verified: true, fresh: true, points, max, ...extra});
  const all = () => ({deviceSettings: part(40, 40), securityFeatures: part(30, 30), userActions: part(18, 20), updateStatus: part(8, 10)});
  it('is the sum of the four parts when every part is verified and fresh: 40 + 30 + 18 + 8 = 96', () => { expect(score(all())).toBe(96); });
  it('is null when any part is unverified, stale, missing or out of range', () => {
    for (const key of ['deviceSettings', 'securityFeatures', 'userActions', 'updateStatus']) {
      expect(score({...all(), [key]: {...all()[key], verified: false}})).toBeNull();
      expect(score({...all(), [key]: {...all()[key], fresh: false}})).toBeNull();
      expect(score({...all(), [key]: undefined})).toBeNull();
      expect(score({...all(), [key]: {...all()[key], points: 999}})).toBeNull();
      expect(score({...all(), [key]: {...all()[key], points: -1}})).toBeNull();
    }
  });
});

describeDb('v10.0 device protection evidence (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let settings;
  async function createUser() {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Protection User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),NOW())`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId, {enrolled = false, os = 'Android', seenMinutesAgo = null} = {}) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,"lastSyncAt",trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE',$4,'Galaxy A03s',$5,'verified',NOW())`,
      [id, userId, `dev-${id.slice(0, 6)}`, os, seenMinutesAgo === null ? null : new Date(Date.now() - seenMinutesAgo * 60000)]);
    if (enrolled) await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)`, [id, userId, crypto.randomUUID()]);
    return id;
  }
  const as = (u, p) => request(app).get(`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const scanRow = (userId, deviceId, status, evidence) => db.query(
    `INSERT INTO device_commands (id,"userId","deviceId",command,status,"issuedAt","completedAt",result) VALUES ($1,$2,$3,'SECURITY_SCAN',$4,now(),$5,$6::jsonb)`,
    [crypto.randomUUID(), userId, deviceId, status, status === 'COMPLETED' ? new Date() : null, evidence === undefined ? null : JSON.stringify({evidence})]);

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v100_device_protection_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v100-device-protection'});
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    settings = require('../src/services/protection-settings');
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

  it('an offline, never-verified device is Unverified: no score, no "100% protected", no scan data', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const res = await as(u, `/devices/${d}/protection`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({online: false, protectionStatus: 'unverified', securityScore: null, scoreStatus: 'unverified', trust: null});
    expect(res.body.threats).toMatchObject({state: 'no_scan_data', detected: null}); // not "0 threats"
    expect(res.body.controls.deviceSettings.verified).toBe(false);
    expect(res.body.controls.updateStatus.verified).toBe(false);
  });

  it('an enrolled device that is offline shows its last verification, not a live "protected"; the score stays null while update status is unknown', async () => {
    const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
    await db.query(`INSERT INTO user_mfa_settings (user_id, enabled) VALUES ($1, TRUE) ON CONFLICT DO NOTHING`, [u.id]).catch(() => {});
    const body = (await as(u, `/devices/${d}/protection`)).body;
    expect([body.protectionStatus, body.online, body.trust.verified]).toEqual(['last_verified_offline', false, true]);
    expect(body.controls.securityFeatures).toMatchObject({verified: true, points: 25}); // attested (15) + low risk (10); lock not confirmed
    expect(body.securityScore).toBeNull();
    const online = await createDevice(u.id, {enrolled: true, seenMinutesAgo: 1});
    expect((await as(u, `/devices/${online}/protection`)).body.protectionStatus).toBe('verified');
  });

  it("the device's own report of what it applied is what counts for the settings part", async () => {
    const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
    expect((await as(u, `/devices/${d}/protection`)).body.controls.deviceSettings.verified).toBe(false);
    const put = await request(app).put(`/api/v1/devices/${d}/protection-settings`).set('Authorization', `Bearer ${u.token}`).send({expectedVersion: 0, settings: {autoScans: true, riskDetection: true}});
    expect(put.status).toBe(200);
    await settings.recordAgentReport(db, {deviceId: d, version: 1, applied: {monitoring: 'active', autoScans: 'active', riskDetection: 'failed'}});
    const part = (await as(u, `/devices/${d}/protection`)).body.controls.deviceSettings;
    expect([part.verified, part.points]).toEqual([true, Math.round(40 * 2 / 3)]); // 2 of the 3 switched-on protections confirmed
  });

  it('threat status tells "no scan data" from "no threats found" from "threats found" from "unknown"', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const state = async () => (await as(u, `/devices/${d}/protection`)).body.threats;
    expect((await state()).state).toBe('no_scan_data');
    await scanRow(u.id, d, 'QUEUED');
    expect((await state()).state).toBe('scan_in_progress');
    await db.query(`DELETE FROM device_commands WHERE "deviceId"=$1`, [d]);
    await scanRow(u.id, d, 'COMPLETED', {threatsFound: 0});
    expect(await state()).toMatchObject({state: 'no_threats_detected', detected: 0});
    await db.query(`DELETE FROM device_commands WHERE "deviceId"=$1`, [d]);
    await scanRow(u.id, d, 'COMPLETED', {threatsFound: 2});
    expect(await state()).toMatchObject({state: 'threats_detected', detected: 2});
    await db.query(`DELETE FROM device_commands WHERE "deviceId"=$1`, [d]);
    await scanRow(u.id, d, 'COMPLETED', {summary: 'done'}); // finished but no count reported
    expect(await state()).toMatchObject({state: 'unknown', detected: null});
  });

  it('capabilities say what each action can do and why not', async () => {
    const u = await createUser(); const plain = await createDevice(u.id); const enrolled = await createDevice(u.id, {enrolled: true});
    const a = (await as(u, `/devices/${plain}/security/capabilities`)).body.actions;
    expect(a.lock).toMatchObject({supported: false}); expect(a.lock.reason).toMatch(/enrol/i);
    expect(a.remoteWipe.supported).toBe(false); expect(a.playAlarm.supported).toBe(false);
    expect(a.details.supported && a.rename.supported && a.exportReport.supported).toBe(true);
    const b = (await as(u, `/devices/${enrolled}/security/capabilities`)).body.actions;
    expect([b.lock.supported, b.locate.supported, b.backupNow.supported, b.lostMode.supported]).toEqual([true, true, true, true]);
    expect([b.remoteWipe.supported, b.playAlarm.supported]).toEqual([false, false]); // never, whatever the enrolment
    const ios = await createDevice(u.id, {enrolled: true, os: 'Windows'});
    expect((await as(u, `/devices/${ios}/security/capabilities`)).body.actions.lostMode.supported).toBe(false);
  });

  it('security events are this device only, and ordinary preference changes are not among them', async () => {
    const u = await createUser(); const d = await createDevice(u.id); const other = await createDevice(u.id);
    const log = (device, action) => db.query(`INSERT INTO device_audit_logs (id,"userId","deviceId",action,severity) VALUES ($1,$2,$3,$4,'INFO')`, [crypto.randomUUID(), u.id, device, action]);
    await log(d, 'DEVICE_COMMAND_DENIED:ATTESTATION_REQUIRED'); await log(d, 'DEVICE_PROTECTION_SETTINGS_UPDATED'); await log(d, 'Display preferences updated'); await log(other, 'DEVICE_LOCK_QUEUED');
    const items = (await as(u, `/devices/${d}/protection/events`)).body.items.map((e) => e.action);
    expect(items).toEqual(expect.arrayContaining(['DEVICE_COMMAND_DENIED:ATTESTATION_REQUIRED', 'DEVICE_PROTECTION_SETTINGS_UPDATED']));
    expect(items).not.toContain('Display preferences updated');
    expect(items).not.toContain('DEVICE_LOCK_QUEUED');
    expect((await as(u, `/devices/${d}/security/events`)).body.items.length).toBe(items.length);
  });

  it('everything is private to the owner and needs a sign-in', async () => {
    const owner = await createUser(); const intruder = await createUser(); const d = await createDevice(owner.id);
    for (const path of ['protection', 'security/capabilities', 'protection/events', 'security/events', 'security/report']) {
      expect((await as(intruder, `/devices/${d}/${path}`)).status).toBe(404);
      expect((await request(app).get(`/api/v1/devices/${d}/${path}`)).status).toBe(401);
    }
  });

  it('the report is a download, marks unverified items as such, and carries no keys or tokens', async () => {
    const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
    const res = await as(u, `/devices/${d}/security/report`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="ISC-[A-F0-9]{8}-security-report\.json"/);
    expect(res.body.scoreStatus).toBe('unverified');
    expect(res.body.controls.updateStatus).toMatchObject({verified: false, points: null});
    expect(res.body.notice).toMatch(/not an antivirus result/i);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/r6_key|token|secret|password/i);
  });
});
