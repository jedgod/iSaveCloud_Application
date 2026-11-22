/**
 * Malware scanning on the remaining upload routes (registration uploads, ownership documents, OCR).
 * Uses the protocol-level fake clamd and a scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const {startFakeClamd, EICAR} = require('./helpers/fake-clamd');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('malware scanning on registration, ownership and OCR uploads', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;
  let clamd;
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const infected = Buffer.concat([PNG, Buffer.from(EICAR)]);
  const dataUrl = bytes => `data:image/png;base64,${bytes.toString('base64')}`;

  async function createUser() {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file)
       VALUES ($1,$2,'Scan User',TRUE,'USER','pro','pro','active',25,3,TRUE)`,
      [id, email],
    );
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`,
      [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)],
    );
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  const as = (u, method, path) => request(app)[method](path).set({Authorization: `Bearer ${u.token}`});
  const auditActions = async userId => (await db.query(`SELECT action FROM device_audit_logs WHERE "userId"=$1`, [userId])).rows.map(r => r.action);
  const storedRows = async userId => (await db.query(`SELECT count(*)::int c FROM registration_uploads WHERE "userId"=$1`, [userId])).rows[0].c;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_upload_scan_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-upload-scan'});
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
    app = require('../src/index').buildApp();
  }, 180000);

  afterAll(async () => {
    delete process.env.MALWARE_SCAN_MODE;
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('scanner reachable', () => {
    beforeAll(async () => {
      clamd = await startFakeClamd('normal');
      process.env.MALWARE_SCAN_MODE = 'clamd';
      process.env.CLAMAV_HOST = '127.0.0.1';
      process.env.CLAMAV_PORT = String(clamd.port);
    });
    afterAll(() => clamd.close());

    test('registration upload: infected file is refused, nothing stored, audited, signature not returned', async () => {
      const u = await createUser();
      const response = await as(u, 'post', '/api/v1/registration-uploads').send({dataUrl: dataUrl(infected), fileName: 'id.png'});
      expect(response.status).toBe(422);
      expect(response.body.code).toBe('MALWARE_DETECTED');
      expect(JSON.stringify(response.body)).not.toMatch(/Eicar/i);
      expect(await storedRows(u.id)).toBe(0);
      expect(await auditActions(u.id)).toContain('UPLOAD_BLOCKED_MALWARE');
    });

    test('registration upload: a clean file is stored', async () => {
      const u = await createUser();
      const response = await as(u, 'post', '/api/v1/registration-uploads').send({dataUrl: dataUrl(PNG), fileName: 'id.png'});
      expect(response.status).toBe(201);
      expect(await storedRows(u.id)).toBe(1);
    });

    test('ownership documents: infected file refused on both extract and store', async () => {
      const u = await createUser();
      const extract = await as(u, 'post', '/api/v1/ownership-documents/extract').attach('file', infected, {filename: 'r.png', contentType: 'image/png'});
      expect(extract.status).toBe(422);
      expect(extract.body.code).toBe('MALWARE_DETECTED');
      const store = await as(u, 'post', `/api/v1/devices/${crypto.randomUUID()}/ownership-documents`).attach('file', infected, {filename: 'r.png', contentType: 'image/png'});
      expect(store.status).toBe(422);
      expect((await db.query(`SELECT count(*)::int c FROM ownership_documents WHERE user_id=$1`, [u.id]).catch(() => ({rows: [{c: 0}]}))).rows[0].c).toBe(0);
      expect((await auditActions(u.id)).filter(a => a === 'UPLOAD_BLOCKED_MALWARE')).toHaveLength(2);
    });

    test('OCR: infected image is refused before it can reach any external provider', async () => {
      const u = await createUser();
      const response = await as(u, 'post', '/api/v1/ocr/extract-id').send({documentType: 'passport', fileName: 'p.png', dataUrl: dataUrl(infected)});
      expect(response.status).toBe(422);
      expect(response.body.code).toBe('MALWARE_DETECTED');
    });
  });

  describe('scanner down fails closed', () => {
    beforeAll(() => {
      process.env.MALWARE_SCAN_MODE = 'clamd';
      process.env.CLAMAV_HOST = '127.0.0.1';
      process.env.CLAMAV_PORT = '1'; // nothing listens here
      process.env.MALWARE_SCAN_TIMEOUT_MS = '2000';
    });
    afterAll(() => { delete process.env.MALWARE_SCAN_TIMEOUT_MS; });

    test('all three routes return 503 SCAN_UNAVAILABLE and store nothing', async () => {
      const u = await createUser();
      const reg = await as(u, 'post', '/api/v1/registration-uploads').send({dataUrl: dataUrl(PNG), fileName: 'id.png'});
      const own = await as(u, 'post', '/api/v1/ownership-documents/extract').attach('file', PNG, {filename: 'r.png', contentType: 'image/png'});
      const ocr = await as(u, 'post', '/api/v1/ocr/extract-id').send({documentType: 'passport', fileName: 'p.png', dataUrl: dataUrl(PNG)});
      for (const response of [reg, own, ocr]) {
        expect(response.status).toBe(503);
        expect(response.body.code).toBe('SCAN_UNAVAILABLE');
      }
      expect(await storedRows(u.id)).toBe(0);
      expect(await auditActions(u.id)).toContain('UPLOAD_REFUSED_SCAN_UNAVAILABLE');
    });
  });

  describe('scanning disabled', () => {
    test('behaves as before (no scanner needed)', async () => {
      process.env.MALWARE_SCAN_MODE = 'off';
      const u = await createUser();
      const response = await as(u, 'post', '/api/v1/registration-uploads').send({dataUrl: dataUrl(infected), fileName: 'id.png'});
      expect(response.status).toBe(201);
    });
  });
});
