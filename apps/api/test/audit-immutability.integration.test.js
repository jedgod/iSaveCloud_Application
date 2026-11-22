/**
 * H2.2: the PREPARED (not applied) migration that makes device_audit_logs immutable in the database itself.
 * Applied here only to a disposable scratch database built from the repo's own Prisma migrations (real FK definitions).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {createScratchDatabase, applyRepoMigrations} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const dir = path.resolve(__dirname, '../db/prepared-migrations');
const read = name => fs.readFileSync(path.join(dir, name), 'utf8');

describeDb('audit log immutability migration (scratch database)', () => {
  let scratch;
  let db;
  const insert = async (action = 'TEST', extra = {}) => {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO device_audit_logs (id, "userId", "deviceId", "commandId", action, severity, metadata) VALUES ($1,'u1',$2,$3,$4,'INFO',$5::jsonb)`,
      [id, extra.deviceId || null, extra.commandId || null, action, JSON.stringify({a: 1})]);
    return id;
  };
  const rejected = async (sql, params = []) => {
    try {
      await db.query(sql, params);
    } catch (error) {
      return error;
    }
    return null;
  };
  const makeDevice = async () => {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,"updatedAt") VALUES ($1,'u1',$2,'PHONE',NOW())`, [id, `d-${id.slice(0, 6)}`]);
    return id;
  };

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_audit_immutability_test');
    ({pool: db} = require('../src/db'));
    await applyRepoMigrations(db);
    await db.query(`INSERT INTO users (id, email) VALUES ('u1', 'u1@example.com')`);
  }, 180000);
  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  test('before the migration the table is mutable (this is the gap being closed)', async () => {
    const id = await insert('BEFORE');
    expect(await rejected(`UPDATE device_audit_logs SET action = 'TAMPERED' WHERE id = $1`, [id])).toBeNull();
    expect(await rejected(`DELETE FROM device_audit_logs WHERE id = $1`, [id])).toBeNull();
  });

  describe('after applying the migration', () => {
    beforeAll(async () => {
      await db.query(read('20261122_audit_log_immutability.sql'));
    });

    test('inserts still work, including inside a transaction that rolls back', async () => {
      await insert('OK');
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query(`INSERT INTO device_audit_logs (id, "userId", action) VALUES ($1,'u1','TX')`, [crypto.randomUUID()]);
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    });

    test('UPDATE of any evidence column is refused and the row is unchanged', async () => {
      const id = await insert('ORIGINAL');
      for (const set of [`action = 'TAMPERED'`, `severity = 'LOW'`, `metadata = '{}'::jsonb`, `"userId" = 'someone-else'`, `"createdAt" = NOW() - INTERVAL '1 year'`, `id = 'x'`]) {
        const error = await rejected(`UPDATE device_audit_logs SET ${set} WHERE id = $1`, [id]);
        expect([set, error && error.message]).toEqual([set, expect.stringContaining('audit_log_immutable')]);
      }
      const row = await db.query(`SELECT action, severity, "userId" FROM device_audit_logs WHERE id = $1`, [id]);
      expect(row.rows[0]).toEqual({action: 'ORIGINAL', severity: 'INFO', userId: 'u1'});
    });

    test('DELETE and TRUNCATE are refused (TRUNCATE ... CASCADE from devices included)', async () => {
      const id = await insert('KEEP');
      expect((await rejected(`DELETE FROM device_audit_logs WHERE id = $1`, [id])).message).toContain('audit_log_immutable');
      expect((await rejected(`DELETE FROM device_audit_logs`)).message).toContain('audit_log_immutable');
      expect((await rejected(`TRUNCATE device_audit_logs`)).message).toContain('audit_log_immutable');
      expect((await rejected(`TRUNCATE devices CASCADE`)).message).toContain('audit_log_immutable');
      expect((await db.query(`SELECT count(*)::int c FROM device_audit_logs WHERE id = $1`, [id])).rows[0].c).toBe(1);
    });

    test('re-pointing an audit row to another device is refused (only nulling is allowed)', async () => {
      const a = await makeDevice();
      const b = await makeDevice();
      const id = await insert('MOVE', {deviceId: a});
      expect((await rejected(`UPDATE device_audit_logs SET "deviceId" = $1 WHERE id = $2`, [b, id])).message).toContain('audit_log_immutable');
    });

    test('deleting a device still works: the FK ON DELETE SET NULL keeps the audit row and only nulls deviceId', async () => {
      const device = await makeDevice();
      const id = await insert('DEVICE_EVENT', {deviceId: device});
      expect(await rejected(`DELETE FROM devices WHERE id = $1`, [device])).toBeNull();
      const row = await db.query(`SELECT "deviceId", action, "userId", metadata FROM device_audit_logs WHERE id = $1`, [id]);
      expect(row.rows[0]).toEqual({deviceId: null, action: 'DEVICE_EVENT', userId: 'u1', metadata: {a: 1}});
    });

    test('the migration is idempotent and the rollback restores mutability', async () => {
      await db.query(read('20261122_audit_log_immutability.sql')); // second application is a no-op
      const id = await insert('AGAIN');
      expect(await rejected(`UPDATE device_audit_logs SET action = 'X' WHERE id = $1`, [id])).not.toBeNull();
      await db.query(read('20261122_audit_log_immutability.rollback.sql'));
      expect(await rejected(`UPDATE device_audit_logs SET action = 'X' WHERE id = $1`, [id])).toBeNull();
      await db.query(read('20261122_audit_log_immutability.sql')); // and it can be re-applied
      expect(await rejected(`UPDATE device_audit_logs SET action = 'Y' WHERE id = $1`, [id])).not.toBeNull();
    });
  });
});
