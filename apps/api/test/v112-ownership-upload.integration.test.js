/**
 * v11.2: uploading ownership proof for a device that is already registered (POST /devices/:id/ownership-documents). A serial number / IMEI shown on the document is compared with the
 * identifiers on record (so a match raises the ownership score and a mismatch does not), the response says whether it matched, and the usual rules hold: owner only, valid type,
 * valid purchase date, real PDF/image bytes, no duplicate file. Files go to a temporary folder. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'isc-v112-'));
process.env.OWNERSHIP_DOCUMENT_ROOT = storageRoot; // must be set before the service is loaded

const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const SERIAL = 'R9TT703HH0Y';

describeDb('v11.2 ownership proof for a registered device (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  const uuid = () => crypto.randomUUID();

  async function createUser() {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Own User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),NOW())`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  const device = async (userId, serial = null) => {
    const id = uuid();
    const {encryptIdentifier} = require('../src/lib/device-identifiers');
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,serial_number_encrypted,registration_metadata,"updatedAt") VALUES ($1,$2,'Phone','PHONE','Android','SM-A037U',$3,'{}'::jsonb,NOW())`, [id, userId, serial ? encryptIdentifier(serial) : null]);
    return id;
  };
  const pdf = () => Buffer.from(`%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n${crypto.randomBytes(8).toString('hex')}`);
  const receipt = {merchantName: 'TechMart Electronics', purchaseDate: '2022-04-15', totalAmount: '169.59', invoiceNumber: 'TM-2022-084731', purchaserName: 'Joseph Bounty'};
  const upload = (u, deviceId, {file = pdf(), type = 'PURCHASE_RECEIPT', metadata = receipt, name = 'receipt.pdf', mime = 'application/pdf'} = {}) =>
    request(app).post(`/api/v1/devices/${deviceId}/ownership-documents`).set('Authorization', `Bearer ${u.token}`)
      .field('type', type).field('source', 'FILES').field('metadata', JSON.stringify(metadata)).attach('file', file, {filename: name, contentType: mime});

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v112_ownership_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v112-ownership'});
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
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); fs.rmSync(storageRoot, {recursive: true, force: true}); } }, 60000);

  it('stores the document as PENDING_REVIEW; with nothing on record the identifier cannot match, so the score is 70', async () => {
    const u = await createUser(); const id = await device(u.id);
    const res = await upload(u, id, {metadata: {...receipt, deviceIdentifier: SERIAL}});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({documentType: 'PURCHASE_RECEIPT', verificationStatus: 'PENDING_REVIEW', ownershipScore: 70, identifierMatch: 'NOTHING_ON_RECORD'});
    expect(fs.readdirSync(path.join(storageRoot, u.id, id))).toHaveLength(1);
  });

  it('a serial number on the document that matches the recorded one raises the score to 95 and is reported as a match', async () => {
    const u = await createUser(); const id = await device(u.id, SERIAL);
    const res = await upload(u, id, {metadata: {...receipt, deviceIdentifier: ' r9tt-703hh0y '}});
    expect(res.status).toBe(201);
    expect([res.body.ownershipScore, res.body.identifierMatch]).toEqual([95, 'MATCH']);
  });

  it('a DIFFERENT serial number on the document is reported as no match and does not raise the score', async () => {
    const u = await createUser(); const id = await device(u.id, SERIAL);
    const res = await upload(u, id, {metadata: {...receipt, deviceIdentifier: 'R9TT70HHYOY'}});
    expect(res.status).toBe(201);
    expect([res.body.ownershipScore, res.body.identifierMatch]).toEqual([70, 'NO_MATCH']);
  });

  it('no identifier on the document is reported as not provided', async () => {
    const u = await createUser(); const id = await device(u.id, SERIAL);
    const res = await upload(u, id);
    expect([res.status, res.body.identifierMatch, res.body.ownershipScore]).toEqual([201, 'NOT_PROVIDED', 70]);
  });

  it('lists the uploaded document for the owner', async () => {
    const u = await createUser(); const id = await device(u.id);
    await upload(u, id);
    const list = (await request(app).get(`/api/v1/devices/${id}/ownership-documents`).set('Authorization', `Bearer ${u.token}`)).body.documents;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({documentType: 'PURCHASE_RECEIPT', verificationStatus: 'PENDING_REVIEW'});
  });

  it('refuses the same file twice, another person\'s device, a bad type, a missing merchant or date, a future date, and a file that is not a PDF or image', async () => {
    const u = await createUser(); const other = await createUser(); const id = await device(u.id); const theirs = await device(other.id);
    const file = pdf();
    expect((await upload(u, id, {file})).status).toBe(201);
    const again = await upload(u, id, {file});
    expect([again.status, again.body.error]).toEqual([409, 'This document has already been uploaded.']);
    expect((await upload(u, theirs)).status).toBe(404);
    expect((await upload(u, id, {type: 'SELFIE'})).status).toBe(400);
    expect((await upload(u, id, {metadata: {...receipt, merchantName: ' '}})).status).toBe(400);
    expect((await upload(u, id, {metadata: {...receipt, purchaseDate: '15/04/2022'}})).status).toBe(400);
    expect((await upload(u, id, {metadata: {...receipt, purchaseDate: '2999-01-01'}})).status).toBe(400);
    expect((await upload(u, id, {file: Buffer.from('MZ not a document'), name: 'x.pdf'})).status).toBe(415);
    expect((await upload(u, id, {file: Buffer.from('%PDF-'), mime: 'application/pdf', metadata: 'not json'})).status).toBeGreaterThanOrEqual(400);
  });

  it('the same file uploaded by a second account is flagged as a duplicate of another account\'s document', async () => {
    const a = await createUser(); const b = await createUser(); const da = await device(a.id); const db2 = await device(b.id);
    const file = pdf();
    expect((await upload(a, da, {file})).status).toBe(201);
    expect((await upload(b, db2, {file})).status).toBe(201);
    const flags = (await db.query(`SELECT fraud_flags FROM ownership_documents WHERE "deviceId"=$1`, [db2])).rows[0].fraud_flags;
    expect(flags).toContain('DUPLICATE_HASH_OTHER_ACCOUNT');
  });
});
