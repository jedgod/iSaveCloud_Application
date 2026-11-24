/**
 * Device registration hardening: identifier protection, one-device-one-account, malware gate on the mobile route, input bounds,
 * per-user rate limit, retry replay, orphan-file cleanup, and the identifier re-protection migration.
 * Scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const sharp = require('sharp');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const {startFakeClamd, EICAR} = require('./helpers/fake-clamd');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('device registration hardening (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;
  let png;
  const proofDir = path.resolve(process.cwd(), 'storage', 'device-registration-proofs');

  async function createUser({maxDevices = 25} = {}) {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file)
       VALUES ($1,$2,'Reg User',TRUE,'USER','pro','pro','active',$3,3,TRUE)`,
      [id, email, maxDevices],
    );
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`,
      [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)],
    );
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  // A real-shaped IMEI: 14 digits plus the Luhn check digit every genuine IMEI carries (registration now refuses IMEIs without one).
  const imeiFor = () => {
    const body = `35${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`;
    const {luhnValid} = require('../src/lib/device-identifier-quality');
    for (let digit = 0; digit < 10; digit += 1) if (luhnValid(`${body}${digit}`)) return `${body}${digit}`;
    throw new Error('unreachable');
  };
  const typed = (u, body) => request(app).post('/api/v1/devices').set('Authorization', `Bearer ${u.token}`).send({name: 'Phone', type: 'PHONE', ...body});
  const mobile = (u, meta, file) => {
    const req = request(app).post('/api/v1/devices/register-mobile').set('Authorization', `Bearer ${u.token}`)
      .field('metadata', JSON.stringify({platform: 'android', ownershipConfirmed: true, ...meta}));
    return file ? req.attach('receipt', file, {filename: 'receipt.png', contentType: 'image/png'}) : req;
  };
  const proofFiles = () => (fs.existsSync(proofDir) ? fs.readdirSync(proofDir).length : 0);

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_device_reg_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-device-registration',
      DEVICE_REGISTRATION_RATE_LIMIT_PER_HOUR: '6',
    });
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
    png = await sharp({create: {width: 4, height: 4, channels: 3, background: '#ffffff'}}).png().toBuffer();
    app = require('../src/index').buildApp();
  }, 180000);

  afterAll(async () => {
    delete process.env.MALWARE_SCAN_MODE;
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('identifier protection', () => {
    it('stores identifiers only as versioned ciphertext with keyed hashes, and never returns them in the clear', async () => {
      const u = await createUser();
      const imei = imeiFor();
      const res = await typed(u, {imei, serialNumber: 'SER1234567', eid: '89049032000000000000000000000001'});
      expect(res.status).toBe(201);
      const row = (await db.query('SELECT * FROM devices WHERE id = $1', [res.body.id])).rows[0];
      expect(row.imei).toBeNull();
      expect(row.serialNumber).toBeNull();
      expect(row.imei_encrypted).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
      expect(row.serial_number_encrypted).toMatch(/^v1\./);
      expect(row.imei_hash).toMatch(/^h1:[0-9a-f]{64}$/);
      const stored = JSON.stringify(row);
      expect(stored).not.toContain(imei);
      expect(stored).not.toContain('SER1234567');
      expect(stored).not.toContain(Buffer.from(imei).toString('base64'));
      expect(res.body.imeiHash).toBeUndefined();
      expect(res.body.imei).toMatch(/^\*+\d{4}$/);
      expect(res.body.imei).not.toContain(imei.slice(0, 8));
      expect(res.body.registrationMetadata.imei1Masked).toMatch(/\d{4}$/);
      expect(JSON.stringify(res.body)).not.toContain(imei);
    });

    it('produces different ciphertext for the same value (random IV) but the same keyed hash', async () => {
      const {protectIdentifiers} = require('../src/lib/device-identifiers');
      const a = protectIdentifiers({imei: '353012345678901'});
      const b = protectIdentifiers({imei: '353012345678901'});
      expect(a.imei1.encrypted).not.toBe(b.imei1.encrypted);
      expect(a.imei1.hash).toBe(b.imei1.hash);
      expect(a.imei1.hash).not.toBe(require('crypto').createHash('sha256').update('353012345678901').digest('hex'));
    });

    it('rotates: a value written under key V1 is still readable after the active version becomes 2', () => {
      const ids = require('../src/lib/device-identifiers');
      const key = n => crypto.randomBytes(32).toString('base64') + (n ? '' : '');
      process.env.DEVICE_IDENTIFIER_ENCRYPTION_KEY_V1 = key();
      process.env.DEVICE_IDENTIFIER_ACTIVE_KEY_VERSION = '1';
      const v1 = ids.encryptIdentifier('SECRET-ONE');
      process.env.DEVICE_IDENTIFIER_ENCRYPTION_KEY_V2 = key();
      process.env.DEVICE_IDENTIFIER_ACTIVE_KEY_VERSION = '2';
      const v2 = ids.encryptIdentifier('SECRET-TWO');
      expect(v1).toMatch(/^v1\./);
      expect(v2).toMatch(/^v2\./);
      expect(ids.decryptIdentifier(v1)).toBe('SECRET-ONE');
      expect(ids.decryptIdentifier(v2)).toBe('SECRET-TWO');
      delete process.env.DEVICE_IDENTIFIER_ENCRYPTION_KEY_V1;
      expect(ids.decryptIdentifier(v1)).toBeNull(); // key removed: unreadable, never an exception
      delete process.env.DEVICE_IDENTIFIER_ENCRYPTION_KEY_V2;
      delete process.env.DEVICE_IDENTIFIER_ACTIVE_KEY_VERSION;
    });

    it('refuses to run in production on the JWT_SECRET fallback', () => {
      const ids = require('../src/lib/device-identifiers');
      const previous = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        expect(() => ids.assertIdentifierKeysConfigured()).toThrow(/DEVICE_IDENTIFIER_ENCRYPTION_KEY_V1 is required in production/);
      } finally {
        process.env.NODE_ENV = previous;
      }
    });
  });

  describe('one physical device, one account', () => {
    it('refuses a second account with a neutral answer, records a dispute and an audit event, and keeps the first registration', async () => {
      const owner = await createUser();
      const other = await createUser();
      const imei = imeiFor();
      const first = await typed(owner, {imei});
      expect(first.status).toBe(201);

      const clash = await typed(other, {imei, name: 'Mine'});
      expect(clash.status).toBe(409);
      expect(clash.body.code).toBe('DEVICE_REGISTRATION_CONFLICT');
      expect(JSON.stringify(clash.body)).not.toContain(first.body.id);
      expect(JSON.stringify(clash.body)).not.toContain(owner.id);
      expect((await db.query('SELECT count(*)::int c FROM devices WHERE "userId" = $1', [other.id])).rows[0].c).toBe(0);

      const dispute = (await db.query('SELECT * FROM device_ownership_disputes WHERE "claimantUserId" = $1', [other.id])).rows;
      expect(dispute).toHaveLength(1);
      expect(dispute[0].status).toBe('OPEN');
      expect(dispute[0].existingDeviceId).toBe(first.body.id);
      const audit = await db.query(`SELECT 1 FROM device_audit_logs WHERE "userId" = $1 AND action = 'DEVICE_REGISTRATION_CONFLICT'`, [other.id]);
      expect(audit.rowCount).toBe(1);
    });

    it('catches the second IMEI of a dual-SIM phone presented as the first IMEI by another account', async () => {
      const owner = await createUser();
      const other = await createUser();
      const imei1 = imeiFor();
      const imei2 = imeiFor();
      expect((await mobile(owner, {imei: imei1, imei2, installationId: `inst-${crypto.randomUUID()}`}) ).status).toBe(201);
      const clash = await typed(other, {imei: imei2});
      expect(clash.status).toBe(409);
      expect(clash.body.code).toBe('DEVICE_REGISTRATION_CONFLICT');
    });

    it('treats the same account presenting the same identifier again as already registered, not a conflict', async () => {
      const u = await createUser();
      const imei = imeiFor();
      const first = await typed(u, {imei});
      const again = await typed(u, {imei});
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('DEVICE_ALREADY_REGISTERED');
      expect(again.body.deviceId).toBe(first.body.id);
      expect((await db.query('SELECT count(*)::int c FROM device_ownership_disputes WHERE "claimantUserId" = $1', [u.id])).rows[0].c).toBe(0);
    });

    it('frees the identifiers when the device is deleted', async () => {
      const a = await createUser();
      const b = await createUser();
      const imei = imeiFor();
      const first = await typed(a, {imei});
      await db.query('DELETE FROM devices WHERE id = $1', [first.body.id]);
      expect((await typed(b, {imei})).status).toBe(201);
    });

    it('only one of two simultaneous registrations of the same IMEI by different accounts succeeds', async () => {
      const a = await createUser();
      const b = await createUser();
      const imei = imeiFor();
      const [ra, rb] = await Promise.all([typed(a, {imei}), typed(b, {imei})]);
      expect([ra.status, rb.status].sort()).toEqual([201, 409]);
    });
  });

  describe('mobile registration', () => {
    it('returns the existing registration when the same installation retries (lost response), without a second device slot', async () => {
      const u = await createUser();
      const meta = {serialNumber: `SN${crypto.randomBytes(5).toString('hex')}`, installationId: `inst-${crypto.randomUUID()}`, deviceFingerprint: `fp-${crypto.randomUUID()}`};
      const first = await mobile(u, meta);
      expect(first.status).toBe(201);
      const retry = await mobile(u, meta);
      expect(retry.status).toBe(200);
      expect(retry.body.replayed).toBe(true);
      expect(retry.body.id).toBe(first.body.id);
      expect((await db.query('SELECT count(*)::int c FROM devices WHERE "userId" = $1', [u.id])).rows[0].c).toBe(1);
    });

    it('a reinstall (new installation id) with the same hardware identifier does not consume a second slot', async () => {
      const u = await createUser();
      const serial = `SN${crypto.randomBytes(5).toString('hex')}`;
      const first = await mobile(u, {serialNumber: serial, installationId: `inst-${crypto.randomUUID()}`, deviceFingerprint: `fp-${crypto.randomUUID()}`});
      const again = await mobile(u, {serialNumber: serial, installationId: `inst-${crypto.randomUUID()}`, deviceFingerprint: `fp-${crypto.randomUUID()}`});
      expect(again.status).toBe(200);
      expect(again.body.id).toBe(first.body.id);
    });

    it('removes uploaded files when the request is refused before any database work', async () => {
      const u = await createUser();
      const before = proofFiles();
      const res = await request(app).post('/api/v1/devices/register-mobile').set('Authorization', `Bearer ${u.token}`)
        .field('metadata', JSON.stringify({platform: 'windows', ownershipConfirmed: true}))
        .attach('receipt', png, {filename: 'receipt.png', contentType: 'image/png'});
      expect(res.status).toBe(400);
      expect(proofFiles()).toBe(before);
    });

    describe('malware gate', () => {
      let clamd;
      afterEach(async () => {
        delete process.env.MALWARE_SCAN_MODE;
        if (clamd) await clamd.close();
        clamd = null;
      });
      const use = async behavior => {
        clamd = await startFakeClamd(behavior);
        process.env.MALWARE_SCAN_MODE = 'clamd';
        process.env.CLAMAV_HOST = '127.0.0.1';
        process.env.CLAMAV_PORT = String(clamd.port);
      };
      const meta = () => ({serialNumber: `SN${crypto.randomBytes(5).toString('hex')}`, installationId: `inst-${crypto.randomUUID()}`});

      it('accepts a clean file', async () => {
        await use('normal');
        const u = await createUser();
        const res = await mobile(u, meta(), png);
        expect(res.status).toBe(201);
      });

      it('refuses an infected file with 422, audits it, and leaves no device, file or row behind', async () => {
        await use('normal');
        const u = await createUser();
        const before = proofFiles();
        const res = await mobile(u, meta(), Buffer.concat([png, Buffer.from(EICAR)]));
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('MALWARE_DETECTED');
        expect((await db.query('SELECT count(*)::int c FROM devices WHERE "userId" = $1', [u.id])).rows[0].c).toBe(0);
        expect((await db.query('SELECT count(*)::int c FROM ownership_documents WHERE "userId" = $1', [u.id])).rows[0].c).toBe(0);
        expect(proofFiles()).toBe(before);
        const audit = await db.query(`SELECT action FROM device_audit_logs WHERE "userId" = $1`, [u.id]);
        expect(audit.rows.map(r => r.action)).toContain('UPLOAD_BLOCKED_MALWARE');
      });

      it('fails closed with 503 when the scanner is unavailable', async () => {
        await use('drop');
        const u = await createUser();
        const res = await mobile(u, meta(), png);
        expect(res.status).toBe(503);
        expect(res.body.code).toBe('SCAN_UNAVAILABLE');
        expect((await db.query('SELECT count(*)::int c FROM devices WHERE "userId" = $1', [u.id])).rows[0].c).toBe(0);
      });
    });
  });

  describe('input bounds', () => {
    const cases = [
      ['a name over 120 characters', {name: 'x'.repeat(121)}],
      ['a negative storage size', {storageTotalGb: -5}],
      ['an absurd storage size', {storageTotalGb: 1e9}],
      ['a javascript: image URL', {deviceImageUrl: 'javascript:alert(1)'}],
      ['a plain http image URL', {customImageUrl: 'http://example.com/a.png'}],
      ['a protocol-relative URL', {receiptUrl: '//evil.example/x'}],
      ['an unknown registration source', {registrationSource: 'anything-goes'}],
      ['an object where text is expected', {model: {a: 1}}],
      ['notes over 1000 characters', {notes: 'n'.repeat(1001)}],
    ];
    it.each(cases)('rejects %s', async (_label, body) => {
      const u = await createUser();
      const res = await typed(u, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect((await db.query('SELECT count(*)::int c FROM devices WHERE "userId" = $1', [u.id])).rows[0].c).toBe(0);
    });

    it.each(['manual', 'mobile_auto', 'desktop_auto', 'usb_detected'])('accepts the registration source the web wizard sends: %s', async source => {
      const u = await createUser();
      expect((await typed(u, {registrationSource: source})).status).toBe(201);
    });

    it('accepts an https URL and an app path', async () => {
      const u = await createUser();
      const res = await typed(u, {deviceImageUrl: '/devices/generic-phone.svg', customImageUrl: 'https://cdn.example.com/a.png'});
      expect(res.status).toBe(201);
    });
  });

  describe('rate limits and audit volume', () => {
    it('limits registrations per account per hour (the limit is per user, not per IP)', async () => {
      const u = await createUser({maxDevices: 100});
      const other = await createUser({maxDevices: 100});
      for (let i = 0; i < 6; i += 1) expect((await typed(u, {name: `d${i}`})).status).toBe(201);
      const blocked = await typed(u, {name: 'd7'});
      expect(blocked.status).toBe(429);
      expect(blocked.headers['retry-after']).toBeDefined();
      expect((await typed(other, {name: 'fine'})).status).toBe(201);
    });

    it('writes an audit row for a heartbeat only when it carries information', async () => {
      const u = await createUser();
      const device = (await typed(u, {name: 'hb'})).body;
      const beat = body => request(app).post('/api/v1/device-agent/heartbeat').set('Authorization', `Bearer ${u.token}`).send({deviceId: device.id, ...body});
      const count = async () => (await db.query(`SELECT count(*)::int c FROM device_audit_logs WHERE "deviceId" = $1 AND action = 'DEVICE_HEARTBEAT_RECEIVED'`, [device.id])).rows[0].c;
      expect((await beat({battery: 80})).status).toBe(201); // first contact: device was not ONLINE
      expect(await count()).toBe(1);
      expect((await beat({battery: 79})).status).toBe(201);
      expect((await beat({battery: 78})).status).toBe(201);
      expect(await count()).toBe(1); // routine heartbeats are stored in device_heartbeats, not in the audit log
      expect((await beat({battery: 77, rooted: true})).status).toBe(201);
      expect(await count()).toBe(2); // a rooted report is always audited
    });
  });

  describe('re-protection migration', () => {
    // Required lazily: loading these modules builds the shared DB pool, which must happen after the scratch database exists.
    const reprotectLegacyDevices = client => require('../src/lib/device-identifier-migration').reprotectLegacyDevices(client);
    const ids = new Proxy({}, {get: (_t, name) => require('../src/lib/device-identifiers')[name]});
    const b64 = value => Buffer.from(value, 'utf8').toString('base64');
    const sha = value => crypto.createHash('sha256').update(value).digest('hex');

    async function legacyDevice(userId, {imei, serial, imei2}) {
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO devices (id, "userId", name, type, "serialNumber", imei, serial_number_encrypted, imei_encrypted, imei_hash, registration_metadata, trust_status, "updatedAt")
         VALUES ($1,$2,'Legacy','PHONE',$3,$4,$5,$6,$7,$8::jsonb,'pending',NOW())`,
        [id, userId, serial, imei, b64(serial), b64(imei), sha(imei), JSON.stringify({imei2Protected: b64(imei2), imei2Hash: sha(imei2), notes: 'keep me'})],
      );
      return id;
    }
    const inTransaction = async work => {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };

    it('converts legacy rows, keeps other metadata, claims the registry and is idempotent', async () => {
      const u = await createUser();
      const imei = imeiFor();
      const imei2 = imeiFor();
      const id = await legacyDevice(u.id, {imei, serial: 'LEGACYSERIAL1', imei2});

      const first = await inTransaction(client => reprotectLegacyDevices(client));
      expect(first.reprotected).toBeGreaterThanOrEqual(1);
      expect(first.undecryptable).toEqual([]);

      const row = (await db.query('SELECT * FROM devices WHERE id = $1', [id])).rows[0];
      expect(row.imei).toBeNull();
      expect(row.serialNumber).toBeNull();
      expect(row.imei_encrypted).toMatch(/^v1\./);
      expect(ids.decryptIdentifier(row.imei_encrypted)).toBe(imei);
      expect(ids.decryptIdentifier(row.serial_number_encrypted)).toBe('LEGACYSERIAL1');
      expect(row.imei_hash).toBe(ids.keyedIdentifierHash('IMEI', imei));
      expect(row.registration_metadata.imei2Protected).toBeUndefined();
      expect(row.registration_metadata.imei2Hash).toBeUndefined();
      expect(ids.decryptIdentifier(row.registration_metadata.imei2Encrypted)).toBe(imei2);
      expect(row.registration_metadata.notes).toBe('keep me');
      expect(JSON.stringify(row)).not.toContain(imei);

      const claimed = await db.query('SELECT identifier_type FROM device_identifier_registry WHERE "deviceId" = $1 ORDER BY identifier_type', [id]);
      expect(claimed.rows.map(r => r.identifier_type)).toEqual(['IMEI', 'IMEI', 'SERIAL_NUMBER']);

      const second = await inTransaction(client => reprotectLegacyDevices(client));
      expect(second.undecryptable).toEqual([]);
      expect(second.conflicts).toEqual([]);
      expect((await db.query('SELECT imei_encrypted FROM devices WHERE id = $1', [id])).rows[0].imei_encrypted).toBe(row.imei_encrypted); // untouched
    });

    it('reports (does not resolve) two accounts that already hold the same identifier', async () => {
      const a = await createUser();
      const b = await createUser();
      const imei = imeiFor();
      const first = await legacyDevice(a.id, {imei, serial: 'CLASHSERIAL1', imei2: imeiFor()});
      const second = await legacyDevice(b.id, {imei, serial: 'CLASHSERIAL2', imei2: imeiFor()});
      const summary = await inTransaction(client => reprotectLegacyDevices(client));
      const clash = summary.conflicts.find(item => item.deviceId === second || item.deviceId === first);
      expect(clash).toBeDefined();
      expect(clash.identifierType).toBe('IMEI');
      expect(clash.sameUser).toBe(false);
      expect((await db.query('SELECT count(*)::int c FROM devices WHERE id = ANY($1)', [[first, second]])).rows[0].c).toBe(2); // nothing deleted
    });

    it('leaves a row untouched and lists it when its ciphertext cannot be opened', async () => {
      const u = await createUser();
      const id = crypto.randomUUID();
      const unreadable = `v9.${crypto.randomBytes(12).toString('base64url')}.${crypto.randomBytes(16).toString('base64url')}.${crypto.randomBytes(15).toString('base64url')}`;
      await db.query(
        `INSERT INTO devices (id, "userId", name, type, imei_encrypted, registration_metadata, trust_status, "updatedAt") VALUES ($1,$2,'Locked','PHONE',$3,'{}'::jsonb,'pending',NOW())`,
        [id, u.id, unreadable],
      );
      const summary = await inTransaction(client => reprotectLegacyDevices(client));
      expect(summary.undecryptable).toContain(id);
      expect((await db.query('SELECT imei_encrypted FROM devices WHERE id = $1', [id])).rows[0].imei_encrypted).toBe(unreadable);
    });
  });
});
