/**
 * v9.2 / R8.4 IDRIMS: device image catalog and owner photos against a real PostgreSQL scratch database: migrations, RBAC and MFA on staff mutations,
 * staged upload and four-eyes approval, revocation, matching, cross-account isolation, upload decoding and malware refusal, quota under concurrency,
 * evidence holds, deletion cleanup, retention of replaced bytes, unrecognized-model reports and the evidence entry. Opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const sharp = require('sharp');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const {startFakeClamd, EICAR} = require('./helpers/fake-clamd');
const {luhnValid} = require('../src/lib/device-identifier-quality');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v9.2 IDRIMS device images and owner photos (real PostgreSQL)', () => {
  let scratch; let app; let server; let db; let signAccessToken; let router; let photos; let evidence; let integration;
  let png; let png2;

  async function createUser({role = 'USER', grants = [], mfa = true} = {}) {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file,operations_permissions)
      VALUES ($1,$2,'Idrims User',TRUE,$3,'pro','pro','active',25,3,TRUE,$4::jsonb)`, [id, email, role, JSON.stringify(grants)]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),$5)`,
      [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, sid, email, token: signAccessToken({sub: id, email, sid})};
  }
  const staff = (extra = {}) => createUser({role: 'STAFF', grants: ['catalog'], ...extra});
  async function createDevice(userId, f = {}) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,model,brand,model_number,os_family,color,trust_status,"updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'verified',NOW())`,
      [id, userId, `dev-${id.slice(0, 6)}`, f.type || 'PHONE', f.model ?? 'Galaxy A03', f.brand ?? 'Samsung', f.modelNumber ?? 'SM-A037U', f.os ?? 'Android', f.color ?? 'Blue']);
    return id;
  }
  const as = (u, method, path) => request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${u.token}`);
  const b64 = (buffer) => buffer.toString('base64');
  const licence = (extra = {}) => ({source: 'Maker press kit', license: 'CC-BY-4.0', licenseReference: 'LIC-2026-001', rightsConfirmed: true, ...extra});
  const count = async (sql, params = []) => (await db.query(sql, params)).rows[0].c;
  const audits = async (userId) => (await db.query(`SELECT action FROM device_audit_logs WHERE "userId"=$1`, [userId])).rows.map((r) => r.action);

  async function newModel(admin, {manufacturer = 'Samsung', model = 'SM-A037U', aliases = []} = {}) {
    const res = await as(admin, 'post', '/staff/device-catalog/models').send({manufacturer, model, category: 'android', aliases});
    expect(res.status).toBe(201);
    return String(res.body.id);
  }
  async function stage(admin, modelId, extra = {}, buffer = png) {
    return as(admin, 'post', `/staff/device-catalog/models/${modelId}/images`).send({base64: b64(buffer), color: '', ...licence(), ...extra});
  }
  const imageRow = async (id) => (await db.query('SELECT * FROM idrims.images WHERE asset_key=$1', [`${id}.webp`])).rows[0];

  beforeAll(async () => {
    png = await sharp({create: {width: 640, height: 480, channels: 3, background: '#2255aa'}}).png().toBuffer();
    png2 = await sharp({create: {width: 320, height: 640, channels: 3, background: '#aa5522'}}).png().toBuffer();
    scratch = await createScratchDatabase('isavecloud_v92_idrims_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v92-idrims', DEVICE_REGISTRATION_RATE_LIMIT_PER_HOUR: '200'});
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
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb`);
    await addUpdatedAtDefaults(db);
    await require('../src/lib/device-conflicts').ensureDeviceConflictSchema();
    router = require('../src/idrims/router');
    photos = require('../src/idrims/photo-policy');
    evidence = require('../src/idrims/evidence');
    integration = require('../src/idrims/integration');
    app = require('../src/index').buildApp();
    server = require('http').createServer(app).listen(0, '127.0.0.1');
  }, 240000);

  afterAll(async () => { try { server?.close(); await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe('migrations', () => {
    it('apply the kit SQL once and again without error, and create the catalog tables', async () => {
      const fs = require('fs'); const path = require('path');
      for (const file of ['20261126_idrims_001_catalog.sql', '20261126_idrims_002_catalog_media.sql']) {
        await db.query(fs.readFileSync(path.join(__dirname, '../db/migrations', file), 'utf8')); // idempotent re-run
      }
      const tables = (await db.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='idrims' ORDER BY 1`)).rows.map((r) => r.table_name);
      expect(tables).toEqual(expect.arrayContaining(['aliases', 'images', 'media', 'models', 'unrecognized']));
    });
    it('the database itself enforces the media shape (a catalog row needs licence fields; ownership rows need an owner)', async () => {
      await expect(db.query(`INSERT INTO idrims.media(id,kind,mime,bytes,sha256,created_by) VALUES ($1,'catalog','image/webp','\\x00','x','a')`, [crypto.randomUUID()])).rejects.toMatchObject({code: '23514'});
      await expect(db.query(`INSERT INTO idrims.media(id,kind,device_id,mime,bytes,sha256,created_by) VALUES ($1,'ownership','d','image/webp','\\x00','x','a')`, [crypto.randomUUID()])).rejects.toMatchObject({code: '23514'});
    });
  });

  describe('RBAC, MFA and credentials on staff routes', () => {
    it('a normal user, a staff member without the catalog permission, and an unauthenticated caller are refused', async () => {
      const user = await createUser(); const noGrant = await createUser({role: 'STAFF'});
      expect((await as(user, 'get', '/staff/device-catalog')).status).toBe(403);
      const denied = await as(noGrant, 'get', '/staff/device-catalog');
      expect([denied.status, denied.body.code]).toEqual([403, 'DEPARTMENT_PERMISSION_REQUIRED']);
      expect((await request(app).get('/api/v1/staff/device-catalog')).status).toBe(401);
      expect((await as(user, 'post', '/staff/device-catalog/models').send({manufacturer: 'a', model: 'b', category: 'android'})).status).toBe(403);
    });
    it('a catalog mutation needs an MFA verification within five minutes, even for a permitted staff member', async () => {
      const s = await staff({mfa: false});
      const refused = await as(s, 'post', '/staff/device-catalog/models').send({manufacturer: 'a', model: 'b', category: 'android'});
      expect([refused.status, refused.body.code]).toEqual([403, 'MFA_STEP_UP_REQUIRED']);
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() - interval '10 minutes' WHERE id=$1`, [s.sid]);
      expect((await as(s, 'post', '/staff/device-catalog/models').send({manufacturer: 'a', model: 'b', category: 'android'})).status).toBe(403);
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() WHERE id=$1`, [s.sid]);
      expect((await as(s, 'post', '/staff/device-catalog/models').send({manufacturer: 'rbac-co', model: 'rbac-1', category: 'android'})).status).toBe(201);
    });
    it('a catalog mutation is audited, and a duplicate model is a 409 with a public code only', async () => {
      const s = await staff();
      await newModel(s, {manufacturer: 'Audited Co', model: 'AC-1'});
      expect(await audits(s.id)).toContain('DEVICE_CATALOG_MODEL_CREATED');
      const dup = await as(s, 'post', '/staff/device-catalog/models').send({manufacturer: 'Audited Co', model: 'AC-1', category: 'android'});
      expect([dup.status, dup.body]).toEqual([409, {code: 'MODEL_EXISTS'}]);
    });
    it('malformed ids and bodies are 400/404 with a code, never a database error', async () => {
      const s = await staff();
      const badId = await stage(s, '1; DROP TABLE idrims.media');
      expect([badId.status, badId.body]).toEqual([400, {code: 'INVALID_MODEL'}]);
      expect((await stage(s, '99999999')).status).toBe(404);
      expect((await as(s, 'post', '/staff/device-catalog/images/abc/approval').send({approved: true})).status).toBe(400);
      expect((await as(s, 'post', '/staff/device-catalog/models').send({manufacturer: 'x', model: 'y', category: 'spaceship'})).body).toEqual({code: 'INVALID_MODEL'});
    });
  });

  describe('catalog: staged upload, four-eyes approval, matching, revocation', () => {
    it('a staged image is invisible to users, approval needs a DIFFERENT staff actor, and approval then serves it', async () => {
      const uploader = await staff(); const approver = await staff(); const owner = await createUser();
      const modelId = await newModel(uploader, {manufacturer: 'Samsung', model: 'SM-A037U', aliases: ['Galaxy A03']});
      const staged = await stage(uploader, modelId);
      expect(staged.status).toBe(201);
      const row = await imageRow(staged.body.id);
      expect(row).toMatchObject({approved: false, license: 'CC-BY-4.0', license_reference: 'LIC-2026-001'});
      expect((await db.query('SELECT mime, octet_length(bytes) n FROM idrims.media WHERE id=$1', [staged.body.id])).rows[0]).toMatchObject({mime: 'image/webp'});

      const device = await createDevice(owner.id);
      expect((await as(owner, 'get', `/devices/${device}/image`)).body).toMatchObject({kind: 'generic', assetKey: 'android.svg'});
      expect((await as(owner, 'get', `/device-catalog/assets/${staged.body.id}.webp`)).status).toBe(404); // not approved: not served

      const preview = await as(uploader, 'get', `/staff/device-catalog/images/${row.id}/preview`);
      expect([preview.status, preview.headers['content-type']]).toEqual([200, 'image/webp']); // approvers can look before approving
      expect((await as(owner, 'get', `/staff/device-catalog/images/${row.id}/preview`)).status).toBe(403);

      expect((await as(uploader, 'post', `/staff/device-catalog/images/${row.id}/approval`).send({approved: true})).status).toBe(409); // same actor
      expect((await as(approver, 'post', `/staff/device-catalog/images/${row.id}/approval`).send({approved: true})).status).toBe(204);
      expect(await audits(approver.id)).toContain('CATALOG_IMAGE_APPROVAL');

      const match = (await as(owner, 'get', `/devices/${device}/image`)).body;
      expect(match).toMatchObject({kind: 'model', assetKey: `${staged.body.id}.webp`, representative: true});
      const asset = await as(owner, 'get', `/device-catalog/assets/${match.assetKey}`).buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
      expect(asset.status).toBe(200);
      expect(asset.headers).toMatchObject({'content-type': 'image/webp', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff'});
      expect(crypto.createHash('sha256').update(asset.body).digest('hex')).toBe(row.content_hash);

      // revocation: the image stops being served at once and the device falls back to the generic illustration
      expect((await as(approver, 'post', `/staff/device-catalog/images/${row.id}/approval`).send({approved: false})).status).toBe(204);
      expect((await as(owner, 'get', `/devices/${device}/image`)).body.kind).toBe('generic');
      expect((await as(owner, 'get', `/device-catalog/assets/${staged.body.id}.webp`)).status).toBe(404);
    });
    it('matches by model number first and the model name second, and uses the owner-declared colour only for a colour-specific image', async () => {
      const a = await staff(); const b = await staff(); const owner = await createUser();
      const modelId = await newModel(a, {manufacturer: 'Acme', model: 'Zed One', aliases: ['ZX-1']});
      const base = await stage(a, modelId); const blue = await stage(a, modelId, {color: 'Blue'}, png2);
      for (const staged of [base, blue]) await as(b, 'post', `/staff/device-catalog/images/${(await imageRow(staged.body.id)).id}/approval`).send({approved: true});
      const named = await createDevice(owner.id, {brand: 'Acme', model: 'Zed One', modelNumber: 'UNKNOWN-NUMBER', color: 'Blue'});
      expect((await as(owner, 'get', `/devices/${named}/image`)).body).toMatchObject({kind: 'model_color', assetKey: `${blue.body.id}.webp`});
      const plain = await createDevice(owner.id, {brand: 'Acme', model: 'Zed One', modelNumber: 'ZX-1', color: 'Green'});
      expect((await as(owner, 'get', `/devices/${plain}/image`)).body).toMatchObject({kind: 'model', assetKey: `${base.body.id}.webp`});
      const unknown = await createDevice(owner.id, {brand: 'Nobody', model: 'Nothing', modelNumber: 'N-0', type: 'LAPTOP', os: 'Windows'});
      expect((await as(owner, 'get', `/devices/${unknown}/image`)).body).toMatchObject({kind: 'generic', assetKey: 'laptop.svg'});
    });
    it('replacing an image un-approves the slot, keeps the old bytes until retention removes them, and never touches current media', async () => {
      const a = await staff(); const b = await staff();
      const modelId = await newModel(a, {manufacturer: 'Retain', model: 'R-1'});
      const first = await stage(a, modelId);
      await as(b, 'post', `/staff/device-catalog/images/${(await imageRow(first.body.id)).id}/approval`).send({approved: true});
      const second = await stage(a, modelId, {}, png2);
      expect((await imageRow(second.body.id))).toMatchObject({approved: false, approved_by: null});
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE id=$1`, [first.body.id])).toBe(1); // old bytes still stored...
      await db.query(`UPDATE idrims.media SET created_at = NOW() - interval '90 days' WHERE id=$1`, [first.body.id]);
      expect(await router.purgeOrphanedCatalogMedia(db, {days: 30})).toBe(1); // ...until retention clears them
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE id=$1`, [first.body.id])).toBe(0);
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE id=$1`, [second.body.id])).toBe(1);
    });
    it('reports approved legacy rows that have no stored bytes, and never offers them to a device', async () => {
      const a = await staff(); const owner = await createUser();
      const modelId = await newModel(a, {manufacturer: 'Legacy Co', model: 'L-1'});
      await db.query(`INSERT INTO idrims.images(model_id,color,asset_key,license,source,approved) VALUES ($1,'','legacy-asset.png','old licence','old source',true)`, [modelId]);
      const overview = await as(a, 'get', '/staff/device-catalog');
      expect(overview.body.legacyUnservable).toBeGreaterThanOrEqual(1);
      const device = await createDevice(owner.id, {brand: 'Legacy Co', model: 'L-1', modelNumber: 'L-1'});
      expect((await as(owner, 'get', `/devices/${device}/image`)).body.kind).toBe('generic');
    });
  });

  describe('upload decoding, limits and malware', () => {
    it('refuses non-images, SVG with script, animated/oversize pixels and bad base64 with a public code only', async () => {
      const s = await staff(); const modelId = await newModel(s, {manufacturer: 'Decode Co', model: 'D-1'});
      for (const [buffer, code] of [
        [Buffer.from('plain text pretending to be a picture'), 'INVALID_IMAGE'],
        [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'INVALID_IMAGE'],
        [await sharp({create: {width: 5000, height: 5000, channels: 3, background: '#000'}}).png().toBuffer(), 'INVALID_IMAGE'],
      ]) {
        const res = await stage(s, modelId, {}, buffer);
        expect([res.status, res.body]).toEqual([400, {code}]);
      }
      const badBase64 = await as(s, 'post', `/staff/device-catalog/models/${modelId}/images`).send({base64: 'not base64!!', ...licence()});
      expect([badBase64.status, badBase64.body]).toEqual([400, {code: 'INVALID_UPLOAD'}]);
      expect((await stage(s, modelId, {rightsConfirmed: false})).body).toEqual({code: 'LICENSE_REQUIRED'});
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE kind='catalog' AND model_id=$1`, [modelId])).toBe(0);
    });
    it('refuses an upload larger than the 7 MiB route limit from the declared length, before reading or parsing the body', async () => {
      const s = await staff(); const modelId = await newModel(s, {manufacturer: 'Big Co', model: 'B-1'});
      const status = await new Promise((resolve, reject) => {
        const req = require('http').request({method: 'POST', host: '127.0.0.1', port: server.address().port, path: `/api/v1/staff/device-catalog/models/${modelId}/images`,
          headers: {Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json', 'Content-Length': String(8 * 1024 * 1024)}}, (res) => { res.resume(); resolve(res.statusCode); req.destroy(); });
        req.on('error', (error) => (error.code === 'ECONNRESET' ? undefined : reject(error)));
        req.write('{"base64":"AAAA'); // only a few bytes are ever sent; the verdict comes from the header
      });
      expect(status).toBe(413);
    });
    describe('malware scanning on both upload routes', () => {
      let clamd;
      beforeAll(async () => { clamd = await startFakeClamd('normal'); Object.assign(process.env, {MALWARE_SCAN_MODE: 'clamd', CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: String(clamd.port)}); });
      afterAll(() => { clamd.close(); delete process.env.MALWARE_SCAN_MODE; });
      it('an infected upload is refused (422), nothing is stored, and the signature is not returned', async () => {
        const s = await staff(); const owner = await createUser(); const modelId = await newModel(s, {manufacturer: 'Scan Co', model: 'S-1'});
        const infected = Buffer.concat([png, Buffer.from(EICAR)]);
        const res = await stage(s, modelId, {}, infected);
        expect([res.status, res.body.code]).toEqual([422, 'MALWARE_DETECTED']);
        expect(JSON.stringify(res.body)).not.toMatch(/eicar/i);
        const device = await createDevice(owner.id);
        const photo = await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(infected), consent: true});
        expect([photo.status, photo.body.code]).toEqual([422, 'MALWARE_DETECTED']);
        expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE kind='ownership' AND device_id=$1`, [device])).toBe(0);
        expect((await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true})).status).toBe(201); // a clean file passes
      });
      it('with the scanner down the upload is refused (fail closed), not accepted unscanned', async () => {
        process.env.CLAMAV_PORT = '1'; process.env.MALWARE_SCAN_TIMEOUT_MS = '1500';
        try {
          const owner = await createUser(); const device = await createDevice(owner.id);
          const res = await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true});
          expect(res.status).toBe(503);
          expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE kind='ownership' AND device_id=$1`, [device])).toBe(0);
        } finally { process.env.CLAMAV_PORT = String(clamd.port); delete process.env.MALWARE_SCAN_TIMEOUT_MS; }
      });
    });
  });

  describe('owner photos', () => {
    it('needs consent, stores only a sanitized WebP derivative, and records an audit entry per action', async () => {
      const owner = await createUser(); const device = await createDevice(owner.id);
      expect((await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png)})).body).toEqual({code: 'CONSENT_REQUIRED'});
      const created = await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true});
      expect([created.status, created.body.kind]).toEqual([201, 'owner_submitted_photo']);
      const stored = (await db.query(`SELECT mime, bytes, owner_id, created_by FROM idrims.media WHERE id=$1`, [created.body.id])).rows[0];
      expect([stored.mime, stored.owner_id, stored.created_by]).toEqual(['image/webp', owner.id, owner.id]);
      expect((await sharp(stored.bytes).metadata()).format).toBe('webp');
      expect(stored.bytes.equals(png)).toBe(false); // never the uploaded bytes
      const list = await as(owner, 'get', `/devices/${device}/photos`);
      expect(list.body).toHaveLength(1);
      expect((await as(owner, 'get', `/devices/${device}/photos/${created.body.id}`)).headers['cache-control']).toBe('private, no-store');
      expect((await as(owner, 'delete', `/devices/${device}/photos/${created.body.id}`)).status).toBe(204);
      expect(await audits(owner.id)).toEqual(expect.arrayContaining(['DEVICE_PHOTO_CREATED', 'DEVICE_PHOTO_READ', 'DEVICE_PHOTO_DELETED']));
    });
    it("another account cannot list, read, upload to or delete someone else's device photos; a made-up photo id is a 404", async () => {
      const owner = await createUser(); const other = await createUser(); const device = await createDevice(owner.id);
      const created = await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true});
      expect((await as(other, 'get', `/devices/${device}/photos`)).status).toBe(404);
      expect((await as(other, 'get', `/devices/${device}/photos/${created.body.id}`)).status).toBe(404);
      expect((await as(other, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true})).status).toBe(404);
      expect((await as(other, 'delete', `/devices/${device}/photos/${created.body.id}`)).status).toBe(404);
      expect((await as(other, 'get', `/devices/${device}/image`)).status).toBe(404);
      expect((await as(owner, 'get', `/devices/${device}/photos/${crypto.randomUUID()}`)).status).toBe(404);
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE id=$1`, [created.body.id])).toBe(1);
    });
    it('enforces the per-device quota, and eight simultaneous uploads can never exceed it', async () => {
      const owner = await createUser(); const device = await createDevice(owner.id);
      const variants = await Promise.all(Array.from({length: 8}, (_, i) => sharp({create: {width: 200 + i, height: 200, channels: 3, background: {r: 10 * i, g: 90, b: 160}}}).png().toBuffer()));
      const results = await Promise.all(variants.map((v) => as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(v), consent: true})));
      const ok = results.filter((r) => r.status === 201).length;
      const refused = results.filter((r) => r.status === 409 && r.body.code === 'PHOTO_QUOTA_EXCEEDED').length;
      expect([ok, refused]).toEqual([photos.LIMITS.perDevice, 8 - photos.LIMITS.perDevice]);
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE kind='ownership' AND device_id=$1`, [device])).toBe(photos.LIMITS.perDevice);
    });
    it('rate limits uploads per account', async () => {
      const owner = await createUser(); const device = await createDevice(owner.id);
      const statuses = [];
      for (let i = 0; i < 13; i += 1) statuses.push((await as(owner, 'post', `/devices/${device}/photos`).send({base64: 'not-base64!', consent: true})).status);
      expect(statuses).toContain(429);
    });
    it('an open recovery case or ownership dispute holds the photos: deletion is refused (423) until it ends', async () => {
      const owner = await createUser(); const device = await createDevice(owner.id);
      const created = await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true});
      const caseId = crypto.randomUUID();
      await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [caseId, owner.id, device]);
      const held = await as(owner, 'delete', `/devices/${device}/photos/${created.body.id}`);
      expect([held.status, held.body.code]).toEqual([423, 'EVIDENCE_HOLD']);
      expect(await photos.cleanupDevicePhotos(db, device)).toEqual({removed: 0, kept: 1}); // removal paths respect the same hold
      await db.query(`UPDATE recovery_cases SET status='RECOVERED' WHERE id=$1`, [caseId]);
      expect((await as(owner, 'delete', `/devices/${device}/photos/${created.body.id}`)).status).toBe(204);
    });
    it('a suspended or deleted account cannot add photos (lifecycle re-checked under the lock)', async () => {
      const owner = await createUser(); const device = await createDevice(owner.id);
      await db.query(`UPDATE users SET account_deleted_at = NOW() WHERE id=$1`, [owner.id]);
      const res = await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true});
      expect(res.status).toBeGreaterThanOrEqual(401);
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE kind='ownership' AND device_id=$1`, [device])).toBe(0);
    });
  });

  describe('deletion, ownership change and evidence', () => {
    it('removing a device removes its owner photos; erasing an account removes the account photos', async () => {
      const owner = await createUser(); const d1 = await createDevice(owner.id); const d2 = await createDevice(owner.id);
      for (const d of [d1, d2]) await as(owner, 'post', `/devices/${d}/photos`).send({base64: b64(png), consent: true});
      expect((await as(owner, 'delete', `/devices/${d1}`)).status).toBe(200);
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE device_id=$1`, [d1])).toBe(0);
      expect(await photos.cleanupOwnerPhotos(db, owner.id)).toEqual({removed: 1, kept: 0});
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE owner_id=$1`, [owner.id])).toBe(0);
    });
    it("a caller cannot trigger photo cleanup for a device they do not own", async () => {
      const owner = await createUser(); const intruder = await createUser(); const device = await createDevice(owner.id);
      await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true});
      expect((await as(intruder, 'delete', `/devices/${device}`)).status).toBe(404);
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE device_id=$1`, [device])).toBe(1);
    });
    it('a change of owner removes the previous owner\'s photos and the new owner can never see them', async () => {
      const first = await createUser(); const second = await createUser(); const device = await createDevice(first.id);
      const created = await as(first, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true});
      await db.query(`UPDATE devices SET "userId"=$2 WHERE id=$1`, [device, second.id]);
      expect((await as(second, 'get', `/devices/${device}/photos`)).body).toEqual([]); // reads also require owner_id = caller
      expect((await as(second, 'get', `/devices/${device}/photos/${created.body.id}`)).status).toBe(404);
      expect(await photos.onDeviceOwnerChanged(db, device, first.id)).toEqual({removed: 1});
    });
    it('orphaned photos (device gone, no hold) are reconciled away, but not while a case still holds them', async () => {
      const owner = await createUser(); const gone = crypto.randomUUID(); const heldDevice = await createDevice(owner.id);
      const insert = (deviceId) => db.query("INSERT INTO idrims.media(id,kind,device_id,owner_id,mime,bytes,sha256,created_by) VALUES ($1,'ownership',$2,$3,'image/webp',$4,'x',$3)", [crypto.randomUUID(), deviceId, owner.id, Buffer.from([0])]);
      await insert(gone);
      expect(await photos.reconcileOwnershipPhotos(db)).toBeGreaterThanOrEqual(1);
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE device_id=$1`, [gone])).toBe(0);
      await insert(heldDevice); // device still exists: untouched
      expect(await photos.reconcileOwnershipPhotos(db)).toBe(0);
      expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE device_id=$1`, [heldDevice])).toBe(1);
    });
    it('the evidence entry names the illustration, freezes its hash, labels it as not proof of ownership, and carries no bytes or private photos', async () => {
      const a = await staff(); const b = await staff(); const owner = await createUser();
      const modelId = await newModel(a, {manufacturer: 'Evidence Co', model: 'E-1'});
      const staged = await stage(a, modelId);
      await as(b, 'post', `/staff/device-catalog/images/${(await imageRow(staged.body.id)).id}/approval`).send({approved: true});
      const device = await createDevice(owner.id, {brand: 'Evidence Co', model: 'E-1', modelNumber: 'E-1'});
      await as(owner, 'post', `/devices/${device}/photos`).send({base64: b64(png), consent: true});
      const row = (await db.query('SELECT id, type, model, brand, model_number, os_family, color FROM devices WHERE id=$1', [device])).rows[0];
      const entry = await evidence.imageEvidence(db, integration.deviceIdentity(row));
      expect(entry).toMatchObject({imageKind: 'model', assetKey: `${staged.body.id}.webp`, contentHash: (await imageRow(staged.body.id)).content_hash, label: expect.stringMatching(/not proof of ownership/)});
      expect(Object.keys(entry)).not.toEqual(expect.arrayContaining(['bytes', 'photos']));
    });
  });

  describe('unrecognized model reports', () => {
    it('registration reports the model once per registration (counts are reports, not unique devices), with no serial or IMEI, and stops once an alias exists', async () => {
      const owner = await createUser(); const s = await staff();
      const imei = () => { const body = `35${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`; for (let d = 0; d < 10; d += 1) if (luhnValid(`${body}${d}`)) return `${body}${d}`; };
      const serial = () => `RS${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const register = (ids) => as(owner, 'post', '/devices').send({name: 'Phone', type: 'PHONE', brand: 'Brandnew', model: 'Unseen Pro', modelNumber: 'UP-1', serialNumber: ids.serial, imei: ids.imei});
      const first = {imei: imei(), serial: serial()}; const second = {imei: imei(), serial: serial()};
      expect((await register(first)).status).toBe(201);
      expect((await register(second)).status).toBe(201);
      const hitsNow = async () => Number((await db.query(`SELECT hits FROM idrims.unrecognized WHERE manufacturer='brandnew' AND identifier='up-1'`)).rows[0]?.hits || 0);
      const until = async (n) => { for (let i = 0; i < 100 && (await hitsNow()) < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 100)); }; // the report is fire-and-forget after the response
      await until(2);
      const row = (await db.query(`SELECT * FROM idrims.unrecognized WHERE manufacturer='brandnew' AND identifier='up-1'`)).rows[0];
      expect([Number(row.hits), row.category]).toEqual([2, 'android']);
      expect(JSON.stringify(row)).not.toContain(first.imei); expect(JSON.stringify(row)).not.toContain(first.serial);
      await newModel(s, {manufacturer: 'Brandnew', model: 'UP-1'});
      expect((await register({imei: imei(), serial: serial()})).status).toBe(201);
      await new Promise((resolve) => setTimeout(resolve, 1500)); // nothing should be counted now; give a wrong report time to arrive
      expect(await hitsNow()).toBe(2);
    });
  });

  describe('errors never expose internals', () => {
    it('an unexpected failure is a generic 503 with a code, not a stack or database message', async () => {
      const s = await staff();
      await db.query('ALTER TABLE idrims.unrecognized RENAME TO unrecognized_away');
      try {
        const res = await as(s, 'get', '/staff/device-catalog');
        expect([res.status, res.body]).toEqual([503, {code: 'IDRIMS_UNAVAILABLE'}]);
      } finally { await db.query('ALTER TABLE idrims.unrecognized_away RENAME TO unrecognized'); }
    });
  });
});
