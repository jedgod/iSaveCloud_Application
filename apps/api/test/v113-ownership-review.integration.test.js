/**
 * v11.3: the staff/admin review of ownership documents. The queue (accounts masked, with the server's own checks: does the serial on the document match the device, is the
 * name the account's), the reviewer's file view (recorded), who may review (administrators, and staff with the "security" permission; never your own document), and what
 * approval does: the device becomes 'verified' (which is what backups, transfer and wipe ask for), and a later rejection takes that back. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'isc-v113-'));
process.env.OWNERSHIP_DOCUMENT_ROOT = storageRoot;

const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const SERIAL = 'R9TT703HH0Y';

describeDb('v11.3 ownership document review (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  const uuid = () => crypto.randomUUID();

  async function createUser({role = 'USER', name = 'Joseph Bounty', permissions = null} = {}) {
    const id = uuid(); const email = `${role.toLowerCase()}-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file,operations_permissions) VALUES ($1,$2,$3,TRUE,$4,'pro','pro','active',25,3,TRUE,$5::jsonb)`, [id, email, name, role, permissions ? JSON.stringify(permissions) : null]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),NOW())`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    return {id, name, token: signAccessToken({sub: id, email, sid})};
  }
  const device = async (userId) => {
    const id = uuid();
    const {encryptIdentifier} = require('../src/lib/device-identifiers');
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,serial_number_encrypted,trust_status,registration_metadata,"updatedAt") VALUES ($1,$2,'Galaxy A03s','PHONE','Android','SM-A037U',$3,'pending_verification','{}'::jsonb,NOW())`, [id, userId, encryptIdentifier(SERIAL)]);
    return id;
  };
  const bytes = () => Buffer.from(`%PDF-1.4\nreceipt\n%%EOF\n${crypto.randomBytes(8).toString('hex')}`);
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  async function upload(owner, deviceId, details = {}) {
    const res = await as(owner, 'post', `/devices/${deviceId}/ownership-documents`).field('type', 'PURCHASE_RECEIPT').field('source', 'FILES')
      .field('metadata', JSON.stringify({merchantName: 'TechMart Electronics', purchaseDate: '2022-04-15', totalAmount: '169.59', invoiceNumber: 'TM-2022-084731', purchaserName: 'Joseph Bounty', deviceIdentifier: SERIAL, ...details}))
      .attach('file', bytes(), {filename: 'receipt.pdf', contentType: 'application/pdf'});
    expect(res.status).toBe(201);
    return res.body.id;
  }
  const trust = async (id) => (await db.query(`SELECT trust_status, registration_metadata->>'registrationStatus' rs FROM devices WHERE id=$1`, [id])).rows[0];
  const decide = (u, docId, body) => as(u, 'patch', `/ownership-documents/${docId}/review`).send(body);

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v113_review_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v113-review'});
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
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_permissions JSONB`);
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await addUpdatedAtDefaults(db);
    await require('../src/lib/device-conflicts').ensureDeviceConflictSchema();
    app = require('../src/index').buildApp();
  }, 300000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); fs.rmSync(storageRoot, {recursive: true, force: true}); } }, 60000);

  describe('the queue', () => {
    it('lists pending documents for an administrator with masked accounts and the server\'s checks, never the identifiers', async () => {
      const owner = await createUser(); const admin = await createUser({role: 'ADMIN', name: 'Jerry Wonder'});
      const dev = await device(owner.id); const docId = await upload(owner, dev);
      const res = await as(admin, 'get', '/staff/ownership-reviews');
      expect(res.status).toBe(200);
      const item = res.body.documents.find((d) => d.id === docId);
      expect(item).toMatchObject({status: 'PENDING_REVIEW', documentType: 'PURCHASE_RECEIPT', ownershipScore: 95, canReview: true});
      expect(item.checks).toEqual({identifierMatch: 'MATCH', nameMatch: 'MATCH'});
      expect(item.details).toMatchObject({merchantName: 'TechMart Electronics', purchaseDate: '2022-04-15', totalAmount: '169.59', invoiceNumber: 'TM-2022-084731'});
      expect(item.owner.email).toMatch(/^u\*\*\*@example\.com$/);
      expect(item.device).toMatchObject({id: dev, name: 'Galaxy A03s', trustStatus: 'pending_verification'});
      expect(JSON.stringify(res.body)).not.toContain(SERIAL);
    });

    it('reports a different serial on the document, and a different name, as the reviewer needs to see them', async () => {
      const owner = await createUser(); const admin = await createUser({role: 'ADMIN'});
      const dev = await device(owner.id); const docId = await upload(owner, dev, {deviceIdentifier: 'R9TT70HHYOY', purchaserName: 'Someone Else'});
      const item = (await as(admin, 'get', '/staff/ownership-reviews')).body.documents.find((d) => d.id === docId);
      expect(item.checks).toEqual({identifierMatch: 'NO_MATCH', nameMatch: 'DIFFERENT'});
    });

    it('is closed to customers and to staff without the security permission; open to staff who have it', async () => {
      const customer = await createUser(); const plainStaff = await createUser({role: 'STAFF'}); const secStaff = await createUser({role: 'STAFF', permissions: ['security']});
      expect((await as(customer, 'get', '/staff/ownership-reviews')).status).toBe(403);
      expect((await as(plainStaff, 'get', '/staff/ownership-reviews')).status).toBe(403);
      expect((await as(secStaff, 'get', '/staff/ownership-reviews')).status).toBe(200);
      expect((await request(app).get('/api/v1/staff/ownership-reviews')).status).toBe(401);
      expect((await as(customer, 'get', '/staff/ownership-reviews?status=NOPE')).status).toBe(403);
      expect((await as(secStaff, 'get', '/staff/ownership-reviews?status=NOPE')).status).toBe(400);
    });

    it('shows a reviewer the uploaded file, and every view is recorded', async () => {
      const owner = await createUser(); const admin = await createUser({role: 'ADMIN'}); const customer = await createUser();
      const dev = await device(owner.id); const docId = await upload(owner, dev);
      const file = await as(admin, 'get', `/staff/ownership-reviews/${docId}/file`).buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toMatch(/application\/pdf/);
      expect(file.headers['cache-control']).toMatch(/no-store/);
      expect(file.body.subarray(0, 5).toString()).toBe('%PDF-');
      expect((await db.query(`SELECT metadata_json FROM ownership_verification_events WHERE "documentId"=$1 AND event_type='STAFF_DOCUMENT_VIEWED'`, [docId])).rows).toHaveLength(1);
      expect((await as(customer, 'get', `/staff/ownership-reviews/${docId}/file`)).status).toBe(403);
      expect((await as(admin, 'get', `/staff/ownership-reviews/${uuid()}/file`)).status).toBe(404);
    });
  });

  describe('the decision', () => {
    it('approval verifies the device: the document is VERIFIED, the registration is VERIFIED, trust becomes verified, and backups can then be created from it', async () => {
      const owner = await createUser(); const admin = await createUser({role: 'ADMIN'});
      const dev = await device(owner.id); const docId = await upload(owner, dev);
      const before = await as(owner, 'get', '/backups/eligible-source-devices');
      expect(before.body.devices.find((d) => d.id === dev)).toMatchObject({eligible: false});
      const res = await decide(admin, docId, {decision: 'APPROVE'});
      expect([res.status, res.body.verificationStatus]).toEqual([200, 'VERIFIED']);
      expect(await trust(dev)).toEqual({trust_status: 'verified', rs: 'VERIFIED'});
      const after = await as(owner, 'get', '/backups/eligible-source-devices');
      expect(after.body.devices.find((d) => d.id === dev)).toMatchObject({eligible: true});
      expect((await db.query(`SELECT count(*)::int n FROM device_audit_logs WHERE "deviceId"=$1 AND action='DEVICE_TRUST_VERIFIED'`, [dev])).rows[0].n).toBe(1);
      expect((await as(admin, 'get', '/staff/ownership-reviews?status=VERIFIED')).body.documents.map((d) => d.id)).toContain(docId);
    });

    it('a low-scoring document does not verify the device even when approved (the score threshold still applies)', async () => {
      const owner = await createUser(); const admin = await createUser({role: 'ADMIN'});
      const dev = await device(owner.id); const docId = await upload(owner, dev, {totalAmount: '', invoiceNumber: '', purchaserName: '', deviceIdentifier: ''});
      expect((await decide(admin, docId, {decision: 'APPROVE'})).status).toBe(200);
      expect(await trust(dev)).toEqual({trust_status: 'pending_verification', rs: 'UNDER_REVIEW'});
    });

    it('a later rejection takes the verification back; rejecting or asking for more needs a reason', async () => {
      const owner = await createUser(); const admin = await createUser({role: 'ADMIN'});
      const dev = await device(owner.id); const docId = await upload(owner, dev);
      await decide(admin, docId, {decision: 'APPROVE'});
      expect((await trust(dev)).trust_status).toBe('verified');
      expect((await decide(admin, docId, {decision: 'REJECT'})).status).toBe(400);
      expect((await decide(admin, docId, {decision: 'REJECT', reason: 'The receipt looks altered.'})).status).toBe(200);
      expect((await trust(dev)).trust_status).toBe('pending_verification');
      expect((await db.query(`SELECT count(*)::int n FROM device_audit_logs WHERE "deviceId"=$1 AND action='DEVICE_TRUST_WITHDRAWN'`, [dev])).rows[0].n).toBe(1);
    });

    it('suspending keeps the device untrusted even if approved evidence exists', async () => {
      const owner = await createUser(); const admin = await createUser({role: 'ADMIN'});
      const dev = await device(owner.id); const docId = await upload(owner, dev);
      expect((await decide(admin, docId, {decision: 'SUSPEND', reason: 'Fraud check'})).status).toBe(200);
      expect((await trust(dev)).trust_status).toBe('suspended');
    });

    it('nobody can review their own document, staff without the permission cannot decide, and a customer cannot approve their own', async () => {
      const admin = await createUser({role: 'ADMIN'}); const plainStaff = await createUser({role: 'STAFF'}); const customer = await createUser();
      const own = await device(admin.id); const ownDoc = await upload(admin, own);
      const mine = await decide(admin, ownDoc, {decision: 'APPROVE'});
      expect([mine.status, mine.body.error]).toEqual([403, 'You cannot review your own ownership document.']);
      expect((await trust(own)).trust_status).toBe('pending_verification');
      const dev = await device(customer.id); const docId = await upload(customer, dev);
      expect((await decide(plainStaff, docId, {decision: 'APPROVE'})).status).toBe(403);
      expect((await decide(customer, docId, {decision: 'APPROVE'})).status).toBe(403);
      expect((await trust(dev)).trust_status).toBe('pending_verification');
      const queue = (await as(admin, 'get', '/staff/ownership-reviews')).body.documents;
      expect(queue.find((d) => d.id === ownDoc).canReview).toBe(false);
    });
  });
});
