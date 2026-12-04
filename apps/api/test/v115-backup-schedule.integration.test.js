/**
 * v11.5: scheduled backups. A per-device policy is validated and given a next run; the scheduler claims due policies exactly once, queues the same signed BACKUP_NOW the desktop button
 * queues (carrying the phone-side conditions and a long catch-up window), advances the next run, and records why a run was skipped. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'isc-v115-'));
const keys = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
Object.assign(process.env, {
  OBJECT_STORAGE_DRIVER: 'local',
  BACKUP_LOCAL_ROOT: root,
  BACKUP_LOCAL_PUBLIC_URL: 'http://phone.example/api/v1',
  BACKUP_COMMAND_PRIVATE_KEY_PEM: keys.privateKey.export({type: 'pkcs8', format: 'pem'}).replace(/\n/g, '\\n'),
  BACKUP_COMMAND_PUBLIC_KEY_PEM: keys.publicKey.export({type: 'spki', format: 'pem'}).replace(/\n/g, '\\n'),
});

const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

describeDb('v11.5 scheduled backups (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  const uuid = () => crypto.randomUUID();

  async function createUser() {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Backup User',TRUE,'USER','pro','pro','active',25,20,TRUE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),NOW())`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  const device = async (userId, trust = 'verified') => {
    const id = uuid();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,trust_status,"updatedAt") VALUES ($1,$2,'Galaxy A03s','PHONE','Android','SM-A037U',$3,NOW())`, [id, userId, trust]);
    return id;
  };
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const queue = (u, deviceId, extra = {}) => as(u, 'post', '/backups').set('Idempotency-Key', uuid()).send({deviceId, backupType: 'FULL', encrypted: true, categories: ['Photos'], ...extra});
  const row = async (sql, params) => (await db.query(sql, params)).rows[0];
  const localPath = (url) => new URL(url).pathname.replace(/^\/api\/v1/, '/api/v1');

  /** A stand-in for the phone's encrypted file: random ciphertext, with the manifest fields the server validates. */
  function encryptedFile(name = 'DCIM/photo.jpg') {
    const cipher = crypto.randomBytes(2048);
    return {
      cipher,
      manifest: {path: name, displayName: name, mimeType: 'image/jpeg', plaintextSizeBytes: 1900, encryptedSizeBytes: cipher.length, plaintextHash: sha(Buffer.from('plain')), encryptedHash: sha(cipher),
        encryptionFormat: 'ISCENC01', encryptionChunkSize: 65536, noncePrefixBase64: crypto.randomBytes(8).toString('base64')},
    };
  }
  const session = (u, backupId, deviceId, file) => as(u, 'post', '/backups/upload-sessions').set('Idempotency-Key', uuid()).send({backupId, deviceId, clientWrappedKey: 'fp1:' + 'a'.repeat(64), files: [file.manifest]});
  const commit = (u, backupId) => as(u, 'post', `/backups/${backupId}/commit`).set('Idempotency-Key', uuid()).send({});
  const put = (url, body) => request(app).put(localPath(url)).set('Content-Type', 'application/octet-stream').send(body);

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v115_schedule_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v115-schedule'});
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
  }, 300000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); fs.rmSync(root, {recursive: true, force: true}); } }, 60000);

  const upgrade = () => require('../src/routes/backup-upgrade');
  const schedule = () => require('../src/services/backup-schedule');
  const helpers = () => ({signedCommand: upgrade().signedCommand, ensureCommandSchema: upgrade().ensureCommandSchema});
  const setPolicy = (u, d, body = {}) => as(u, 'put', `/backups/policy/${d}`).send({enabled: true, schedule: '0 2 * * *', timezone: 'America/Chicago', wifiOnly: true, chargingOnly: true, minimumBatteryPercent: 30, ...body});
  const makeDue = (d) => db.query(`UPDATE backup_policies SET next_run_at = NOW() - INTERVAL '1 minute' WHERE device_id=$1`, [d]);

  it('saving a policy validates the schedule and time zone and computes the next run', async () => {
    const u = await createUser(); const d = await device(u.id);
    expect((await setPolicy(u, d, {schedule: '* * * * *'})).status).toBe(400);
    expect((await setPolicy(u, d, {schedule: '0 */5 * * *'})).status).toBe(400);
    expect((await setPolicy(u, d, {timezone: 'Mars/Olympus'})).status).toBe(400);
    const ok = await setPolicy(u, d);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({enabled: true, description: 'Daily at 02:00', timezone: 'America/Chicago', wifiOnly: true, chargingOnly: true, minimumBatteryPercent: 30});
    expect(new Date(ok.body.nextRunAt).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(ok.body.nextRunAt).getTime()).toBeLessThan(Date.now() + 25 * 3600 * 1000);
    expect((await as(u, 'get', `/backups/policy/${d}`)).body).toMatchObject({configured: true, description: 'Daily at 02:00'});
    const list = await as(u, 'get', '/backups/policies');
    expect(list.body.policies.find((p) => p.deviceId === d)).toMatchObject({description: 'Daily at 02:00', lastResult: null});
    expect((await as(u, 'get', '/backups/readiness')).body.nextScheduledBackup).toBe(ok.body.nextRunAt);
    const off = await setPolicy(u, d, {enabled: false});
    expect(off.body.nextRunAt).toBeNull();
    const other = await createUser();
    expect((await setPolicy(other, d)).status).toBe(404);
  });

  it('computes next runs in the owner time zone', () => {
    const {nextRun} = schedule();
    expect(nextRun('0 2 * * *', new Date('2026-11-28T00:00:00Z'), 'America/Chicago').toISOString()).toBe('2026-11-28T08:00:00.000Z');
    expect(nextRun('30 9 * * 1,3', new Date('2026-11-28T00:00:00Z'), 'UTC').toISOString()).toBe('2026-11-30T09:30:00.000Z');
    expect(nextRun('0 */6 * * *', new Date('2026-11-28T05:30:00Z'), 'UTC').toISOString()).toBe('2026-11-28T06:00:00.000Z');
    expect(nextRun('0 2 * * *', new Date('2026-11-28T08:00:00Z'), 'America/Chicago').toISOString()).toBe('2026-11-29T08:00:00.000Z');
    expect(nextRun('bad', new Date())).toBeNull();
  });

  it('a due policy queues one signed BACKUP_NOW carrying the phone conditions, and advances; running again queues nothing', async () => {
    const u = await createUser(); const d = await device(u.id);
    await setPolicy(u, d);
    await makeDue(d);
    const out = await schedule().runDuePolicies(helpers());
    const mine = out.find((o) => o.deviceId === d);
    expect(mine).toMatchObject({result: 'QUEUED'});
    const cmd = await row(`SELECT * FROM device_commands WHERE "deviceId"=$1 AND command='BACKUP_NOW'`, [d]);
    expect(cmd.status).toBe('QUEUED');
    expect(cmd.server_signature.split('.')).toHaveLength(3);
    expect(cmd.payload.parameters).toMatchObject({backupId: mine.backupId, backupType: 'INCREMENTAL', source: 'SCHEDULE', wifiOnly: true, chargingOnly: true, minimumBatteryPercent: 30, networkPolicy: 'WIFI_ONLY'});
    const hours = (new Date(cmd.expiresAt) - Date.now()) / 3600000;
    expect(hours).toBeGreaterThan(11); expect(hours).toBeLessThanOrEqual(12);
    expect(await row(`SELECT status, metadata->>'scheduled' scheduled FROM device_backups WHERE id=$1`, [mine.backupId])).toEqual({status: 'QUEUED', scheduled: 'true'});
    expect((await row(`SELECT "requestedBy" r FROM backup_jobs WHERE "backupId"=$1`, [mine.backupId])).r).toBe('SCHEDULE');
    const policy = await row(`SELECT * FROM backup_policies WHERE device_id=$1`, [d]);
    expect(new Date(policy.next_run_at).getTime()).toBeGreaterThan(Date.now());
    expect(policy.last_result).toBe('QUEUED');
    expect(policy.last_backup_id).toBe(mine.backupId);
    expect((await schedule().runDuePolicies(helpers())).filter((o) => o.deviceId === d)).toHaveLength(0);
    const pulled = await as(u, 'get', `/device-agent/pending-commands?deviceId=${d}`);
    expect(pulled.body.commands.map((c) => c.id)).toContain(cmd.id);
    const list = await as(u, 'get', '/backups/policies');
    expect(list.body.policies.find((p) => p.deviceId === d)).toMatchObject({lastResult: 'QUEUED', lastBackupStatus: 'QUEUED'});
  });

  it('two schedulers racing queue a due run exactly once', async () => {
    const u = await createUser(); const d = await device(u.id);
    await setPolicy(u, d);
    await makeDue(d);
    const [a, b] = await Promise.all([schedule().runDuePolicies(helpers()), schedule().runDuePolicies(helpers())]);
    const queued = [...a, ...b].filter((o) => o.deviceId === d && o.result === 'QUEUED');
    expect(queued).toHaveLength(1);
    expect((await row(`SELECT COUNT(*)::int n FROM device_commands WHERE "deviceId"=$1 AND command='BACKUP_NOW'`, [d])).n).toBe(1);
  });

  it('skips with a recorded reason (and still advances) when the device is unverified or a backup is already pending; disabled policies never run', async () => {
    const u = await createUser();
    const unverified = await device(u.id, 'pending');
    await setPolicy(u, unverified); await makeDue(unverified);
    const busy = await device(u.id);
    await setPolicy(u, busy); await queue(u, busy); await makeDue(busy);
    const off = await device(u.id);
    await setPolicy(u, off, {enabled: false});
    await db.query(`UPDATE backup_policies SET next_run_at = NOW() - INTERVAL '1 minute' WHERE device_id=$1`, [off]);
    const out = await schedule().runDuePolicies(helpers());
    expect(out.find((o) => o.deviceId === unverified)).toMatchObject({result: 'SKIPPED_DEVICE_NOT_VERIFIED'});
    expect(out.find((o) => o.deviceId === busy)).toMatchObject({result: 'SKIPPED_ALREADY_PENDING'});
    expect(out.find((o) => o.deviceId === off)).toBeUndefined();
    for (const id of [unverified, busy]) {
      const p = await row(`SELECT next_run_at, last_result FROM backup_policies WHERE device_id=$1`, [id]);
      expect(new Date(p.next_run_at).getTime()).toBeGreaterThan(Date.now());
      expect(p.last_result).toMatch(/^SKIPPED_/);
    }
    expect((await row(`SELECT COUNT(*)::int n FROM device_commands WHERE "deviceId"=$1`, [unverified])).n).toBe(0);
    expect((await row(`SELECT COUNT(*)::int n FROM device_audit_logs WHERE "deviceId"=$1 AND action='SCHEDULED_BACKUP_SKIPPED'`, [busy])).n).toBe(1);
  });

  it('a policy with no next run yet gets one and does not fire at once', async () => {
    const u = await createUser(); const d = await device(u.id);
    await setPolicy(u, d);
    await db.query(`UPDATE backup_policies SET next_run_at = NULL WHERE device_id=$1`, [d]);
    const out = await schedule().runDuePolicies(helpers());
    expect(out.filter((o) => o.deviceId === d)).toHaveLength(0);
    expect((await row(`SELECT next_run_at FROM backup_policies WHERE device_id=$1`, [d])).next_run_at).not.toBeNull();
  });

  it('a scheduled run that finds nothing new finishes as no-changes and leaves no failed snapshot; a desktop-requested one cannot', async () => {
    const u = await createUser(); const d = await device(u.id);
    await setPolicy(u, d); await makeDue(d);
    const mine = (await schedule().runDuePolicies(helpers())).find((o) => o.deviceId === d);
    const cmd = await row(`SELECT id FROM device_commands WHERE "deviceId"=$1 AND command='BACKUP_NOW'`, [d]);
    expect((await as(u, 'post', '/device-agent/backup-status').send({commandId: cmd.id, status: 'ACKNOWLEDGED'})).status).toBe(200);
    expect((await as(u, 'post', '/device-agent/backup-status').send({commandId: cmd.id, status: 'NO_CHANGES'})).status).toBe(200);
    expect((await row(`SELECT status FROM device_commands WHERE id=$1`, [cmd.id])).status).toBe('COMPLETED');
    expect(await row(`SELECT COUNT(*)::int n FROM device_backups WHERE id=$1`, [mine.backupId])).toEqual({n: 0});
    expect((await row(`SELECT last_result FROM backup_policies WHERE device_id=$1`, [d])).last_result).toBe('NO_CHANGES');

    const manual = await queue(u, d);
    const refused = await as(u, 'post', '/device-agent/backup-status').send({commandId: manual.body.command.id, status: 'NO_CHANGES'});
    expect(refused.status).toBe(409);
    expect((await row(`SELECT status FROM device_backups WHERE id=$1`, [manual.body.backup.id])).status).toBe('QUEUED');
  });
});
