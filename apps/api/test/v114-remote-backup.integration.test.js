/**
 * v11.4: a backup requested from the desktop is carried out by the phone and stored. The request becomes a BACKUP_NOW command the phone pulls; the phone reports progress; it uploads
 * ciphertext to the local object store through a signed, expiring link (the server measures size and SHA-256 itself and keeps nothing that does not match); the upload attaches
 * to the queued backup and commit completes it, its job and its command. Also: failure, expiry, wrong device, tampered links, and download. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'isc-v114-'));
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

describeDb('v11.4 remote backup: desktop request, phone upload (real PostgreSQL)', () => {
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
    scratch = await createScratchDatabase('isavecloud_v114_remote_backup_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v114-remote-backup'});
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

  it('the whole path: queue -> the phone pulls the command -> reports running -> uploads ciphertext -> commit completes the backup, its job and its command', async () => {
    const u = await createUser(); const d = await device(u.id);
    const q = await queue(u, d);
    expect(q.status).toBe(202);
    const backupId = q.body.backup.id; const commandId = q.body.command.id;

    const pulled = await as(u, 'get', `/device-agent/pending-commands?deviceId=${d}`);
    const cmd = pulled.body.commands.find((c) => c.id === commandId);
    expect(cmd).toMatchObject({command: 'BACKUP_NOW'});
    expect(cmd.payload.parameters).toMatchObject({backupId, backupType: 'FULL', encrypted: true, categories: ['Photos']});

    expect((await as(u, 'post', '/device-agent/backup-status').send({commandId, status: 'RUNNING', progress: 5})).status).toBe(200);
    expect((await row(`SELECT status FROM backup_jobs WHERE "backupId"=$1`, [backupId])).status).toBe('RUNNING');

    const file = encryptedFile();
    const s = await session(u, backupId, d, file);
    expect(s.status).toBe(201);
    expect(s.body.backupId).toBe(backupId); // attached to the queued request, not a new backup
    expect((await row(`SELECT status FROM device_backups WHERE id=$1`, [backupId])).status).toBe('RUNNING');
    expect((await put(s.body.uploadUrls[0].url, file.cipher)).status).toBe(200);

    const done = await commit(u, backupId);
    expect([done.status, done.body.integrityVerified]).toEqual([200, true]);
    expect(await row(`SELECT status, "sizeBytes"::int size, encrypted FROM device_backups WHERE id=$1`, [backupId])).toEqual({status: 'COMPLETED', size: 2048, encrypted: true});
    expect((await row(`SELECT status, progress FROM backup_jobs WHERE "backupId"=$1`, [backupId]))).toEqual({status: 'COMPLETED', progress: 100});
    expect((await row(`SELECT status FROM device_commands WHERE id=$1`, [commandId])).status).toBe('COMPLETED');

    // what is stored is exactly the ciphertext, and a signed download link returns it
    const local = require('../src/services/backup-local-storage');
    const key = (await row(`SELECT object_key FROM backup_files WHERE backup_id=$1`, [backupId])).object_key;
    expect(fs.readFileSync(local.pathFor(key)).equals(file.cipher)).toBe(true);
    const dl = await request(app).get(localPath((await local.createDownloadUrl(key)).url)).buffer(true).parse((res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect([dl.status, dl.body.equals(file.cipher)]).toEqual([200, true]);
  });

  it('the server keeps nothing that does not match the manifest: wrong size, wrong content, too much data, a tampered or foreign link', async () => {
    const u = await createUser(); const d = await device(u.id);
    const q = await queue(u, d); const backupId = q.body.backup.id;
    const file = encryptedFile();
    const s = await session(u, backupId, d, file); const url = s.body.uploadUrls[0].url;
    const key = (await row(`SELECT object_key FROM backup_files WHERE backup_id=$1`, [backupId])).object_key;
    const local = require('../src/services/backup-local-storage');
    expect((await put(url, file.cipher.subarray(0, 100))).status).toBe(400); // short
    expect((await put(url, crypto.randomBytes(2048))).status).toBe(400); // right size, wrong hash
    expect((await put(url, Buffer.concat([file.cipher, Buffer.from('extra')]))).status).toBeGreaterThanOrEqual(400); // too long
    expect(fs.existsSync(local.pathFor(key))).toBe(false);
    expect(fs.readdirSync(path.dirname(local.pathFor(key))).filter((f) => f.endsWith('.part'))).toEqual([]); // no partial files left behind
    const [body, mac] = url.split('/backup-objects/')[1].split('.');
    const tampered = `${body}.${mac.slice(0, -2)}xx`;
    expect((await request(app).put(`/api/v1/backup-objects/${tampered}`).send(file.cipher)).status).toBe(403);
    expect((await request(app).get(`/api/v1/backup-objects/${url.split('/backup-objects/')[1]}`)).status).toBe(403); // an upload link is not a download link
    expect((await commit(u, backupId)).status).toBe(409); // nothing was uploaded, so it cannot commit
    expect((await row(`SELECT status FROM device_backups WHERE id=$1`, [backupId])).status).not.toBe('COMPLETED');
  });

  it('only the device the request was for may fulfil it, and only the owner', async () => {
    const u = await createUser(); const other = await createUser(); const d = await device(u.id); const d2 = await device(u.id); const theirs = await device(other.id);
    const backupId = (await queue(u, d)).body.backup.id;
    const file = encryptedFile();
    const wrongDevice = await session(u, backupId, d2, file);
    expect([wrongDevice.status, wrongDevice.body.code]).toEqual([409, 'BACKUP_DEVICE_MISMATCH']);
    const stranger = await session(other, backupId, theirs, encryptedFile());
    expect(stranger.status).toBeGreaterThanOrEqual(400);
    expect((await row(`SELECT status FROM device_backups WHERE id=$1`, [backupId])).status).toBe('QUEUED');
    const q = await queue(other, theirs); // another account cannot report on someone else's command
    expect((await as(u, 'post', '/device-agent/backup-status').send({commandId: q.body.command.id, status: 'FAILED'})).status).toBe(404);
  });

  it('the phone can report that it failed: backup, job and command become FAILED, and nothing can then complete it', async () => {
    const u = await createUser(); const d = await device(u.id);
    const q = await queue(u, d); const backupId = q.body.backup.id; const commandId = q.body.command.id;
    const failed = await as(u, 'post', '/device-agent/backup-status').send({commandId, status: 'FAILED', reason: 'No folders were chosen on the phone.'});
    expect(failed.status).toBe(200);
    expect(await row(`SELECT status, "failureReason" reason FROM device_backups WHERE id=$1`, [backupId])).toEqual({status: 'FAILED', reason: 'No folders were chosen on the phone.'});
    expect((await row(`SELECT status FROM backup_jobs WHERE "backupId"=$1`, [backupId])).status).toBe('FAILED');
    expect((await row(`SELECT status FROM device_commands WHERE id=$1`, [commandId])).status).toBe('FAILED');
    expect((await as(u, 'post', '/device-agent/backup-status').send({commandId, status: 'RUNNING'})).status).toBe(409);
    expect((await as(u, 'post', '/device-agent/backup-status').send({commandId, status: 'COMPLETED'})).status).toBe(400); // completion is only by committed upload
    expect((await session(u, backupId, d, encryptedFile())).status).toBe(409);
  });

  it('a request the phone never picked up expires after an hour: the command, the backup and the job stop being queued, and a late upload is refused', async () => {
    const u = await createUser(); const d = await device(u.id);
    const q = await queue(u, d); const backupId = q.body.backup.id; const commandId = q.body.command.id;
    await db.query(`UPDATE device_commands SET "expiresAt" = NOW() - interval '1 minute', "issuedAt" = NOW() - interval '2 hours' WHERE id=$1`, [commandId]);
    await db.query(`UPDATE device_backups SET "createdAt" = NOW() - interval '2 hours' WHERE id=$1`, [backupId]);
    const pulled = await as(u, 'get', `/device-agent/pending-commands?deviceId=${d}`);
    expect(pulled.body.commands.find((c) => c.id === commandId)).toBeUndefined();
    expect((await row(`SELECT status FROM device_commands WHERE id=$1`, [commandId])).status).toBe('EXPIRED');
    expect((await row(`SELECT status FROM device_backups WHERE id=$1`, [backupId])).status).toBe('EXPIRED');
    expect((await row(`SELECT status FROM backup_jobs WHERE "backupId"=$1`, [backupId])).status).toBe('EXPIRED');
    expect((await session(u, backupId, d, encryptedFile())).status).toBe(409);
  });

  it('a request made for an unverified device is refused at the start', async () => {
    const u = await createUser(); const d = await device(u.id, 'pending_verification');
    const q = await queue(u, d);
    expect([q.status]).toEqual([404]);
  });
});
