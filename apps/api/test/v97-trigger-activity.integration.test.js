/**
 * v9.7: a Recovery > Device Triggers result that leaves the table is moved into the Activity Log (POST /mobile/activity). Only the "trigger" entry type can be written,
 * a repeat of the same clientKey adds nothing, the text is capped, the time is the time the action happened (within sane bounds), and entries are private to their owner.
 * Needs RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v9.7 trigger results in the Activity Log (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  async function createUser() {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Activity User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const entry = (extra = {}) => ({title: 'Locate performed - Galaxy', description: 'Cleared from Device Triggers. Located at 38.3, -76.5.', severity: 'info', clientKey: `k-${crypto.randomUUID()}`, ...extra});
  const mine = async (u) => (await as(u, 'get', '/mobile/activity')).body.items;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v97_activity_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v97-activity'});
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
  }, 240000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  it('records a trigger entry that the Activity Log then returns, stamped with when the action happened', async () => {
    const u = await createUser();
    const when = new Date(Date.now() - 2 * 3600 * 1000);
    const body = entry({occurredAt: when.toISOString(), severity: 'warning'});
    const res = await as(u, 'post', '/mobile/activity').send(body);
    expect([res.status, res.body.recorded]).toEqual([201, true]);
    const row = (await mine(u)).find(item => item.title === body.title);
    expect(row).toMatchObject({type: 'trigger', severity: 'warning', description: body.description});
    expect(Math.abs(new Date(row.createdAt).getTime() - when.getTime())).toBeLessThan(2000);
  });

  it('a repeat of the same clientKey adds nothing, while the same key for another account is its own entry', async () => {
    const u = await createUser(); const other = await createUser();
    const body = entry();
    expect((await as(u, 'post', '/mobile/activity').send(body)).status).toBe(201);
    const again = await as(u, 'post', '/mobile/activity').send(body);
    expect([again.status, again.body.recorded]).toEqual([200, false]);
    expect((await mine(u)).filter(item => item.title === body.title)).toHaveLength(1);
    expect((await as(other, 'post', '/mobile/activity').send(body)).status).toBe(201);
  });

  it('refuses entries without a title, description or clientKey, and does not let the app choose the entry type', async () => {
    const u = await createUser();
    for (const missing of ['title', 'description', 'clientKey']) {
      expect((await as(u, 'post', '/mobile/activity').send({...entry(), [missing]: '   '})).status).toBe(400);
    }
    const body = entry({type: 'device', severity: 'critical', title: 'Typed attempt'});
    expect((await as(u, 'post', '/mobile/activity').send(body)).status).toBe(201);
    const row = (await mine(u)).find(item => item.title === 'Typed attempt');
    expect([row.type, row.severity]).toEqual(['trigger', 'info']); // type is fixed; anything but "warning" is "info"
  });

  it('caps the text and only trusts a believable time (not the future, not older than 30 days)', async () => {
    const u = await createUser();
    const long = entry({title: 'T'.repeat(500), description: 'D'.repeat(5000)});
    expect((await as(u, 'post', '/mobile/activity').send(long)).status).toBe(201);
    const stored = (await mine(u)).find(item => item.title.startsWith('TTTT'));
    expect([stored.title.length, stored.description.length]).toEqual([120, 1000]);
    for (const [label, stamp] of [['future', new Date(Date.now() + 86400000)], ['ancient', new Date(Date.now() - 90 * 86400000)], ['garbage', 'not a time']]) {
      const res = await as(u, 'post', '/mobile/activity').send(entry({title: `time-${label}`, occurredAt: stamp instanceof Date ? stamp.toISOString() : stamp}));
      expect(res.status).toBe(201);
      const row = (await mine(u)).find(item => item.title === `time-${label}`);
      expect(Math.abs(new Date(row.createdAt).getTime() - Date.now())).toBeLessThan(10000); // clamped to "now"
    }
  });

  it('stores the columns of the Triggered Actions table, and refuses columns it cannot trust', async () => {
    const u = await createUser();
    const body = entry({title: 'Locate was performed - Galaxy', trigger: {type: 'Locate', action: 'Performed', purpose: 'Located now', device: 'Galaxy A03s'}});
    expect((await as(u, 'post', '/mobile/activity').send(body)).status).toBe(201);
    const row = (await mine(u)).find(item => item.title === body.title);
    expect(row.meta).toEqual({kind: 'trigger', type: 'Locate', action: 'Performed', purpose: 'Located now', device: 'Galaxy A03s'});
    for (const bad of [{type: '', action: 'Performed'}, {type: 'Locate', action: 'Exploded'}, 'Locate', null]) {
      expect((await as(u, 'post', '/mobile/activity').send(entry({trigger: bad}))).status).toBe(400);
    }
    const plain = entry({title: 'No columns'});
    expect((await as(u, 'post', '/mobile/activity').send(plain)).status).toBe(201); // older callers without columns still work
    expect((await mine(u)).find(item => item.title === 'No columns').meta).toBeNull();
  });

  it('nothing is invented: a new account\'s Activity Log starts empty', async () => {
    const u = await createUser();
    const res = await as(u, 'get', '/mobile/activity');
    expect([res.status, res.body.items]).toEqual([200, []]);
    expect(await mine(u)).toEqual([]); // still empty on a second read: reading never writes
  });

  it('the cleanup migration removes the four old demo entries and nothing else', async () => {
    const u = await createUser();
    const demo = [
      ['device', 'Device registered', "Mom's iPhone 14 was added to the vault.", 'info'],
      ['location', 'Location heartbeat', 'Device location signal synchronized successfully.', 'info'],
      ['warning', 'New SIM detected', 'Carrier/SIM metadata changed and was recorded for review.', 'warning'],
      ['file', 'Evidence report exported', 'Basic evidence timeline PDF was generated.', 'info'],
    ];
    for (const [type, title, description, severity] of demo) {
      await db.query('INSERT INTO mobile_activity_logs (user_id, type, title, description, severity) VALUES ($1,$2,$3,$4,$5)', [u.id, type, title, description, severity]);
    }
    // real entries that merely share a title or a type must survive
    await db.query(`INSERT INTO mobile_activity_logs (user_id, type, title, description, severity) VALUES ($1,'device','Device registered','Galaxy A03s was registered.','info')`, [u.id]);
    await db.query(`INSERT INTO mobile_activity_logs (user_id, type, title, description, severity) VALUES ($1,'warning','New SIM detected','SIM changed on Galaxy A03s.','warning')`, [u.id]);
    expect((await as(u, 'post', '/mobile/activity').send(entry({title: 'Real trigger'}))).status).toBe(201);
    const sql = require('fs').readFileSync(require('path').resolve(__dirname, '../db/migrations/20261129_remove_demo_activity_log.sql'), 'utf8');
    await db.query(sql);
    await db.query(sql); // safe to run twice
    const titles = (await mine(u)).map(item => `${item.title}|${item.description}`).sort();
    expect(titles).toEqual(['Device registered|Galaxy A03s was registered.', 'New SIM detected|SIM changed on Galaxy A03s.', expect.stringMatching(/^Real trigger\|/)].sort());
  });

  it('the cleanup migration removes the two demo family contacts and no real contact', async () => {
    const u = await createUser();
    await as(u, 'get', '/mobile/activity'); // makes sure the mobile tables exist
    const add = (name, email, role, status) => db.query('INSERT INTO family_contacts (user_id, name, email, role, status) VALUES ($1,$2,$3,$4,$5)', [u.id, name, email, role, status]);
    await add('Michael Coffie', 'michael@example.com', 'trusted_contact', 'active');
    await add('Mom', 'mom@example.com', 'viewer', 'pending');
    await add('Michael Coffie', 'michael@work.test', 'trusted_contact', 'active'); // a real person who happens to share a name
    await add('Mom', 'mom@example.com', 'trusted_contact', 'active'); // same address but not the seeded role/status
    const sql = require('fs').readFileSync(require('path').resolve(__dirname, '../db/migrations/20261129_remove_demo_family_contacts.sql'), 'utf8');
    await db.query(sql);
    await db.query(sql); // safe to run twice
    const left = (await db.query('SELECT name, email, role FROM family_contacts WHERE user_id = $1 ORDER BY email, role', [u.id])).rows;
    expect(left).toEqual([{name: 'Michael Coffie', email: 'michael@work.test', role: 'trusted_contact'}, {name: 'Mom', email: 'mom@example.com', role: 'trusted_contact'}]);
  });

  it('entries are private to their owner, and signing in is required', async () => {
    const u = await createUser(); const other = await createUser();
    const body = entry({title: 'Only mine'});
    expect((await as(u, 'post', '/mobile/activity').send(body)).status).toBe(201);
    expect((await mine(other)).some(item => item.title === 'Only mine')).toBe(false);
    expect((await request(app).post('/api/v1/mobile/activity').send(body)).status).toBe(401);
  });
});
