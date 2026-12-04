// ROLLBACK REHEARSAL for the H2.2 changes, on a disposable database. Never run against a shared or production database.
//
//   OLD_ROOT=<checkout of the previous release, with node_modules>  node scripts/rollback/h22-rollback-rehearsal.cjs
//
// Sequence: (1) build a scratch database from the previous release's own migrations; (2) apply the H2.2 additive schema
// (TOTP replay + lockout tables, audit-immutability triggers); (3) start the PREVIOUS release's application code against that
// already-migrated database (this is what an application rollback looks like: new schema, old code) and exercise sign-in,
// step-up, audit writes and device deletion; (4) run the documented schema rollback and check the database behaves as before.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const NEW_ROOT = path.resolve(__dirname, '../..').split(path.sep).join('/');
const OLD_ROOT = String(process.env.OLD_ROOT || '').split(path.sep).join('/');
if (!OLD_ROOT || !fs.existsSync(`${OLD_ROOT}/apps/api/src/index.js`)) {
  console.error('Set OLD_ROOT to a checkout of the previous release (with node_modules installed).');
  process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`);
};

(async () => {
  require(`${OLD_ROOT}/node_modules/dotenv`).config({path: `${OLD_ROOT}/apps/api/.env.test`});
  const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require(`${OLD_ROOT}/apps/api/test/helpers/scratch-db.js`);
  const scratch = await createScratchDatabase('isavecloud_rollback_rehearsal_test');
  Object.assign(process.env, {NODE_ENV: 'test', JWT_SECRET: 'rollback-jwt-secret-'.padEnd(40, 'x'), REFRESH_TOKEN_PEPPER: 'r'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000000'});
  const dbModule = require(`${OLD_ROOT}/apps/api/src/db`);
  const db = dbModule.pool;
  try {
    // (1) previous release's schema
    await applyRepoMigrations(db);
    await dbModule.initializeDatabase();
    const authModule = require(`${OLD_ROOT}/apps/api/src/routes/auth`);
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await require(`${OLD_ROOT}/apps/api/src/services/ownership-documents`).ensureOwnershipDocumentSchema(db);
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await addUpdatedAtDefaults(db);
    await db.query('CREATE TABLE IF NOT EXISTS operations_settings (key TEXT PRIMARY KEY, value JSONB)');

    // (2) H2.2 additive schema, taken from the NEW checkout
    const newMigration = fs.readFileSync(`${NEW_ROOT}/apps/api/db/migrations/20261121_totp_replay_and_step_up_lockout.sql`, 'utf8');
    const audit = fs.readFileSync(`${NEW_ROOT}/apps/api/db/prepared-migrations/20261122_audit_log_immutability.sql`, 'utf8');
    const auditRollback = fs.readFileSync(`${NEW_ROOT}/apps/api/db/prepared-migrations/20261122_audit_log_immutability.rollback.sql`, 'utf8');
    await db.query(newMigration);
    await db.query(audit);
    const tables = await db.query(`SELECT table_name FROM information_schema.tables WHERE table_name IN ('user_totp_used_codes','user_step_up_failures')`);
    check('H2.2 schema applied (replay + lockout tables, audit triggers)', tables.rowCount === 2);

    // fixtures
    const userId = 'rb-user-1';
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file,password_hash) VALUES ($1,'rb1@example.com','RB',TRUE,'USER','pro','pro','active',25,3,TRUE,$2)`, [userId, await authModule.hashPassword('Correct-Horse-Battery-Staple-1!')]);

    // (3) previous application code on the migrated schema
    const request = require(`${OLD_ROOT}/node_modules/supertest`);
    const app = require(`${OLD_ROOT}/apps/api/src/index`).buildApp();
    const login = await request(app).post('/api/auth/login').send({email: 'rb1@example.com', password: 'Correct-Horse-Battery-Staple-1!'});
    check('previous release: password sign-in works on the migrated schema', login.status === 200 && !!login.body.accessToken, `HTTP ${login.status}`);
    const token = login.body.accessToken;
    const sessions = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${token}`);
    check('previous release: authenticated read works', sessions.status === 200);
    const reauth = await request(app).post('/api/auth/reauthenticate').set('Authorization', `Bearer ${token}`).send({password: 'Correct-Horse-Battery-Staple-1!'});
    check('previous release: step-up (password) works and writes its audit row through the immutability trigger', reauth.status === 200);
    const auditRows = await db.query(`SELECT count(*)::int c FROM device_audit_logs WHERE "userId" = $1`, [userId]);
    check('audit rows were written by the old code', auditRows.rows[0].c > 0, String(auditRows.rows[0].c));

    const deviceId = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,"updatedAt") VALUES ($1,$2,'rb-device','PHONE',NOW())`, [deviceId, userId]);
    await db.query(`INSERT INTO device_audit_logs (id,"userId","deviceId",action,severity) VALUES ($1,$2,$3,'RB_EVENT','INFO')`, [crypto.randomUUID(), userId, deviceId]);
    let deleteError = null;
    await db.query(`DELETE FROM devices WHERE id = $1`, [deviceId]).catch(error => { deleteError = error; });
    check('device deletion still works with the trigger present (FK SET NULL allowed)', deleteError === null, deleteError && deleteError.message);
    const kept = await db.query(`SELECT "deviceId" FROM device_audit_logs WHERE action = 'RB_EVENT'`);
    check('the audit row survived the device deletion with deviceId nulled', kept.rowCount === 1 && kept.rows[0].deviceId === null);

    // (4) schema rollback
    const tamper = () => db.query(`UPDATE device_audit_logs SET action = 'X' WHERE action = 'RB_EVENT'`).then(() => null, error => error);
    check('before schema rollback the audit table is protected', (await tamper()) !== null);
    await db.query(auditRollback);
    check('after the documented rollback the audit table behaves as it did before H2.2', (await tamper()) === null);
    const leftover = await db.query(`SELECT count(*)::int c FROM pg_trigger WHERE tgname LIKE 'device_audit_logs_no_%'`);
    check('rollback left no triggers behind', leftover.rows[0].c === 0);
    await db.query(audit);
    check('the migration can be re-applied after a rollback', (await db.query(`SELECT count(*)::int c FROM pg_trigger WHERE tgname LIKE 'device_audit_logs_no_%'`)).rows[0].c === 2);
    const sessionsAgain = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${token}`);
    check('previous release keeps serving through the whole sequence', sessionsAgain.status === 200);
  } catch (error) {
    console.log('FAIL  rehearsal error:', error && error.message);
    results.push(false);
  } finally {
    await db.end().catch(() => {});
    await scratch.drop().catch(() => {});
  }
  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
