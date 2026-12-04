/**
 * v11.7: cross-account (IDOR) authorization sweep. User A owns a device, backups, a queued BACKUP_NOW command, a restore job, an ownership document, a recovery case, a policy and a share.
 * User B (a fully authenticated, step-up-fresh, entitled user) tries every id-taking endpoint against A's ids and must get 403/404 -- never 2xx, never A's data -- and A's data must
 * be untouched afterwards. Also: signed object links are bound to the object/method they were issued for and expire, and sensitive actions refuse a session with no recent step-up.
 * Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'isc-v117-'));
const keys = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
Object.assign(process.env, {
  OBJECT_STORAGE_DRIVER: 'local',
  BACKUP_LOCAL_ROOT: root,
  DEVICE_WIPE_VERIFICATION_CODE: 'wipe-code-123456', DEVICE_DELETE_VERIFICATION_CODE: 'delete-code-123456',
  BACKUP_LOCAL_PUBLIC_URL: 'http://phone.example/api/v1',
  BACKUP_COMMAND_PRIVATE_KEY_PEM: keys.privateKey.export({type: 'pkcs8', format: 'pem'}).replace(/\n/g, '\\n'),
  BACKUP_COMMAND_PUBLIC_KEY_PEM: keys.publicKey.export({type: 'spki', format: 'pem'}).replace(/\n/g, '\\n'),
});

const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
const SECRET_NAME = 'ALPHA-PRIVATE-PHONE';

describeDb('v11.7 cross-account authorization (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  let A; let B; let ids;
  const uuid = () => crypto.randomUUID();

  async function createUser(label, {stale = false} = {}) {
    const id = uuid(); const email = `${label}-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,$3,TRUE,'USER','pro','pro','active',25,20,TRUE)`, [id, email, label]);
    const sid = uuid(); const at = stale ? new Date(Date.now() - 86400000) : new Date();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,$5,$5)`, [sid, id, uuid(), new Date(Date.now() + 86400000), at]);
    return {id, email, sid, token: signAccessToken({sub: id, email, sid})};
  }
  const device = async (userId, name, trust = 'verified') => {
    const id = uuid();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','Android','SM-A037U',$4,NOW())`, [id, userId, name, trust]);
    return id;
  };
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`).set('Idempotency-Key', uuid() + uuid());
  const row = async (sql, params) => (await db.query(sql, params)).rows[0];
  const pdf = () => Buffer.from(`%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n${crypto.randomBytes(8).toString('hex')}`);
  const local = () => require('../src/services/backup-local-storage');

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v117_cross_account_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v117-cross-account'});
    ({pool: db} = require('../src/db'));
    db.on('connect', (client) => client.on('error', () => {})); db.on('error', () => {}); // the scratch database is dropped WITH (FORCE) at the end; a still-open idle client then errors, which is expected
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

    A = await createUser('alpha'); B = await createUser('bravo');
    ids = {};
    ids.device = await device(A.id, SECRET_NAME);
    ids.device2 = await device(A.id, 'ALPHA-SECOND');
    ids.bDevice = await device(B.id, 'BRAVO-PHONE');

    // a desktop-requested backup: queued backup + job + BACKUP_NOW command
    const q = await as(A, 'post', '/backups').send({deviceId: ids.device, backupType: 'FULL', encrypted: true, categories: ['Photos']});
    expect(q.status).toBe(202);
    ids.queuedBackup = q.body.backup.id; ids.command = q.body.command.id;

    // a completed, object-verified backup with one file, and a restore job for it
    ids.backup = uuid();
    await db.query(`INSERT INTO device_backups(id,"userId","deviceId","backupType",status,encrypted,metadata,"sizeBytes","createdAt","updatedAt","completedAt") VALUES($1,$2,$3,'FULL'::"BackupType",'COMPLETED'::"BackupStatus",TRUE,$4::jsonb,10,NOW(),NOW(),NOW())`,
      [ids.backup, A.id, ids.device, JSON.stringify({objectVerifiedAt: new Date().toISOString()})]);
    const cipher = crypto.randomBytes(64); ids.objectKey = `users/${A.id}/backups/${ids.backup}/0-x`;
    ids.file = uuid();
    await db.query(`INSERT INTO backup_files(id,backup_id,user_id,relative_path,mime_type,size_bytes,plaintext_size_bytes,encrypted_size_bytes,plaintext_hash,ciphertext_hash,encryption_format,encryption_chunk_size,nonce_prefix_base64,object_key,status)
      VALUES($1,$2,$3,'a.jpg','image/jpeg',64,60,64,$4,$5,'ISCENC01',65536,$6,$7,'VERIFIED')`, [ids.file, ids.backup, A.id, sha(Buffer.from('p')), sha(cipher), crypto.randomBytes(8).toString('base64'), ids.objectKey]);
    ids.restoreJob = uuid();
    await db.query(`INSERT INTO backup_restore_jobs(id,"userId","backupId","sourceDeviceId","targetDeviceId",status,progress,"createdAt") VALUES($1,$2,$3,$4,$5,'QUEUED'::"BackupStatus",0,NOW())`, [ids.restoreJob, A.id, ids.backup, ids.device, ids.device2]);

    // a per-device schedule
    expect((await as(A, 'put', `/backups/policy/${ids.device}`).send({enabled: true, schedule: '0 2 * * *', timezone: 'UTC'})).status).toBe(200);

    // an ownership document
    const up = await request(app).post(`/api/v1/devices/${ids.device}/ownership-documents`).set('Authorization', `Bearer ${A.token}`)
      .field('type', 'PURCHASE_RECEIPT').field('source', 'FILES').field('metadata', JSON.stringify({merchantName: 'TechMart', purchaseDate: '2022-04-15', totalAmount: '169.59', invoiceNumber: 'TM-1', purchaserName: 'Alpha'}))
      .attach('file', pdf(), {filename: 'receipt.pdf', contentType: 'application/pdf'});
    expect(up.status).toBe(201); ids.doc = up.body.id;

    // a recovery case
    ids.case = uuid();
    await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [ids.case, A.id, ids.device]);

    const v2 = await as(A, 'post', '/recovery/cases').send({deviceId: ids.device2});
    expect([200, 201]).toContain(v2.status); ids.case2 = v2.body.id || v2.body.case?.id;
    expect(ids.case2).toBeTruthy();

    // a secure share
    const share = await as(A, 'post', '/secure-sharing').send({resourceName: 'Alpha evidence', recipientEmail: 'x@example.com'});
    ids.share = share.status === 201 ? share.body.id : uuid();
  }, 300000);
  // Dropping the scratch database WITH (FORCE) disconnects any client still open (fire-and-forget work); that disconnect is expected, not a failure.
  const expectedDisconnect = (error) => { if (!(error && (error.code === '57P01' || /Connection terminated|terminating connection/.test(String(error.message))))) throw error; };
  afterAll(async () => {
    process.on('uncaughtException', expectedDisconnect);
    try { await Promise.race([db?.end(), new Promise((resolve) => setTimeout(resolve, 15000))]); } catch { /* a probe may still hold a client; DROP ... WITH (FORCE) ends it */ }
    try { await scratch?.drop(); await new Promise((resolve) => setTimeout(resolve, 1500)); } finally { process.off('uncaughtException', expectedDisconnect); fs.rmSync(root, {recursive: true, force: true}); }
  }, 180000);

  /** Every id-taking route: [method, path, body]. B must be refused all of them. */
  const attacks = () => {
    const d = ids.device; const photo = uuid();
    return [
      // devices
      ['get', `/devices/${d}/details`], ['get', `/devices/${d}/diagnostics`], ['get', `/devices/${d}/security-status`], ['get', `/devices/${d}/activity-log`],
      ['get', `/devices/${d}/lock-policy`], ['get', `/devices/${d}/commands`], ['get', `/devices/${d}/location`], ['get', `/devices/${d}/location/timeline`], ['get', `/devices/${d}/location/export`],
      ['get', `/devices/${d}/audit-logs`], ['get', `/devices/${d}/security-events`], ['get', `/devices/${d}/storage-events`], ['get', `/devices/${d}/heartbeats`], ['get', `/devices/${d}/export-report`],
      ['patch', `/devices/${d}/rename`, {name: 'pwned'}], ['patch', `/devices/${d}/settings`, {monitoringEnabled: false}], ['patch', `/devices/${d}/identifiers`, {serialNumber: 'PWNED12345'}],
      ['post', `/devices/${d}/lock`, {}], ['post', `/devices/${d}/backup-now`, {}], ['post', `/devices/${d}/transfer-backup`, {targetDeviceId: ids.bDevice}], ['post', `/devices/${d}/play-siren`, {}],
      ['post', `/devices/${d}/secure-freeze`, {}], ['post', `/devices/${d}/wipe`, {verificationCode: 'wipe-code-123456'}], ['post', `/devices/${d}/ownership-proof`, {}], ['post', `/devices/${d}/locate`, {}],
      ['post', `/devices/${d}/security-scan`, {}], ['post', `/devices/${d}/update-os`, {}], ['post', `/devices/${d}/commands`, {commandType: 'LOCATE_DEVICE'}],
      ['post', `/mobile/devices/${d}/store-data`, {}],
      ['delete', `/devices/${d}/remove`], ['delete', `/devices/${d}/delete-permanently`, {verificationCode: 'delete-code-123456'}], ['delete', `/devices/${d}`],
      // photos, image, protection, patps, arpe, rep, dfe
      ['get', `/devices/${d}/image`], ['get', `/devices/${d}/photos`], ['get', `/devices/${d}/photos/${photo}`], ['delete', `/devices/${d}/photos/${photo}`],
      ['post', `/devices/${d}/photos`, {consent: true, base64: 'AAAA'}],
      ['get', `/devices/${d}/protection`], ['get', `/devices/${d}/security/capabilities`], ['get', `/devices/${d}/protection/events`], ['get', `/devices/${d}/security/events`], ['get', `/devices/${d}/security/report`],
      ['get', `/devices/${d}/protection-settings`], ['put', `/devices/${d}/protection-settings`, {expectedVersion: 0}], ['post', `/devices/${d}/protection-settings/restore`, {expectedVersion: 0}],
      ['get', `/patps/devices/${d}`], ['post', `/patps/devices/${d}/evidence-snapshot`, {}], ['post', `/patps/devices/${d}/revoke-agent`, {confirm: true}],
      ['get', `/devices/${d}/patps/status`], ['post', `/devices/${d}/patps/prevent-wipe`, {}], ['post', `/devices/${d}/patps/remote-wipe`, {}],
      ['get', `/arpe/devices/${d}`], ['post', `/arpe/devices/${d}/enrollment/start`, {}], ['post', `/arpe/devices/${d}/anti-reset/enable`, {}], ['post', `/arpe/devices/${d}/reset-recovery`, {}],
      ['post', `/arpe/devices/${d}/report-reset`, {}], ['post', `/arpe/devices/${d}/backup-hold/release`, {}],
      ['get', `/rep/devices/${d}/status`], ['get', `/rep/devices/${d}/incidents`], ['get', `/dfe/devices/${d}/encryption-status`],
      // registration location + transfers
      ['get', `/devices/${d}/registration-location`], ['delete', `/devices/${d}/registration-location`],
      ['get', `/devices/${d}/transfers`], ['post', `/devices/${d}/transfers`, {confirm: true, recipientEmail: 'z@example.com'}],
      // ownership documents
      ['get', `/devices/${d}/ownership-documents`], ['get', `/devices/${d}/ownership-evidence`],
      ['patch', `/ownership-documents/${ids.doc}/confirm`, {metadata: {merchantName: 'pwned'}}], ['get', `/ownership-documents/${ids.doc}/audit`],
      ['get', `/ownership-documents/${ids.doc}/download`], ['get', `/ownership-documents/${ids.doc}/download-url`], ['delete', `/ownership-documents/${ids.doc}`],
      ['patch', `/ownership-documents/${ids.doc}/review`, {decision: 'APPROVE'}],
      // commands
      ['get', `/commands/${ids.command}`], ['post', '/device-agent/backup-status', {commandId: ids.command, status: 'FAILED', reason: 'x'}],
      ['get', `/device-agent/pending-commands?deviceId=${d}`], ['put', '/device-agent/push-token', {deviceId: d, token: 'x'.repeat(40)}],
      // backups
      ['get', `/backups/${ids.backup}`], ['delete', `/backups/${ids.backup}`], ['delete', `/backups/${ids.queuedBackup}`],
      ['patch', `/backups/${ids.backup}/legal-hold`, {enabled: true}], ['post', `/backups/${ids.backup}/test-restore`, {}], ['post', `/backups/${ids.queuedBackup}/commit`, {}],
      ['get', `/backups/policy/${d}`], ['put', `/backups/policy/${d}`, {enabled: false, schedule: '0 3 * * *'}],
      ['get', `/backups/eligible-destination-devices?backupId=${ids.backup}`],
      ['post', '/backups/upload-sessions', {backupId: ids.queuedBackup, deviceId: d, clientWrappedKey: 'fp1:' + 'a'.repeat(64), files: [{path: 'a', displayName: 'a', mimeType: 'x/y', plaintextSizeBytes: 1, encryptedSizeBytes: 64, plaintextHash: 'a'.repeat(64), encryptedHash: 'b'.repeat(64), encryptionFormat: 'ISCENC01', encryptionChunkSize: 65536, noncePrefixBase64: crypto.randomBytes(8).toString('base64')}]}],
      ['post', '/backups', {deviceId: d, backupType: 'FULL', encrypted: true}],
      ['post', '/backups/restore', {backupId: ids.backup, targetDeviceId: ids.bDevice}],
      ['post', '/backups/restore', {backupId: uuid(), targetDeviceId: ids.device2}],
      ['get', `/backups/restore-jobs/${ids.restoreJob}/files`], ['post', `/backups/restore-jobs/${ids.restoreJob}/complete`, {items: []}],
      // recovery
      ['get', `/recovery/cases/${ids.case}`], ['get', `/recovery/cases/${ids.case2}`], ['post', `/recovery/cases/${ids.case}/lost-mode`, {}], ['post', `/recovery/cases/${ids.case}/lost-mode/stop`, {}], ['get', `/recovery/cases/${ids.case}/lost-mode`],
      ['patch', `/recovery/cases/${ids.case}/recovered`], ['patch', `/recovery/cases/${ids.case}/close`], ['get', `/recovery/cases/${ids.case}/locations`], ['get', `/recovery/cases/${ids.case}/evidence`],
      ['get', `/recovery/cases/${ids.case}/evidence/export`], ['get', `/recovery/cases/${ids.case}/evidence.zip`], ['get', `/recovery/cases/${ids.case}/backups`], ['get', `/recovery/cases/${ids.case}/audit`],
      ['get', `/recovery/cases/${ids.case}/live`], ['post', `/recovery/cases/${ids.case}/notify-trusted-contacts`, {}], ['get', `/recovery/cases/${ids.case}/audit-dashboard`],
      ['post', `/recovery/cases/${ids.case}/police-report`, {}], ['get', `/recovery/cases/${ids.case}/police-report.pdf`], ['get', `/recovery-cases/${ids.case}/police-report`],
      ['post', `/recovery/cases/${ids.case}/emergency-backup`, {}],
      ['get', `/recovery/devices/${d}/backups`], ['post', `/recovery/backups/${ids.backup}/signed-download-url`, {}], ['post', `/recovery/backups/${ids.backup}/signed-download-url`, {objectKey: ids.objectKey}],
      ['get', `/recovery/restore/jobs/${ids.restoreJob}`],
      // sharing
      ['patch', `/secure-sharing/${ids.share}/revoke`, {}], ['patch', `/secure-sharing/${ids.share}/extend`, {hours: 24}],
      ['get', `/secure-files/${uuid()}/content`], ['patch', `/secure-files/${uuid()}/share`, {}], ['delete', `/secure-files/${uuid()}`],
    ];
  };
  const label = (p) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (m) => Object.keys(ids).find((k) => ids[k] === m) || m);

  it('B is refused (403/404) on every id-taking endpoint of A, and no response mentions A', async () => {
    const failures = [];
    for (const [method, p, body] of attacks()) {
      let req = as(B, method, p);
      if (body !== undefined) req = req.send(body);
      const res = await req;
      const text = JSON.stringify(res.body || {}) + String(res.text || '').slice(0, 2000);
      const leaked = [SECRET_NAME, A.email, A.id].filter((needle) => text.includes(needle));
      // Features switched off for everyone refuse before touching anything (no state change, no data); an owner-scoped list may answer 200 with nothing in it.
      const switchedOff = [501, 503].includes(res.status) && /COMMAND_DELIVERY_UNAVAILABLE|WIPE_DISABLED/.test(text);
      const emptyList = res.status === 200 && p.endsWith('/transfers') && method === 'get' && JSON.stringify(res.body) === '[]';
      if (!(([403, 404].includes(res.status)) || switchedOff || emptyList) || leaked.length) failures.push(`${method.toUpperCase()} ${label(p)} -> ${res.status} ${leaked.length ? 'LEAK ' + leaked : text.slice(0, 120)}`);
    }
    expect(failures).toEqual([]);
  }, 300000);

  it('a regular customer cannot access administrator monitoring routes', async () => {
    const res = await as(B, 'get', '/admin/overview');
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(A.email);
  });

  it('billing checkout uses the authenticated account and ignores caller-supplied owner IDs', async () => {
    const beforeA = Number((await row(`SELECT count(*)::int AS n FROM billing_events WHERE user_id=$1 AND action='CHECKOUT_STARTED'`, [A.id])).n);
    const beforeB = Number((await row(`SELECT count(*)::int AS n FROM billing_events WHERE user_id=$1 AND action='CHECKOUT_STARTED'`, [B.id])).n);
    const res = await as(B, 'post', '/billing/checkout').send({planId: 'pro', email: A.email, userId: A.id, accountId: A.id});
    expect(res.status).toBe(200);
    const afterA = Number((await row(`SELECT count(*)::int AS n FROM billing_events WHERE user_id=$1 AND action='CHECKOUT_STARTED'`, [A.id])).n);
    const afterB = Number((await row(`SELECT count(*)::int AS n FROM billing_events WHERE user_id=$1 AND action='CHECKOUT_STARTED'`, [B.id])).n);
    expect(afterA).toBe(beforeA);
    expect(afterB).toBe(beforeB + 1);
  });

  it("B cannot upload a chunk into A's backup", async () => {
    const chunk = crypto.randomBytes(32);
    const res = await as(B, 'post', `/backups/${ids.backup}/chunks`).field('metadata', JSON.stringify({checksum: sha(chunk), chunkIndex: 0, totalChunks: 1})).attach('chunk', chunk, {filename: 'c.bin', contentType: 'application/octet-stream'});
    expect([403, 404]).toContain(res.status);
  });

  it("A's data is untouched after B's attempts", async () => {
    expect((await row(`SELECT name FROM devices WHERE id=$1`, [ids.device]))?.name).toBe(SECRET_NAME);
    expect(await row(`SELECT 1 x FROM device_backups WHERE id=$1`, [ids.backup])).toBeTruthy();
    expect((await row(`SELECT metadata FROM device_backups WHERE id=$1`, [ids.backup])).metadata.legalHold).toBeUndefined();
    expect((await row(`SELECT status FROM device_backups WHERE id=$1`, [ids.queuedBackup])).status).toBe('QUEUED');
    expect((await row(`SELECT status FROM device_commands WHERE id=$1`, [ids.command])).status).toBe('QUEUED');
    expect((await row(`SELECT status FROM backup_restore_jobs WHERE id=$1`, [ids.restoreJob])).status).toBe('QUEUED');
    expect((await row(`SELECT enabled FROM backup_policies WHERE device_id=$1`, [ids.device])).enabled).toBe(true);
    expect((await row(`SELECT deleted_at FROM ownership_documents WHERE id=$1`, [ids.doc])).deleted_at).toBeNull();
    expect((await row(`SELECT status FROM recovery_cases WHERE id=$1`, [ids.case])).status).toBe('OPEN');
    expect(Number((await row(`SELECT count(*) c FROM device_commands WHERE "deviceId"=$1`, [ids.device])).c)).toBe(1);
    expect(Number((await row(`SELECT count(*) c FROM device_backups WHERE "deviceId"=$1`, [ids.device])).c)).toBe(2);
  });

  it("lists never include A's resources for B", async () => {
    for (const p of ['/devices', '/backups', '/backups/policies', '/backups/jobs', '/backups/eligible-source-devices', '/secure-sharing', '/devices/registration-locations', '/billing/history']) {
      const res = await as(B, 'get', p);
      const text = JSON.stringify(res.body) + String(res.text || '');
      expect([p, ...[ids.device, ids.device2, ids.backup, ids.queuedBackup, ids.share, SECRET_NAME, A.email].filter((n) => text.includes(n))]).toEqual([p]);
    }
  });

  it('A itself still reaches those resources (the checks are ownership, not a blanket deny)', async () => {
    expect((await as(A, 'get', `/devices/${ids.device}/details`)).status).toBe(200);
    expect((await as(A, 'get', `/backups/${ids.backup}`)).status).toBe(200);
    expect((await as(A, 'get', `/ownership-documents/${ids.doc}/audit`)).status).toBe(200);
    expect((await as(A, 'get', `/recovery/cases/${ids.case2}`)).status).toBe(200);
  });

  describe('signed object links cannot cross accounts', () => {
    it("B cannot obtain a download link for A's restore job", async () => {
      const own = await as(A, 'get', `/backups/restore-jobs/${ids.restoreJob}/files`);
      expect(own.status).toBe(200);
      const other = await as(B, 'get', `/backups/restore-jobs/${ids.restoreJob}/files`);
      expect(other.status).toBe(404);
      expect(JSON.stringify(other.body)).not.toContain('backup-objects');
    });
    it('tokens are method- and key-bound, expire, and a tampered or re-keyed token is refused', async () => {
      const {url} = await local().createDownloadUrl(ids.objectKey);
      const token = new URL(url).pathname.split('/').pop();
      expect(local().verifyToken(token, 'put')).toBeFalsy(); // a download link cannot upload
      expect(local().verifyToken(token, 'get')?.key).toBe(ids.objectKey);
      expect(local().verifyToken(token, 'get', Date.now() + 2 * 3600 * 1000)).toBeFalsy(); // expired
      const [body, mac] = token.split('.');
      const swapped = Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(body, 'base64url').toString()), key: `users/${B.id}/x`})).toString('base64url') + '.' + mac;
      expect((await request(app).get(`/api/v1/backup-objects/${swapped}`)).status).toBe(403);
      expect((await request(app).put(`/api/v1/backup-objects/${swapped}`).send(Buffer.from('x'))).status).toBe(403);
      expect((await request(app).get(`/api/v1/backup-objects/${body}.${mac.slice(0, -2)}zz`)).status).toBe(403);
    });
    it("B's upload sessions only ever sign keys under B's own prefix", async () => {
      const cipher = crypto.randomBytes(64);
      const res = await as(B, 'post', '/backups/upload-sessions').send({deviceId: ids.bDevice, clientWrappedKey: 'fp1:' + 'a'.repeat(64), files: [{path: 'x.jpg', displayName: 'x', mimeType: 'x/y', plaintextSizeBytes: 1, encryptedSizeBytes: 64, plaintextHash: sha(Buffer.from('p')), encryptedHash: sha(cipher), encryptionFormat: 'ISCENC01', encryptionChunkSize: 65536, noncePrefixBase64: crypto.randomBytes(8).toString('base64')}]});
      expect(res.status).toBe(201);
      for (const u of res.body.uploadUrls) {
        const payload = local().verifyToken(new URL(u.url).pathname.split('/').pop(), 'put');
        expect(payload.key.startsWith(`users/${B.id}/`)).toBe(true);
      }
    });
  });

  describe('sensitive actions need a recent step-up', () => {
    it('a stale session cannot delete a backup, restore, remove/delete a device, or wipe', async () => {
      const S = await createUser('stale', {stale: true});
      const d = await device(S.id, 'STALE-A'); const d2 = await device(S.id, 'STALE-B');
      const backup = uuid();
      await db.query(`INSERT INTO device_backups(id,"userId","deviceId","backupType",status,encrypted,metadata,"sizeBytes","createdAt","updatedAt","completedAt") VALUES($1,$2,$3,'FULL'::"BackupType",'COMPLETED'::"BackupStatus",TRUE,$4::jsonb,10,NOW(),NOW(),NOW())`, [backup, S.id, d, JSON.stringify({objectVerifiedAt: new Date().toISOString()})]);
      const failures = [];
      for (const [m, p, body] of [['delete', `/backups/${backup}`], ['post', '/backups/restore', {backupId: backup, targetDeviceId: d2}], ['delete', `/devices/${d}/remove`], ['delete', `/devices/${d}`], ['post', `/devices/${d}/wipe`, {verificationCode: 'wipe-code-123456'}], ['post', `/devices/${d}/lock`, {}], ['post', `/devices/${d}/backup-now`, {}], ['post', `/devices/${d}/locate`, {}], ['post', `/devices/${d}/commands`, {commandType: 'REMOTE_LOCK'}], ['post', '/secure-sharing', {resourceName: 'stale-session-probe'}], ['patch', `/backups/${backup}/legal-hold`, {enabled: false}]]) {
        const r = await as(S, m, p).send(body || {});
        if (![401, 403].includes(r.status)) failures.push(`${m.toUpperCase()} ${label(p)} -> ${r.status}`);
      }
      expect(failures).toEqual([]);
      expect(await row(`SELECT 1 x FROM device_backups WHERE id=$1`, [backup])).toBeTruthy();
      expect(await row(`SELECT 1 x FROM devices WHERE id=$1`, [d])).toBeTruthy();
    });
  });

  describe('device-agent endpoints recheck ownership at execution time', () => {
    it('after a device changes owner, the former owner can no longer pull commands, report status or register a push token', async () => {
      const O = await createUser('orig'); const N = await createUser('newo');
      const d = await device(O.id, 'MOVING');
      const q = await as(O, 'post', '/backups').send({deviceId: d, backupType: 'FULL', encrypted: true, categories: ['Photos']});
      expect(q.status).toBe(202);
      expect((await as(O, 'get', `/device-agent/pending-commands?deviceId=${d}`)).status).toBe(200);
      await db.query(`UPDATE devices SET "userId"=$1 WHERE id=$2`, [N.id, d]);
      expect((await as(O, 'get', `/device-agent/pending-commands?deviceId=${d}`)).status).toBe(404);
      expect((await as(O, 'put', '/device-agent/push-token').send({deviceId: d, token: 'x'.repeat(40)})).status).toBe(404);
      expect((await as(N, 'get', `/device-agent/pending-commands?deviceId=${d}`)).body.commands).toEqual([]); // the old owner's queued command is not delivered to the new owner
    });
  });

  it('unsigned legacy mutation endpoints stay disabled', async () => {
    for (const [m, p] of [['post', '/device-agent/command-status'], ['post', '/device-agent/lock-status'], ['post', '/backups/agent-status']]) {
      expect((await as(A, m, p).send({commandId: ids.command, jobId: uuid(), status: 'COMPLETED'})).status).toBe(410);
    }
  });
});
