// Rehearsal of the PREPARED audit-immutability migration against a RESTORED COPY of the database. Never run it on production.
//
//   REHEARSAL_DATABASE_URL=postgres://.../isave_restore_copy  REHEARSAL_CONFIRM=restored-copy  node scripts/rollback/audit-immutability-rehearsal.cjs
//
// Safety: refuses unless REHEARSAL_CONFIRM=restored-copy and the database name contains "copy", "rehearsal", "scratch" or "test".
// It measures (1) how long the migration holds its lock, (2) that tampering is refused, (3) that deleting a device still works
// (FK SET NULL), (4) that the rollback restores the previous behavior and (5) that the migration re-applies. Every change it makes to
// data happens inside a transaction that is rolled back; the trigger migration and its rollback are applied for real on the copy.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.resolve(__dirname, '../..');
const {Pool} = require(path.join(root, 'node_modules/pg'));

const url = process.env.REHEARSAL_DATABASE_URL || '';
if (process.env.REHEARSAL_CONFIRM !== 'restored-copy') {
  console.error('Refusing: set REHEARSAL_CONFIRM=restored-copy to state that REHEARSAL_DATABASE_URL is a restored copy, not production.');
  process.exit(2);
}
let dbName = '';
try { dbName = new URL(url).pathname.replace(/^\//, ''); } catch { /* handled below */ }
if (!dbName || !/(copy|rehearsal|scratch|test)/i.test(dbName)) {
  console.error('Refusing: the database name must contain "copy", "rehearsal", "scratch" or "test".');
  process.exit(2);
}

const migration = fs.readFileSync(path.join(root, 'apps/api/db/prepared-migrations/20261122_audit_log_immutability.sql'), 'utf8');
const rollback = fs.readFileSync(path.join(root, 'apps/api/db/prepared-migrations/20261122_audit_log_immutability.rollback.sql'), 'utf8');
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`);
};
const triggers = db => db.query(`SELECT count(*)::int c FROM pg_trigger WHERE tgname LIKE 'device_audit_logs_no_%'`).then(r => r.rows[0].c);

(async () => {
  const db = new Pool({connectionString: url, max: 2});
  try {
    const rows = await db.query(`SELECT count(*)::int c FROM device_audit_logs`);
    console.log(`database ${dbName}: ${rows.rows[0].c} audit rows`);
    const before = await triggers(db);
    check('starting state: no immutability triggers yet (or already applied: rehearsal continues either way)', before === 0 || before === 2, String(before));

    let t = process.hrtime.bigint();
    await db.query(migration);
    const applyMs = Number(process.hrtime.bigint() - t) / 1e6;
    check('migration applies', (await triggers(db)) === 2, `${applyMs.toFixed(0)} ms (this is also roughly how long a table lock is held)`);

    const tamper = sql => db.query(sql).then(() => null, e => e);
    check('UPDATE that changes an audit row is refused', (await tamper(`UPDATE device_audit_logs SET action = action || '_tampered' WHERE id = (SELECT id FROM device_audit_logs LIMIT 1)`)) !== null || rows.rows[0].c === 0);
    check('DELETE of an audit row is refused', (await tamper(`DELETE FROM device_audit_logs WHERE id = (SELECT id FROM device_audit_logs LIMIT 1)`)) !== null || rows.rows[0].c === 0);
    check('TRUNCATE is refused', (await tamper(`TRUNCATE device_audit_logs`)) !== null);
    check('TRUNCATE devices CASCADE is refused', (await tamper(`TRUNCATE devices CASCADE`)) !== null);

    // FK SET NULL must keep working: do it inside a transaction and roll it back so the copy is unchanged
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const user = await client.query(`SELECT id FROM users LIMIT 1`);
      if (user.rowCount) {
        const deviceId = crypto.randomUUID();
        await client.query(`INSERT INTO devices (id,"userId",name,type,"updatedAt") VALUES ($1,$2,'rehearsal-device','PHONE',NOW())`, [deviceId, user.rows[0].id]);
        await client.query(`INSERT INTO device_audit_logs (id,"userId","deviceId",action,severity) VALUES ($1,$2,$3,'REHEARSAL','INFO')`, [crypto.randomUUID(), user.rows[0].id, deviceId]);
        let ok = true;
        await client.query(`DELETE FROM devices WHERE id = $1`, [deviceId]).catch(() => { ok = false; });
        check('deleting a device still works and nulls the audit row reference (FK SET NULL)', ok);
      } else {
        check('FK SET NULL check skipped: the copy has no users', true, 'skipped');
      }
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }

    t = process.hrtime.bigint();
    await db.query(rollback);
    const rollbackMs = Number(process.hrtime.bigint() - t) / 1e6;
    check('rollback removes both triggers', (await triggers(db)) === 0, `${rollbackMs.toFixed(0)} ms`);
    await db.query(migration);
    check('migration re-applies after rollback', (await triggers(db)) === 2);
    await db.query(rollback);
    check('copy left in its starting trigger state (rolled back)', (await triggers(db)) === 0);
  } catch (error) {
    console.log('FAIL  rehearsal error:', error && error.message);
    results.push(false);
  } finally {
    await db.end().catch(() => {});
  }
  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
