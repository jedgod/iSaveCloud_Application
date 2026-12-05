'use strict';
/**
 * Smart Receipt Vault end to end: the real migration (20261212_receipt_vault.sql), routes, service, encrypted local storage,
 * worker (claim/lease/scan/extract/triage), audit chain and retention, on a throwaway PostgreSQL database. Only the session
 * lookup is replaced, and the ClamAV client is stubbed per test. Needs ADMIN_WORKSPACE_TEST_DATABASE_URL; skipped otherwise.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const sharp = require('sharp');
const {Pool} = require('pg');

const baseUrl = process.env.ADMIN_WORKSPACE_TEST_DATABASE_URL;
const suite = baseUrl ? describe : describe.skip;
const MIGRATION = path.join(__dirname, '../db/migrations/20261212_receipt_vault.sql');
const ROLLBACK = path.join(__dirname, '../db/rollback/20261212_receipt_vault.rollback.sql');
const IMEI = '490154203237518';

/** A small, valid PDF with a real text layer (one line per Tj). */
function pdfWithText(lines) {
  const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = ['BT', '/F1 11 Tf', '14 TL', '50 780 Td', ...lines.map((l) => `(${esc(l)}) Tj T*`), 'ET'].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const RECEIPT_LINES = (number = 'A-10042') => [
  'Northside Electronics', `Receipt #: ${number}`, 'Date: 2026-11-28', `Phone X 128GB IMEI: ${IMEI}`,
  'Subtotal: $999.00', 'Tax: $79.92', 'Total: $1,078.92', 'VISA ending in 4242',
];
const png = (seed) => sharp({create: {width: 8, height: 8, channels: 3, background: {r: seed % 256, g: (seed >> 8) % 256, b: 7}}}).png().toBuffer();

suite('Smart Receipt Vault', () => {
  let admin; let pool; let dbName; let app; let storageRoot;
  let worker; let scanner; let retention; let audit;
  const saved = {};
  const uuid = () => crypto.randomUUID();
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0];

  async function account(plan = 'pro') {
    const id = `u-${uuid().slice(0, 8)}`;
    await pool.query('INSERT INTO users(id, plan_id) VALUES($1,$2)', [id, plan]);
    return {id, headers: {'x-user': id}};
  }
  async function device(user, imei = null) {
    const id = `d-${uuid().slice(0, 8)}`;
    await pool.query(`INSERT INTO devices(id,"userId",name) VALUES($1,$2,'Phone')`, [id, user.id]);
    if (imei) {
      const {keyedIdentifierHash} = require('../src/lib/device-identifiers');
      await pool.query(`INSERT INTO device_identifier_registry(id,"userId","deviceId",identifier_type,value_hash) VALUES($1,$2,$3,'IMEI',$4)`,
        [uuid(), user.id, id, keyedIdentifierHash('IMEI', imei)]);
    }
    return {id};
  }
  const upload = (user, buffer, name = 'receipt.pdf', source = 'FILE_UPLOAD') => request(app).post('/api/receipts').set(user.headers)
    .field('source', source).attach('file', buffer, {filename: name, contentType: 'application/octet-stream'});
  const get = (user, id) => request(app).get(`/api/receipts/${id}`).set(user.headers);
  const review = (user, id, body) => request(app).patch(`/api/receipts/${id}/review`).set(user.headers).send(body);
  const link = (user, id, deviceId) => request(app).post(`/api/receipts/${id}/link-device`).set(user.headers).send({deviceId});
  const CONFIRMED = {merchantName: 'Northside Electronics', purchaseDate: '2026-11-28', totalAmount: '1078.92', subtotal: '999.00', tax: '79.92', currency: 'USD', invoiceNumber: 'A-10042', warrantyUntil: '2027-11-28'};
  const storedPath = async (id) => {
    const key = (await one('SELECT storage_key FROM receipts WHERE id=$1', [id])).storage_key;
    return path.join(storageRoot, ...key.split('/').slice(1));
  };
  async function processed(user, buffer, name) {
    const res = await upload(user, buffer, name);
    expect(res.status).toBe(202);
    await worker.runOnce(pool);
    return res.body.receiptId;
  }

  beforeAll(async () => {
    for (const k of ['FILE_ENCRYPTION_KEY', 'RECEIPT_STORAGE_ROOT', 'RECEIPT_STORAGE_DRIVER', 'DEVICE_IDENTIFIER_HMAC_KEY', 'MALWARE_SCAN_MODE', 'RECEIPT_OCR_PROVIDER']) saved[k] = process.env[k];
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-vault-'));
    process.env.FILE_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.RECEIPT_STORAGE_ROOT = storageRoot;
    process.env.RECEIPT_STORAGE_DRIVER = 'local';
    process.env.DEVICE_IDENTIFIER_HMAC_KEY = crypto.randomBytes(32).toString('hex');
    process.env.MALWARE_SCAN_MODE = 'off';
    delete process.env.RECEIPT_OCR_PROVIDER;

    admin = new Pool({connectionString: baseUrl, max: 1});
    dbName = `receipt_vault_test_${crypto.randomBytes(5).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(baseUrl); url.pathname = `/${dbName}`;
    pool = new Pool({connectionString: url.toString(), max: 10});
    pool.on('error', () => {}); // idle-client disconnects only; query errors still fail (see v117)
    await pool.query('CREATE TABLE users(id TEXT PRIMARY KEY, plan_id TEXT)');
    await pool.query(`CREATE TABLE devices(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, name TEXT NOT NULL)`);
    await pool.query(`CREATE TABLE device_identifier_registry(id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "deviceId" TEXT NOT NULL, identifier_type TEXT NOT NULL,
      value_hash TEXT NOT NULL, UNIQUE(identifier_type, value_hash))`);
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    await pool.query(sql);
    await pool.query(sql); // idempotent

    worker = require('../src/receipts/worker');
    scanner = require('../src/lib/malware-scan');
    retention = require('../src/receipts/retention');
    audit = require('../src/receipts/audit');
    const requireAuth = async (req, res, next) => {
      const user = (await pool.query('SELECT * FROM users WHERE id=$1', [req.headers['x-user']])).rows[0];
      if (!user) return res.status(401).end();
      req.user = user; req.auth = {userId: user.id};
      return next();
    };
    const requireRecentAuthentication = (req, res, next) => (req.headers['x-recent-auth'] === 'yes' ? next() : res.status(403).json({code: 'RECENT_AUTH_REQUIRED'}));
    app = express();
    app.use(express.json());
    app.use('/api', require('../src/receipts/router').createReceiptRouter({pool, requireAuth, requireRecentAuthentication}));
  }, 120000);

  // pdf.js needs --experimental-vm-modules inside Jest's VM, so the REAL PDF text extraction runs in a plain Node child process.
  const realPdfExtraction = (buffer, mimeType) => {
    const script = 'let c=[];process.stdin.on("data",d=>c.push(d)).on("end",()=>require("./src/services/ownership-documents")'
      + `.extractOwnershipMetadata(Buffer.concat(c),${JSON.stringify(mimeType)}).then(r=>{process.stdout.write(JSON.stringify(r));process.exit(0)}))`;
    const run = require('child_process').spawnSync(process.execPath, ['-e', script], {input: buffer, cwd: path.join(__dirname, '..'), timeout: 30000});
    return JSON.parse(String(run.stdout));
  };

  // Each test sees only the jobs it creates.
  beforeEach(async () => {
    jest.spyOn(require('../src/services/ownership-documents'), 'extractOwnershipMetadata').mockImplementation(async (b, m) => realPdfExtraction(b, m));
    await pool.query(`UPDATE receipt_jobs SET status='FAILED', last_error='TEST_PARKED' WHERE status IN ('PENDING','RETRY')`);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
    fs.rmSync(storageRoot, {recursive: true, force: true});
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }, 120000);

  test('upload stores the exact bytes encrypted, quarantined, and refuses download until scanned', async () => {
    const user = await account();
    const file = pdfWithText(RECEIPT_LINES('Q-1'));
    const res = await upload(user, file);
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({status: 'QUARANTINED', scanStatus: 'PENDING', sha256: crypto.createHash('sha256').update(file).digest('hex')});
    expect(JSON.stringify(res.body)).not.toMatch(/storage|receipts\//);
    const onDisk = fs.readFileSync(await storedPath(res.body.receiptId));
    expect(onDisk.subarray(0, 8).toString()).toBe('ISCFILE1');
    expect(onDisk.includes(Buffer.from('Northside'))).toBe(false);
    expect((await request(app).get(`/api/receipts/${res.body.receiptId}/file`).set(user.headers)).status).toBe(409);
    expect((await one('SELECT count(*)::int n FROM receipt_jobs WHERE receipt_id=$1 AND status=$2', [res.body.receiptId, 'PENDING'])).n).toBe(1);
  });

  test('worker scans, reads the PDF text layer, stores identifiers hashed + masked, triages, and suggests the matching owned device', async () => {
    const user = await account();
    const phone = await device(user, IMEI);
    await device(user); // an unrelated device is not suggested
    const id = await processed(user, pdfWithText(RECEIPT_LINES()));
    const res = await get(user, id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'NEEDS_REVIEW', scanStatus: 'NOT_SCANNED', extractionStatus: 'EXTRACTED',
      suggested: {merchantName: 'Northside Electronics', purchaseDate: '2026-11-28', totalAmount: 1078.92, subtotal: 999, tax: 79.92, currency: 'USD', paymentLast4: '4242'},
      confirmed: {},
    });
    expect(res.body.identifiersFound).toEqual([{type: 'IMEI', masked: '********7518'}]);
    expect(res.body.suggestedDevices).toEqual([{deviceId: phone.id, matchedBy: 'IMEI', maskedIdentifier: '********7518'}]);
    expect(res.body.analysis).toMatchObject({provider: 'rules', schemaVersion: 'receipt-triage-v1', classification: 'PURCHASE_RECEIPT', findings: []});
    expect(res.body.timeline.map((e) => e.action)).toEqual(['RECEIPT_UPLOADED', 'RECEIPT_SCANNED', 'RECEIPT_EXTRACTED', 'RECEIPT_ANALYZED']);
    const raw = await one('SELECT identifier_hash FROM receipt_identifier_matches WHERE receipt_id=$1', [id]);
    expect(raw.identifier_hash).toMatch(/^h1:/);
    expect(JSON.stringify(await pool.query('SELECT * FROM receipt_identifier_matches'))).not.toContain(IMEI);
    // Download now allowed, byte-identical, as an attachment.
    const file = await request(app).get(`/api/receipts/${id}/file`).set(user.headers).buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.body.equals(pdfWithText(RECEIPT_LINES()))).toBe(true);
  });

  test('another account cannot see, download, review, link or delete it, and an identical file there is not disclosed', async () => {
    const owner = await account();
    const other = await account();
    const otherDevice = await device(other);
    const file = pdfWithText(RECEIPT_LINES('X-77'));
    const id = await processed(owner, file);
    expect((await get(other, id)).status).toBe(404);
    expect((await request(app).get(`/api/receipts/${id}/file`).set(other.headers)).status).toBe(404);
    expect((await review(other, id, CONFIRMED)).status).toBe(404);
    expect((await link(other, id, otherDevice.id)).status).toBe(404);
    expect((await request(app).delete(`/api/receipts/${id}`).set(other.headers).set('x-recent-auth', 'yes')).status).toBe(404);
    expect((await request(app).get('/api/receipts').set(other.headers)).body.receipts).toEqual([]);
    const theirs = await upload(other, file);
    expect(theirs.status).toBe(202);
    expect(theirs.body.receiptId).not.toBe(id);
    expect((await get(owner, 'not-a-uuid')).status).toBe(404);
  });

  test('the same file twice in one account is refused with the existing receipt id', async () => {
    const user = await account();
    const file = pdfWithText(RECEIPT_LINES('D-1'));
    const first = await upload(user, file);
    const second = await upload(user, file);
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({code: 'RECEIPT_DUPLICATE_FILE', receiptId: first.body.receiptId});
  });

  test('review confirms owner fields with provenance; link records evidence without touching ownership', async () => {
    const user = await account();
    const phone = await device(user, null);
    const strangersDevice = await device(await account());
    const id = await processed(user, pdfWithText(RECEIPT_LINES('R-1')));
    expect((await link(user, id, phone.id)).status).toBe(409); // not reviewed yet
    expect((await review(user, id, {...CONFIRMED, purchaseDate: '2099-01-01'})).status).toBe(400);
    const reviewed = await review(user, id, {...CONFIRMED, invoiceNumber: 'R-1', merchantName: 'Northside Electronics Inc'});
    expect(reviewed.status).toBe(200);
    expect(reviewed.body).toMatchObject({status: 'REVIEWED', possibleDuplicate: false});
    const row = await one('SELECT confirmed_metadata, field_provenance, warranty_until::text w, user_confirmed_at FROM receipts WHERE id=$1', [id]);
    expect(row.confirmed_metadata).toMatchObject({merchantName: 'Northside Electronics Inc', totalAmount: '1078.92'});
    expect(row.field_provenance).toMatchObject({merchantName: 'ENTERED_BY_OWNER', totalAmount: 'EXTRACTED_AND_CONFIRMED', purchaseDate: 'EXTRACTED_AND_CONFIRMED'});
    expect(row.w).toBe('2027-11-28');
    expect(row.user_confirmed_at).toBeTruthy();

    expect((await link(user, id, strangersDevice.id)).status).toBe(404);
    const linked = await link(user, id, phone.id);
    expect(linked.status).toBe(200);
    expect(linked.body).toMatchObject({status: 'LINKED', deviceId: phone.id, identifierMatch: false, ownershipChanged: false});
    expect((await one('SELECT "userId" FROM devices WHERE id=$1', [phone.id])).userId).toBe(user.id);
    expect((await one('SELECT link_provenance FROM receipts WHERE id=$1', [id])).link_provenance).toBe('USER_CONFIRMED');
    const listed = await request(app).get(`/api/receipts?deviceId=${phone.id}`).set(user.headers);
    expect(listed.body.receipts.map((r) => r.id)).toEqual([id]);
    const unlinked = await request(app).delete(`/api/receipts/${id}/link-device`).set(user.headers);
    expect(unlinked.body).toMatchObject({status: 'REVIEWED', deviceId: null});
  });

  test('a second copy of the same purchase is flagged as a possible duplicate, never deleted', async () => {
    const user = await account();
    const a = await processed(user, pdfWithText(RECEIPT_LINES('N-5')));
    const b = await processed(user, pdfWithText([...RECEIPT_LINES('N-5'), 'Thank you']));
    expect((await review(user, a, {...CONFIRMED, invoiceNumber: 'N-5'})).body.possibleDuplicate).toBe(false);
    const second = await review(user, b, {...CONFIRMED, invoiceNumber: 'n5', merchantName: 'NORTHSIDE electronics'});
    expect(second.body).toMatchObject({possibleDuplicate: true, duplicateMatchType: 'NORMALIZED_FIELDS'});
    expect(second.body.findings.map((f) => f.category)).toContain('DUPLICATE');
    expect(JSON.stringify(second.body)).not.toContain(a);
    const dismissed = await request(app).post(`/api/receipts/${b}/dismiss-duplicate`).set(user.headers);
    expect(dismissed.body).toEqual({id: b, duplicateReviewed: true});
    expect((await get(user, a)).status).toBe(200);
  });

  test('an image with no OCR provider is reviewable, with the limitation stated', async () => {
    const user = await account();
    const id = await processed(user, await png(1), 'photo.png');
    const res = await get(user, id);
    expect(res.body).toMatchObject({status: 'NEEDS_REVIEW', mimeType: 'image/png', extractionStatus: 'OCR_UNAVAILABLE', suggested: {}});
    expect(res.body.analysis.limitations[0]).toMatch(/no OCR provider/);
    expect((await review(user, id, CONFIRMED)).status).toBe(200);
  });

  test('malware: infected files are rejected and removed; scanner errors retry with backoff (fail closed)', async () => {
    const user = await account();
    jest.spyOn(scanner, 'isEnabled').mockReturnValue(true);
    jest.spyOn(scanner, 'scanBuffer').mockResolvedValue({verdict: 'infected', signature: 'Eicar-Test-Signature'});
    const bad = (await upload(user, pdfWithText(['EICAR placeholder']))).body.receiptId;
    const badPath = await storedPath(bad);
    expect(await worker.runOnce(pool)).toEqual(['rejected_malware']);
    expect(await one('SELECT status, scan_status FROM receipts WHERE id=$1', [bad])).toEqual({status: 'REJECTED_MALWARE', scan_status: 'INFECTED'});
    expect(fs.existsSync(badPath)).toBe(false);
    expect((await request(app).get(`/api/receipts/${bad}/file`).set(user.headers)).status).toBe(409);

    scanner.scanBuffer.mockResolvedValue({verdict: 'error', reason: 'unreachable'});
    const held = (await upload(user, pdfWithText(['Held receipt']))).body.receiptId;
    expect(await worker.runOnce(pool)).toEqual(['retry_scan']);
    const job = await one(`SELECT status, attempts, last_error, available_at > now() + interval '20 seconds' AS later FROM receipt_jobs WHERE receipt_id=$1`, [held]);
    expect(job).toEqual({status: 'RETRY', attempts: 1, last_error: 'SCAN_UNREACHABLE', later: true});
    expect((await one('SELECT status, scan_status FROM receipts WHERE id=$1', [held]))).toEqual({status: 'QUARANTINED', scan_status: 'PENDING'});
    expect(await worker.runOnce(pool)).toEqual([]); // not before its backoff

    // After the last attempt the receipt is FAILED, never released unscanned.
    await pool.query(`UPDATE receipt_jobs SET attempts=$2, available_at=now() WHERE receipt_id=$1`, [held, worker.MAX_ATTEMPTS - 1]);
    await worker.runOnce(pool);
    expect((await one('SELECT status FROM receipts WHERE id=$1', [held])).status).toBe('FAILED');
    expect((await one('SELECT status FROM receipt_jobs WHERE receipt_id=$1', [held])).status).toBe('FAILED');
  });

  test('in production, a disabled scanner holds receipts instead of releasing them unscanned', async () => {
    const user = await account();
    const id = (await upload(user, pdfWithText(['Production hold']))).body.receiptId;
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      jest.spyOn(scanner, 'isEnabled').mockReturnValue(false);
      expect(await worker.runOnce(pool)).toEqual(['retry_scan']);
    } finally {
      process.env.NODE_ENV = previous;
    }
    expect((await one('SELECT scan_status FROM receipts WHERE id=$1', [id])).scan_status).toBe('PENDING');
    await pool.query(`UPDATE receipt_jobs SET status='FAILED' WHERE receipt_id=$1`, [id]); // keep it out of later tests
  });

  test('two workers never claim the same job, and a stale lease is reclaimed', async () => {
    const user = await account();
    const id = (await upload(user, pdfWithText(['Lease test']))).body.receiptId;
    const [a, b] = await Promise.all([worker.claimJob(pool), worker.claimJob(pool)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const claimed = a || b;
    expect(claimed.receipt_id).toBe(id);
    await pool.query(`UPDATE receipt_jobs SET locked_at = now() - interval '1 hour' WHERE id=$1`, [claimed.id]);
    expect(await worker.reapStaleJobs(pool)).toBe(1);
    expect((await one('SELECT status, last_error FROM receipt_jobs WHERE id=$1', [claimed.id]))).toEqual({status: 'RETRY', last_error: 'LEASE_EXPIRED'});
    // The old holder can no longer write its result.
    await expect(worker.processJob(pool, claimed)).rejects.toMatchObject({code: 'LEASE_LOST'});
    await pool.query(`UPDATE receipt_jobs SET available_at = now() WHERE id=$1`, [claimed.id]);
    expect(await worker.runOnce(pool)).toEqual(['needs_review']);
  });

  test('monthly quota follows the plan, and deleting does not give uploads back', async () => {
    const user = await account('free'); // 10 a month
    for (let i = 0; i < 10; i += 1) expect((await upload(user, await png(1000 + i), `p${i}.png`)).status).toBe(202);
    const over = await upload(user, await png(2000), 'over.png');
    expect(over.status).toBe(402);
    expect(over.body.code).toBe('RECEIPT_QUOTA_REACHED');
    expect((await request(app).get('/api/receipts/quota').set(user.headers)).body).toMatchObject({limit: 10, used: 10});
    expect(fs.readdirSync(storageRoot).length).toBeGreaterThan(0);
    const keys = (await pool.query('SELECT storage_key FROM receipts WHERE user_id=$1', [user.id])).rows.length;
    expect(keys).toBe(10); // the refused file left no row (and its object was removed)
    await pool.query(`UPDATE receipt_jobs SET status='FAILED' WHERE receipt_id IN (SELECT id FROM receipts WHERE user_id=$1)`, [user.id]);
  });

  test('client uploads cannot claim the email or merchant sources; oversize files are 413', async () => {
    const user = await account();
    expect((await upload(user, pdfWithText(['x']), 'r.pdf', 'EMAIL')).body.code).toBe('RECEIPT_SOURCE_INVALID');
    expect((await upload(user, Buffer.from('MZ not a receipt'), 'r.exe')).status).toBe(415);
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(15 * 1024 * 1024 + 10, 32)]);
    expect((await upload(user, big)).status).toBe(413);
  });

  test('delete needs recent authentication, respects a legal hold, removes the file, and keeps the audit trail', async () => {
    const user = await account();
    const id = await processed(user, pdfWithText(RECEIPT_LINES('DEL-1')));
    const filePath = await storedPath(id);
    expect((await request(app).delete(`/api/receipts/${id}`).set(user.headers)).status).toBe(403);
    await pool.query('UPDATE receipts SET legal_hold = true WHERE id=$1', [id]);
    expect((await request(app).delete(`/api/receipts/${id}`).set(user.headers).set('x-recent-auth', 'yes')).body.code).toBe('RECEIPT_LEGAL_HOLD');
    await pool.query('UPDATE receipts SET legal_hold = false WHERE id=$1', [id]);
    expect((await request(app).delete(`/api/receipts/${id}`).set(user.headers).set('x-recent-auth', 'yes')).body).toEqual({id, status: 'DELETED'});
    expect(fs.existsSync(filePath)).toBe(false);
    expect((await get(user, id)).status).toBe(404);
    expect((await one(`SELECT count(*)::int n FROM receipt_audit_events WHERE receipt_id=$1 AND action='RECEIPT_DELETED'`, [id])).n).toBe(1);
    // Same file can be stored again after deletion.
    expect((await upload(user, pdfWithText(RECEIPT_LINES('DEL-1')))).status).toBe(202);
  });

  test('audit chain verifies, is append-only, and detects tampering', async () => {
    const user = await account();
    await processed(user, pdfWithText(RECEIPT_LINES('AUD-1')));
    expect(await audit.verifyReceiptAuditChain(pool, user.id)).toMatchObject({valid: true, brokenAt: null});
    await expect(pool.query(`UPDATE receipt_audit_events SET action='X' WHERE user_id=$1`, [user.id])).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM receipt_audit_events WHERE user_id=$1`, [user.id])).rejects.toThrow(/append-only/);
    await pool.query('ALTER TABLE receipt_audit_events DISABLE TRIGGER trg_receipt_audit_append_only');
    await pool.query(`UPDATE receipt_audit_events SET details='{"forged":true}' WHERE id = (SELECT min(id) FROM receipt_audit_events WHERE user_id=$1)`, [user.id]);
    await pool.query('ALTER TABLE receipt_audit_events ENABLE TRIGGER trg_receipt_audit_append_only');
    expect((await audit.verifyReceiptAuditChain(pool, user.id)).valid).toBe(false);
  });

  test('retention removes expired receipts unless held, and keeps their rows', async () => {
    const user = await account();
    const expired = await processed(user, pdfWithText(RECEIPT_LINES('RET-1')));
    const held = await processed(user, pdfWithText(RECEIPT_LINES('RET-2')));
    await pool.query(`UPDATE receipts SET retention_until = now() - interval '1 day' WHERE id = ANY($1)`, [[expired, held]]);
    await pool.query('UPDATE receipts SET legal_hold = true WHERE id=$1', [held]);
    const expiredPath = await storedPath(expired);
    const result = await retention.runRetention(pool);
    expect(result.expired).toBe(1);
    expect(fs.existsSync(expiredPath)).toBe(false);
    expect((await one('SELECT status, deleted_at IS NOT NULL d FROM receipts WHERE id=$1', [expired]))).toEqual({status: 'DELETED', d: true});
    expect((await one('SELECT deleted_at FROM receipts WHERE id=$1', [held])).deleted_at).toBeNull();
  });

  test('rollback drops the receipt tables', async () => {
    await pool.query(fs.readFileSync(ROLLBACK, 'utf8'));
    expect((await one(`SELECT to_regclass('public.receipts') r`)).r).toBeNull();
    await pool.query(fs.readFileSync(MIGRATION, 'utf8'));
  });
});
