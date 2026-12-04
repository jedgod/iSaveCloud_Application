/**
 * v11.1: recording a serial number / IMEI after registration. An identifier that was skipped (or that the phone cannot read: Android 10+) is "not recorded"; the owner can add it later
 * from My Devices, with recent MFA. It is stored encrypted, WRITE-ONCE (permanent), validated (IMEI check digit, no placeholder serials), goes through the same one-device-one-account
 * check as registration, is audited by field name only, and is returned masked. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
// A fresh, valid IMEI each time (14 random digits + Luhn check digit): the registry is unique across the whole scratch database, so tests must not share one.
function freshImei() {
  const base = Array.from({length: 14}, () => Math.floor(Math.random() * 10)).join('');
  let sum = 0;
  for (let i = 0; i < 14; i += 1) { let n = Number(base[13 - i]); if (i % 2 === 0) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return base + String((10 - (sum % 10)) % 10);
}
const IMEI_A = '490154203237518'; // a known-valid IMEI, used only where nothing is stored
const SERIAL = 'R9TT703HH0Y';

describeDb('v11.1 recording device identifiers later (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  const uuid = () => crypto.randomUUID();

  async function createUser({stepUp = true} = {}) {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Id User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = uuid();
    const when = stepUp ? 'NOW()' : `NOW() - interval '2 hours'`;
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,${when},${when})`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  const device = async (userId, metadata = {platform: 'android', apiLevel: 33}) => {
    const id = uuid();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,registration_metadata,"updatedAt") VALUES ($1,$2,'Phone','PHONE','Android','SM-A037U',$3::jsonb,NOW())`, [id, userId, JSON.stringify(metadata)]);
    return id;
  };
  const record = (u, deviceId, body) => request(app).patch(`/api/v1/devices/${deviceId}/identifiers`).set('Authorization', `Bearer ${u.token}`).send(body);
  const listed = async (u) => (await request(app).get('/api/v1/devices').set('Authorization', `Bearer ${u.token}`)).body;
  const row = async (id) => (await db.query('SELECT * FROM devices WHERE id=$1', [id])).rows[0];

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v111_identifiers_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v111-identifiers'});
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
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  it('a device registered without them shows "not recorded", and says the phone itself cannot read them on Android 10+', async () => {
    const u = await createUser(); await device(u.id);
    const [d] = await listed(u);
    expect(d.identifiers).toMatchObject({serial: {recorded: false, masked: null, source: null}, imei: {recorded: false}, imei2: {recorded: false}, appCannotRead: true});
  });

  it('records a serial number and IMEI: encrypted at rest, masked in the response, marked OWNER_ENTRY with a time, evidence and audit written', async () => {
    const u = await createUser(); const id = await device(u.id); const IMEI_X = freshImei();
    const res = await record(u, id, {serialNumber: ` ${SERIAL.toLowerCase()} `, imei: ` ${IMEI_X.slice(0, 8)} ${IMEI_X.slice(8)} `});
    expect(res.status).toBe(200);
    expect(res.body.identifiers.serial).toMatchObject({recorded: true, source: 'OWNER_ENTRY'});
    expect(res.body.identifiers.imei).toMatchObject({recorded: true, source: 'OWNER_ENTRY'});
    expect(res.body.identifiers.serial.enteredAt).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toContain(IMEI_X); // never returned in full
    expect(JSON.stringify(res.body)).not.toContain(SERIAL);
    const r = await row(id);
    expect(r.serial_number_encrypted).toBeTruthy(); expect(r.imei_encrypted).toBeTruthy(); expect(r.imei_hash).toBeTruthy();
    expect(JSON.stringify(r)).not.toContain(IMEI_X); expect(JSON.stringify(r)).not.toContain(SERIAL);
    const evidence = Object.fromEntries((await db.query('SELECT identifier_type, evidence_status FROM ownership_identifier_evidence WHERE "deviceId"=$1', [id])).rows.map((e) => [e.identifier_type, e.evidence_status]));
    expect(evidence).toMatchObject({SERIAL_NUMBER: 'USER_PROVIDED', IMEI_1: 'FORMAT_VALID'});
    expect((await db.query(`SELECT count(*)::int n FROM device_identifier_registry WHERE "deviceId"=$1`, [id])).rows[0].n).toBe(2);
    const audit = (await db.query(`SELECT metadata FROM device_audit_logs WHERE "deviceId"=$1 AND action='DEVICE_IDENTIFIERS_RECORDED'`, [id])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0].metadata.fields.sort()).toEqual(['imei', 'serialNumber']);
    expect(JSON.stringify(audit[0].metadata)).not.toContain(IMEI_X);
    // and the device list agrees
    expect((await listed(u))[0].identifiers.serial.recorded).toBe(true);
  });

  it('is permanent: the same value again changes nothing; a different value is refused; the other identifiers can still be added', async () => {
    const u = await createUser(); const id = await device(u.id); const IMEI_P = freshImei(); const IMEI_Q = freshImei(); const SER = `SN${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    expect((await record(u, id, {serialNumber: SER})).status).toBe(200);
    const before = (await row(id)).serial_number_encrypted;
    const same = await record(u, id, {serialNumber: SER});
    expect([same.status, same.body.unchanged]).toEqual([200, true]);
    expect((await row(id)).serial_number_encrypted).toBe(before);
    const other = await record(u, id, {serialNumber: 'ZZ9999AAAA1'});
    expect([other.status, other.body.code, other.body.field]).toEqual([409, 'IDENTIFIER_ALREADY_RECORDED', 'serialNumber']);
    expect((await row(id)).serial_number_encrypted).toBe(before);
    expect((await record(u, id, {imei: IMEI_P})).status).toBe(200); // adding the one that was skipped is fine
    expect((await record(u, id, {imei: IMEI_Q})).body.code).toBe('IDENTIFIER_ALREADY_RECORDED');
  });

  it.each([
    ['nothing entered', {}, 'IDENTIFIER_REQUIRED'],
    ['IMEI of the wrong length', {imei: '49015420323751'}, 'INVALID_IDENTIFIER'],
    ['IMEI with a bad check digit', {imei: '490154203237519'}, 'INVALID_IDENTIFIER'],
    ['letters in an IMEI', {imei: '49015420323ABCD'}, 'INVALID_IDENTIFIER'],
    ['IMEI 2 equal to IMEI 1', {imei: IMEI_A, imei2: IMEI_A}, 'INVALID_IDENTIFIER'],
    ['a placeholder serial', {serialNumber: 'unknown'}, 'INVALID_IDENTIFIER'],
    ['a serial of one repeated character', {serialNumber: 'AAAAAAAA'}, 'INVALID_IDENTIFIER'],
    ['a too-short serial', {serialNumber: 'AB1'}, 'INVALID_IDENTIFIER'],
  ])('rejects %s and stores nothing', async (label, body, code) => {
    const u = await createUser(); const id = await device(u.id);
    const res = await record(u, id, body);
    expect([res.status, res.body.code]).toEqual([400, code]);
    expect((await row(id)).serial_number_encrypted).toBeNull();
    expect((await row(id)).imei_encrypted).toBeNull();
  });

  it('needs recent MFA, and only the owner can record for a device', async () => {
    const stale = await createUser({stepUp: false}); const mine = await device(stale.id);
    const weak = await record(stale, mine, {serialNumber: SERIAL});
    expect(weak.status).toBeGreaterThanOrEqual(401);
    expect(weak.status).toBeLessThan(500);
    expect((await row(mine)).serial_number_encrypted).toBeNull();
    const owner = await createUser(); const other = await createUser(); const theirs = await device(owner.id);
    expect((await record(other, theirs, {serialNumber: SERIAL})).status).toBe(404);
    expect((await row(theirs)).serial_number_encrypted).toBeNull();
  });

  it('one physical device, one account: the same IMEI cannot be recorded on a second account (a dispute is opened) or on a second device of the same account', async () => {
    const a = await createUser(); const b = await createUser(); const IMEI_Z = freshImei();
    const first = await device(a.id); const second = await device(a.id); const stranger = await device(b.id);
    expect((await record(a, first, {imei: IMEI_Z})).status).toBe(200);
    const same = await record(a, second, {imei: IMEI_Z});
    expect([same.status, same.body.code]).toEqual([409, 'IDENTIFIER_ON_OTHER_DEVICE']);
    expect((await row(second)).imei_encrypted).toBeNull();
    const clash = await record(b, stranger, {imei: IMEI_Z});
    expect([clash.status, clash.body.code]).toEqual([409, 'DEVICE_REGISTRATION_CONFLICT']);
    expect((await row(stranger)).imei_encrypted).toBeNull();
    expect((await db.query(`SELECT count(*)::int n FROM device_ownership_disputes WHERE "claimantUserId"=$1`, [b.id])).rows[0].n).toBe(1);
  });

  it('an identifier given at registration is reported as such (source REGISTRATION), not as owner entry', async () => {
    const u = await createUser(); const id = await device(u.id);
    const {encryptIdentifier} = require('../src/lib/device-identifiers');
    await db.query(`UPDATE devices SET serial_number_encrypted=$2 WHERE id=$1`, [id, encryptIdentifier(SERIAL)]);
    const [d] = await listed(u);
    expect(d.identifiers.serial).toMatchObject({recorded: true, source: 'REGISTRATION'});
    expect(d.identifiers.imei.recorded).toBe(false);
  });
});
