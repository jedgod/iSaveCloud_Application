/**
 * v9.3: follow-ups to R8.3 / R8.4 on a real PostgreSQL scratch database: QR pairing for the registration location, the legal-hold control for
 * operations staff, reconciliation of legacy catalog assets, and the owner-photo page of the police report. Opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const sharp = require('sharp');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v9.3 R8.3/R8.4 follow-ups (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let service; let png;
  const CONSENT = () => ({granted: true, version: service.CONSENT_VERSION});

  async function createUser({role = 'USER', mfa = true} = {}) {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Follow Up',TRUE,$3,'pro','pro','active',25,3,TRUE)`, [id, email, role]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),$5)`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, sid, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const fix = (deviceId, extra = {}) => ({deviceId, latitude: 38.9896, longitude: -76.9378, accuracy: 12.5, capturedAt: new Date().toISOString(), source: 'DEVICE_GPS', method: 'QR', consent: CONSENT(), ...extra});
  const count = async (sql, params = []) => (await db.query(sql, params)).rows[0].c;

  beforeAll(async () => {
    png = await sharp({create: {width: 400, height: 300, channels: 3, background: '#2255aa'}}).png().toBuffer();
    scratch = await createScratchDatabase('isavecloud_v93_followups_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v93-followups'});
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
    service = require('../src/services/registration-location');
    app = require('../src/index').buildApp();
  }, 240000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe('QR pairing for the registration location', () => {
    const pair = (u, deviceId) => as(u, 'post', '/devices/registration-location/pairing').send({deviceId});
    const paired = (u, body) => as(u, 'post', '/devices/registration-location/paired').send(body);

    it('creates a one-time code for the owner only, stores just its hash, and the QR link carries the device and the code', async () => {
      const owner = await createUser(); const other = await createUser(); const d = await createDevice(owner.id);
      const res = await pair(owner, d);
      expect(res.status).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.link).toBe(`isavecloud://register-location?deviceId=${encodeURIComponent(d)}&code=${encodeURIComponent(res.body.code)}`);
      const row = (await db.query('SELECT code_hash FROM device_registration_pairings WHERE "deviceId"=$1', [d])).rows[0];
      expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.code_hash).not.toBe(res.body.code);
      expect((await pair(other, d)).status).toBe(404);
      expect((await pair(owner, crypto.randomUUID())).status).toBe(404);
    });

    it('a phone that scanned the code records its own fix: stored as a paired QR scan, never as hardware-verified', async () => {
      const owner = await createUser(); const d = await createDevice(owner.id);
      const {code} = (await pair(owner, d)).body;
      const res = await paired(owner, fix(d, {pairingCode: code}));
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({method: 'QR', source: 'DEVICE_GPS', attestation: 'UNATTESTED', pairedScan: true, lat: 38.9896, lng: -76.9378});
      const audit = (await db.query(`SELECT metadata FROM device_audit_logs WHERE "userId"=$1 AND action='REGISTRATION_LOCATION_RECORDED'`, [owner.id])).rows[0];
      expect(audit.metadata).toMatchObject({pairedScan: true, method: 'QR'});
      await expect(db.query('UPDATE device_registration_locations SET paired_scan = FALSE WHERE "deviceId"=$1', [d])).rejects.toMatchObject({code: '23000'});
    });

    it('a code works once, for its own device and account, and only until it expires', async () => {
      const owner = await createUser(); const intruder = await createUser();
      const a = await createDevice(owner.id); const b = await createDevice(owner.id); const theirs = await createDevice(intruder.id);
      const {code} = (await pair(owner, a)).body;
      expect((await paired(owner, fix(b, {pairingCode: code}))).body.code).toBe('PAIRING_INVALID'); // another device
      expect((await paired(intruder, fix(theirs, {pairingCode: code}))).body.code).toBe('PAIRING_INVALID'); // another account
      expect((await paired(owner, fix(a, {pairingCode: 'not-the-code'}))).body.code).toBe('PAIRING_INVALID');
      expect((await paired(owner, fix(a, {pairingCode: code}))).status).toBe(201);
      expect((await paired(owner, fix(a, {pairingCode: code}))).status).toBe(403); // spent (and the location is never replaced)
      const c = await createDevice(owner.id);
      const stale = (await pair(owner, c)).body.code;
      await db.query(`UPDATE device_registration_pairings SET expires_at = NOW() - interval '1 minute' WHERE "deviceId"=$1`, [c]);
      expect((await paired(owner, fix(c, {pairingCode: stale}))).body.code).toBe('PAIRING_INVALID');
      expect(await count('SELECT count(*)::int c FROM device_registration_locations WHERE "deviceId"=ANY($1::text[])', [[b, c, theirs]])).toBe(0);
    });

    it('a refused attempt does not spend the code, and a newer code replaces an older unused one', async () => {
      const owner = await createUser(); const d = await createDevice(owner.id);
      const first = (await pair(owner, d)).body.code;
      const bad = await paired(owner, fix(d, {pairingCode: first, latitude: 95}));
      expect([bad.status, bad.body.code]).toEqual([400, 'LOCATION_OUT_OF_RANGE']);
      const second = (await pair(owner, d)).body.code;
      expect((await paired(owner, fix(d, {pairingCode: first}))).body.code).toBe('PAIRING_INVALID'); // replaced
      expect((await paired(owner, fix(d, {pairingCode: second}))).status).toBe(201);
    });

    it('a QR claim without the code is refused on both routes, and no code is issued once a location exists', async () => {
      const owner = await createUser(); const d = await createDevice(owner.id);
      expect((await paired(owner, fix(d))).body.code).toBe('PAIRING_REQUIRED');
      const direct = await as(owner, 'post', '/devices/registration-location').send(fix(d));
      expect([direct.status, direct.body.code]).toEqual([400, 'PAIRING_REQUIRED']);
      const {code} = (await pair(owner, d)).body;
      await paired(owner, fix(d, {pairingCode: code}));
      expect((await pair(owner, d)).status).toBe(409);
    });
  });

  describe('legal hold control for operations staff', () => {
    const hold = (u, deviceId, body) => as(u, 'put', `/operations/devices/${deviceId}/registration-location/hold`).send(body);
    async function located() {
      const owner = await createUser(); const d = await createDevice(owner.id);
      await as(owner, 'post', '/devices/registration-location').send(fix(d, {method: 'AUTO_DETECT'}));
      return {owner, d};
    }
    it('only a Super Admin with MFA verified in the last five minutes and a written reason can place a hold; it then blocks the owner and device removal', async () => {
      const {owner, d} = await located();
      const admin = await createUser({role: 'SUPER_ADMIN'}); const plain = await createUser({role: 'ADMIN'}); const staff = await createUser({role: 'STAFF'});
      expect((await hold(plain, d, {hold: true, reason: 'court order 42'})).status).toBe(403);
      expect((await hold(staff, d, {hold: true, reason: 'court order 42'})).status).toBe(403);
      expect((await hold(admin, d, {hold: true, reason: ''})).status).toBe(400);
      expect((await hold(admin, d, {hold: 'yes', reason: 'court order 42'})).status).toBe(400);
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() - interval '10 minutes' WHERE id=$1`, [admin.sid]);
      expect((await hold(admin, d, {hold: true, reason: 'court order 42'})).status).toBe(403);
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() WHERE id=$1`, [admin.sid]);
      expect((await hold(admin, crypto.randomUUID(), {hold: true, reason: 'court order 42'})).status).toBe(404);
      const placed = await hold(admin, d, {hold: true, reason: 'court order 42'});
      expect([placed.status, placed.body]).toEqual([200, {deviceId: d, legalHold: true}]);
      expect((await as(owner, 'get', `/devices/${d}/registration-location`)).body.registration.legalHold).toBe(true);
      expect((await as(owner, 'delete', `/devices/${d}/registration-location`)).status).toBe(423);
      expect((await as(owner, 'delete', `/devices/${d}`)).status).toBe(423);
      const released = await hold(admin, d, {hold: false});
      expect([released.status, released.body.legalHold]).toEqual([200, false]);
      expect((await as(owner, 'delete', `/devices/${d}/registration-location`)).status).toBe(200);
    });

    it('the admin screen\'s calls: a stale MFA answers with the step-up code, and the read endpoints are Super Admin only and never return coordinates', async () => {
      const {owner, d} = await located();
      const admin = await createUser({role: 'SUPER_ADMIN'}); const plain = await createUser({role: 'ADMIN'});
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() - interval '10 minutes' WHERE id=$1`, [admin.sid]);
      const stale = await hold(admin, d, {hold: true, reason: 'court order 77'});
      expect([stale.status, stale.body.code]).toEqual([403, 'MFA_STEP_UP_REQUIRED']);
      expect((await as(owner, 'get', `/devices/${d}/registration-location`)).body.registration.legalHold).toBe(false); // nothing changed
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() WHERE id=$1`, [admin.sid]);
      expect((await hold(admin, d, {hold: true, reason: 'court order 77'})).status).toBe(200);
      for (const user of [plain, owner]) {
        expect((await as(user, 'get', '/operations/registration-location-holds')).status).toBe(403);
        expect((await as(user, 'get', `/operations/devices/${d}/registration-location/hold`)).status).toBe(403);
      }
      const list = await as(admin, 'get', '/operations/registration-location-holds');
      const mine = list.body.holds.find(row => row.deviceId === d);
      expect(mine).toMatchObject({reason: 'court order 77'});
      const one = await as(admin, 'get', `/operations/devices/${d}/registration-location/hold`);
      expect([one.status, one.body.legalHold, one.body.reason]).toEqual([200, true, 'court order 77']);
      expect(JSON.stringify([list.body, one.body])).not.toMatch(/latitude|longitude|38\.9896|-76\.9378/);
      expect((await as(admin, 'get', `/operations/devices/${crypto.randomUUID()}/registration-location/hold`)).status).toBe(404);
      const audited = (await db.query(`SELECT count(*)::int c FROM operations_audit WHERE action = 'Registration location legal hold placed' AND target = $1`, [d])).rows[0].c;
      expect(audited).toBeGreaterThanOrEqual(1);
    });
  });

  describe('legacy catalog asset reconciliation', () => {
    const {reconcileLegacyAssets} = require('../src/idrims/reconcile');
    it('imports an approved legacy row from the named folder through the normal sanitizer, un-approves it, and reports what it could not import', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idrims-legacy-'));
      try {
        const model = (await db.query(`INSERT INTO idrims.models(manufacturer,model,category) VALUES ('legacyco','lg-1','android') RETURNING id`)).rows[0].id;
        const model2 = (await db.query(`INSERT INTO idrims.models(manufacturer,model,category) VALUES ('legacyco','lg-2','android') RETURNING id`)).rows[0].id;
        const model3 = (await db.query(`INSERT INTO idrims.models(manufacturer,model,category) VALUES ('legacyco','lg-3','android') RETURNING id`)).rows[0].id;
        for (const [m, key] of [[model, 'legacy-one.png'], [model2, 'legacy-missing.png'], [model3, 'legacy-bad.png']]) {
          await db.query(`INSERT INTO idrims.images(model_id,color,asset_key,license,source,approved) VALUES ($1,'',$2,'old licence','old source',true)`, [m, key]);
        }
        fs.writeFileSync(path.join(dir, 'legacy-one.png'), png);
        fs.writeFileSync(path.join(dir, 'legacy-bad.png'), Buffer.from('definitely not an image'));
        const dry = await reconcileLegacyAssets(db, {dir, sharp});
        expect(dry).toMatchObject({found: 3, imported: 1, dryRun: true});
        expect(dry.missing.map(m => m.assetKey)).toEqual(['legacy-missing.png']);
        expect(dry.refused).toHaveLength(1);
        expect(await count(`SELECT count(*)::int c FROM idrims.media WHERE created_by='legacy-reconcile'`)).toBe(0); // dry run changes nothing

        const done = await reconcileLegacyAssets(db, {dir, apply: true, sharp});
        expect(done).toMatchObject({imported: 1, dryRun: false});
        const row = (await db.query(`SELECT * FROM idrims.images WHERE model_id=$1`, [model])).rows[0];
        expect(row).toMatchObject({approved: false, approved_by: null, license: 'old licence', license_reference: 'legacy-unverified'});
        expect(row.asset_key).toMatch(/^[0-9a-f-]{36}\.webp$/);
        const media = (await db.query(`SELECT mime, sha256, created_by, octet_length(bytes) n FROM idrims.media WHERE id=$1`, [row.asset_key.replace('.webp', '')])).rows[0];
        expect(media).toMatchObject({mime: 'image/webp', created_by: 'legacy-reconcile', sha256: row.content_hash});
        // the still-unimportable rows are untouched and still reported next time
        const again = await reconcileLegacyAssets(db, {dir, sharp});
        expect(again.found).toBe(2);
      } finally { fs.rmSync(dir, {recursive: true, force: true}); }
    });
  });

  describe('owner photos in the police report export', () => {
    async function setupCase() {
      const owner = await createUser(); const device = await createDevice(owner.id);
      const caseId = crypto.randomUUID();
      await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [caseId, owner.id, device]);
      await db.query(`INSERT INTO recovery_evidence (id,"recoveryCaseId","deviceId",type,title) VALUES ($1,$2,$3,'NOTE','Existing evidence')`, [crypto.randomUUID(), caseId, device]);
      expect((await as(owner, 'post', `/recovery-cases/${caseId}/police-report/attest`).send({accept: true, statementVersion: 'v1'})).status).toBe(200);
      return {owner, device, caseId};
    }
    const pdf = (u, p) => as(u, 'get', p).buffer(true).parse((res, cb) => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    const pages = (buffer) => (buffer.toString('latin1').match(/\/Type \/Page(?!s)/g) || []).length;
    const photo = (u, d) => as(u, 'post', `/devices/${d}/photos`).send({base64: png.toString('base64'), consent: true});

    it('adds a third page with the photos only when the owner asks, freezes their hashes in the JSON report, and never puts bytes in it', async () => {
      const {owner, device, caseId} = await setupCase();
      const created = await photo(owner, device);
      expect(created.status).toBe(201);
      const sha = (await db.query('SELECT sha256 FROM idrims.media WHERE id=$1', [created.body.id])).rows[0].sha256;

      const without = await pdf(owner, `/recovery-cases/${caseId}/police-report`);
      expect([without.status, pages(without.body)]).toEqual([200, 2]);
      const withPhotos = await pdf(owner, `/recovery-cases/${caseId}/police-report?includeOwnerPhotos=true`);
      expect([withPhotos.status, pages(withPhotos.body)]).toEqual([200, 3]);

      const json = await as(owner, 'post', `/recovery/cases/${caseId}/police-report`).send({includeOwnerPhotos: true});
      expect(json.status).toBe(200);
      const report = json.body.report || json.body;
      expect(report.ownerPhotos).toEqual([expect.objectContaining({id: created.body.id, sha256: sha, label: expect.stringMatching(/not original forensic evidence/)})]);
      expect(JSON.stringify(report)).not.toMatch(/"bytes"|_ownerPhotoBytes/);
      expect((await db.query(`SELECT action FROM device_audit_logs WHERE "userId"=$1`, [owner.id])).rows.map(r => r.action)).toContain('DEVICE_PHOTOS_EXPORTED');
      const plain = await as(owner, 'post', `/recovery/cases/${caseId}/police-report`).send({});
      expect((plain.body.report || plain.body).ownerPhotos).toEqual([]);
    });

    it('the JSON report names the representative illustration with its frozen hash and the "not proof of ownership" label', async () => {
      const {owner, device, caseId} = await setupCase();
      const {sanitizeImage} = require('../src/idrims/media');
      const image = await sanitizeImage(sharp, png);
      const model = (await db.query(`INSERT INTO idrims.models(manufacturer,model,category) VALUES ('reportco','rp-1','android') RETURNING id`)).rows[0].id;
      await db.query(`INSERT INTO idrims.aliases(manufacturer,identifier,model_id) VALUES ('reportco','rp-1',$1)`, [model]);
      await db.query(`INSERT INTO idrims.media(id,kind,model_id,color,mime,bytes,sha256,source,license,license_reference,created_by) VALUES ($1,'catalog',$2,'','image/webp',$3,$4,'s','l','r','staff-a')`, [image.id, model, image.bytes, image.sha256]);
      await db.query(`INSERT INTO idrims.images(model_id,color,asset_key,license,source,license_reference,content_hash,approved,approved_by) VALUES ($1,'',$2,'l','s','r',$3,true,'staff-b')`, [model, `${image.id}.webp`, image.sha256]);
      await db.query(`UPDATE devices SET brand='ReportCo', model_number='RP-1', os_family='Android' WHERE id=$1`, [device]);
      const json = await as(owner, 'post', `/recovery/cases/${caseId}/police-report`).send({});
      const report = json.body.report || json.body;
      expect(report.deviceImage).toMatchObject({imageKind: 'model', assetKey: `${image.id}.webp`, contentHash: image.sha256, label: expect.stringMatching(/not proof of ownership/)});
      expect(JSON.stringify(report.deviceImage)).not.toMatch(/bytes/);
    });

    it("another account's photos for the same device id are never included", async () => {
      const {owner, device, caseId} = await setupCase();
      await db.query(`INSERT INTO idrims.media(id,kind,device_id,owner_id,mime,bytes,sha256,created_by) VALUES ($1,'ownership',$2,'someone-else','image/webp',$3,'x','someone-else')`, [crypto.randomUUID(), device, Buffer.from([0])]);
      const withPhotos = await pdf(owner, `/recovery-cases/${caseId}/police-report?includeOwnerPhotos=true`);
      expect([withPhotos.status, pages(withPhotos.body)]).toEqual([200, 2]);
    });
  });
});
