/**
 * v11.6: push wake-up. The phone registers a Firebase token (one per device, owner-checked); a desktop-created or scheduled backup sends a data-only, high-priority, user-data-free
 * wake-up; tokens Firebase reports gone are forgotten; push problems never fail the backup. Firebase is faked; no network. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'isc-v116-'));
const keys = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
Object.assign(process.env, {
  OBJECT_STORAGE_DRIVER: 'local',
  BACKUP_LOCAL_ROOT: root,
  BACKUP_LOCAL_PUBLIC_URL: 'http://phone.example/api/v1',
  FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({type: 'service_account', project_id: 'test-project', client_email: 'push@test-project.iam.gserviceaccount.com', private_key: crypto.generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey.export({type: 'pkcs8', format: 'pem'})}),
  BACKUP_COMMAND_PRIVATE_KEY_PEM: keys.privateKey.export({type: 'pkcs8', format: 'pem'}).replace(/\n/g, '\\n'),
  BACKUP_COMMAND_PUBLIC_KEY_PEM: keys.publicKey.export({type: 'spki', format: 'pem'}).replace(/\n/g, '\\n'),
});

const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

describeDb('v11.6 push wake-up (real PostgreSQL)', () => {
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
    scratch = await createScratchDatabase('isavecloud_v116_push_wake_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v116-push-wake'});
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

  const push = () => require('../src/services/push-fcm');
  const registerToken = (u, deviceId, token) => as(u, 'put', '/device-agent/push-token').send({deviceId, token, platform: 'android'});
  const tokenA = `fcm-token-${'a'.repeat(40)}`;
  const tokenB = `fcm-token-${'b'.repeat(40)}`;
  let calls;
  const fakeFetch = (plan = {}) => async (url, init) => {
    calls.push({url: String(url), init});
    if (String(url).includes('oauth2.googleapis.com')) return {ok: true, status: 200, json: async () => ({access_token: 'ya29.test', expires_in: 3600})};
    const token = JSON.parse(init.body).message.token;
    const outcome = plan[token] || 'ok';
    if (outcome === 'ok') return {ok: true, status: 200, json: async () => ({name: 'projects/x/messages/1'})};
    if (outcome === 'gone') return {ok: false, status: 404, json: async () => ({error: {status: 'NOT_FOUND'}})};
    return {ok: false, status: 503, json: async () => ({error: {status: 'UNAVAILABLE'}})};
  };
  beforeEach(() => { calls = []; push()._reset(); push()._setFetch(fakeFetch()); });

  it('registers one current token per device, and a token belongs to one device only; strangers cannot register', async () => {
    const u = await createUser(); const d1 = await device(u.id); const d2 = await device(u.id);
    expect((await registerToken(u, d1, tokenA)).status).toBe(200);
    expect((await registerToken(u, d1, tokenB)).status).toBe(200); // rotated
    expect((await db.query('SELECT token FROM device_push_tokens WHERE device_id=$1', [d1])).rows.map((r) => r.token)).toEqual([tokenB]);
    expect((await registerToken(u, d2, tokenB)).status).toBe(200); // the token moved devices
    expect((await db.query('SELECT device_id FROM device_push_tokens WHERE token=$1', [tokenB])).rows.map((r) => r.device_id)).toEqual([d2]);
    const other = await createUser();
    expect((await registerToken(other, d1, tokenA)).status).toBe(404);
    expect((await as(u, 'put', '/device-agent/push-token').send({deviceId: d1, token: 'short'})).status).toBe(400);
  });

  it('sends a data-only, high-priority wake-up with no user data, and skips quietly when push is not configured', async () => {
    const u = await createUser(); const d = await device(u.id);
    await registerToken(u, d, tokenA);
    expect(await push().wakeDevice(u.id, d, 'BACKUP')).toBe(1);
    const send = calls.find((c) => c.url.includes('fcm.googleapis.com'));
    expect(send.url).toContain('/projects/test-project/messages:send');
    expect(send.init.headers.Authorization).toBe('Bearer ya29.test');
    const message = JSON.parse(send.init.body).message;
    expect(message).toEqual({token: tokenA, data: {type: 'WAKE', reason: 'BACKUP'}, android: {priority: 'HIGH', ttl: '3600s'}});
    expect(message.notification).toBeUndefined();
    const saved = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON; const savedPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH; delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH; push()._reset();
    expect(push().enabled()).toBe(false);
    expect(await push().wakeDevice(u.id, d)).toBe(0);
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = saved; if (savedPath !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT_PATH = savedPath; push()._reset();
  });

  it('forgets a token Firebase reports gone, keeps one that failed transiently, and never throws', async () => {
    const u = await createUser(); const d = await device(u.id);
    await registerToken(u, d, tokenA);
    push()._setFetch(fakeFetch({[tokenA]: 'down'}));
    expect(await push().wakeDevice(u.id, d)).toBe(0);
    expect((await row('SELECT COUNT(*)::int n FROM device_push_tokens WHERE device_id=$1', [d])).n).toBe(1);
    push()._setFetch(fakeFetch({[tokenA]: 'gone'}));
    expect(await push().wakeDevice(u.id, d)).toBe(0);
    expect((await row('SELECT COUNT(*)::int n FROM device_push_tokens WHERE device_id=$1', [d])).n).toBe(0);
    push()._setFetch(async () => { throw new Error('network down'); });
    expect(await push().wakeDevice(u.id, d)).toBe(0);
  });

  it('a desktop-created backup and a due scheduled backup both wake the phone', async () => {
    const u = await createUser(); const d = await device(u.id);
    await registerToken(u, d, tokenA);
    expect((await queue(u, d)).status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls.filter((c) => c.url.includes('messages:send'))).toHaveLength(1);

    const d2 = await device(u.id);
    await registerToken(u, d2, tokenB);
    await as(u, 'put', `/backups/policy/${d2}`).send({enabled: true, schedule: '0 2 * * *', timezone: 'UTC'});
    await db.query(`UPDATE backup_policies SET next_run_at = NOW() - INTERVAL '1 minute' WHERE device_id=$1`, [d2]);
    const upgrade = require('../src/routes/backup-upgrade');
    const out = await require('../src/services/backup-schedule').runDuePolicies({signedCommand: upgrade.signedCommand, ensureCommandSchema: upgrade.ensureCommandSchema});
    expect(out.find((o) => o.deviceId === d2)).toMatchObject({result: 'QUEUED'});
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls.filter((c) => c.url.includes('messages:send') && JSON.parse(c.init.body).message.token === tokenB)).toHaveLength(1);
  });
});
