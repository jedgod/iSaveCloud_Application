/**
 * v8.3 schema reconciliation: clean install, idempotency, and upgrade from the previous (v8.2) schema state.
 * Runs in throwaway scratch databases only. Opt in with RUN_DB_TESTS=1.
 *
 * NOTE: "previous state" here is the repo's own v8.2 install, NOT the production schema. Proving an upgrade from the
 * real production schema needs a sanitized schema-only export (see scripts/schema-fingerprint.js).
 */
const crypto = require('crypto');
const {Pool} = require('pg');
const {createScratchDatabase} = require('./helpers/scratch-db');
const {installSchema, applyDbMigrations} = require('./helpers/schema-install');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

// Migrations added or changed by v8.3: they must be applicable on top of a database that never saw them.
const V83_FILES = ['20260531_billing_industrial_v2.sql', '20260601_user_access_payment_flow.sql', '20261120_reconcile_schema_drift.sql', '2026_billing_revenuecat.sql'];

describeDb('schema reconciliation (real PostgreSQL)', () => {
  let scratch;
  let pool;
  let appPool;

  const columnInfo = async (table, column) =>
    (await pool.query(`SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name=$2`, [table, column])).rows[0];
  const tableExists = async name => (await pool.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public."${name}"`])).rows[0].present;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_schema_reconcile_test');
    pool = new Pool({connectionString: scratch.url, max: 3});
  }, 120000);

  afterAll(async () => {
    if (appPool) await appPool.end().catch(() => {});
    if (pool) await pool.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('A. upgrade from the v8.2 schema state, with data present', () => {
    const userId = crypto.randomUUID();
    let before;

    it('builds the v8.2 state, adds data, then applies the v8.3 migrations without loss', async () => {
      // v8.2 state: everything except the files v8.3 introduced/changed.
      const installed = await installSchema(pool, {skip: V83_FILES});
      appPool = installed.appPool;
      expect(await tableExists('backup_transfers')).toBe(false); // the drift being fixed
      expect(await tableExists('billing_plans')).toBe(false);

      await pool.query(`INSERT INTO users (id,email,name,email_verified,plan_id,subscription_status) VALUES ($1,$2,'Existing Customer',TRUE,'pro','active')`, [userId, `existing-${userId.slice(0, 6)}@example.com`]);
      await pool.query(`INSERT INTO subscriptions (id,user_id,plan_id,provider,status) VALUES ($1,$2,'pro','revenuecat','active')`, [`sub_${userId}`, userId]);
      const deviceId = crypto.randomUUID();
      await pool.query(`INSERT INTO devices (id,"userId",name,type,"updatedAt") VALUES ($1,$2,'kept device','PHONE',NOW())`, [deviceId, userId]);
      before = {
        users: (await pool.query('SELECT count(*)::int c FROM users')).rows[0].c,
        subs: (await pool.query('SELECT count(*)::int c FROM subscriptions')).rows[0].c,
        devices: (await pool.query('SELECT count(*)::int c FROM devices')).rows[0].c,
      };

      await applyDbMigrations(pool, {only: V83_FILES});

      expect(await tableExists('backup_transfers')).toBe(true);
      expect(await tableExists('billing_plans')).toBe(true);
      const after = {
        users: (await pool.query('SELECT count(*)::int c FROM users')).rows[0].c,
        subs: (await pool.query('SELECT count(*)::int c FROM subscriptions')).rows[0].c,
        devices: (await pool.query('SELECT count(*)::int c FROM devices')).rows[0].c,
      };
      expect(after).toEqual(before);
      const row = (await pool.query('SELECT plan_id, subscription_status FROM users WHERE id=$1', [userId])).rows[0];
      expect(row).toEqual({plan_id: 'pro', subscription_status: 'active'});
    }, 180000);

    it('is idempotent: applying every db migration a second and third time changes nothing and does not fail', async () => {
      await applyDbMigrations(pool);
      await applyDbMigrations(pool);
      expect((await pool.query('SELECT count(*)::int c FROM users')).rows[0].c).toBe(before.users);
    }, 180000);
  });

  describe('B. resulting schema', () => {
    it('billing tables match the current design (user_id is TEXT, no UUID FK to users)', async () => {
      expect((await columnInfo('user_subscriptions', 'user_id')).data_type).toBe('text');
      expect(await columnInfo('billing_plans', 'monthly_usd')).toBeTruthy();
      expect(await columnInfo('billing_events', 'metadata')).toBeTruthy();
      const fk = await pool.query(`SELECT 1 FROM information_schema.table_constraints WHERE table_name='user_subscriptions' AND constraint_type='FOREIGN KEY' AND constraint_name LIKE '%user_id%'`);
      expect(fk.rowCount).toBe(0);
    });

    it('webhook events are deduplicated by provider event id at the database level', async () => {
      const unique = await pool.query(`SELECT indexdef FROM pg_indexes WHERE tablename='revenuecat_webhook_events' AND indexdef ILIKE '%UNIQUE%' AND indexdef ILIKE '%event_id%'`);
      expect(unique.rowCount).toBeGreaterThan(0);
    });

    it('backup_transfers has the columns recovery.js uses', async () => {
      for (const column of ['id', 'userId', 'sourceDeviceId', 'targetDeviceId', 'backupId', 'status', 'createdAt', 'completedAt']) {
        expect(await columnInfo('backup_transfers', column)).toBeTruthy();
      }
      expect((await columnInfo('backup_transfers', 'status')).column_default).toContain('QUEUED');
    });

    it('no NOT NULL "updatedAt" column is left without a default', async () => {
      const bad = await pool.query(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='updatedAt' AND is_nullable='NO' AND column_default IS NULL`);
      expect(bad.rows).toEqual([]);
    });

    it('API-style inserts that omit updatedAt now succeed on the tables that used to reject them', async () => {
      const user = crypto.randomUUID();
      await pool.query(`INSERT INTO users (id,email,name) VALUES ($1,$2,'x')`, [user, `${user.slice(0, 6)}@example.com`]);
      const device = crypto.randomUUID();
      await pool.query(`INSERT INTO devices (id,"userId",name,type,"updatedAt") VALUES ($1,$2,'d','PHONE',NOW())`, [device, user]);
      await pool.query(`INSERT INTO device_backups (id,"userId","deviceId","backupType","fileKey","sizeBytes") VALUES ($1,$2,$3,'FULL','k',1)`, [crypto.randomUUID(), user, device]);
      const caseId = crypto.randomUUID();
      await pool.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type) VALUES ($1,$2,$3,'STOLEN')`, [caseId, user, device]);
      await pool.query(`INSERT INTO lost_mode_sessions (id,"userId","deviceId","recoveryCaseId") VALUES ($1,$2,$3,$4)`, [crypto.randomUUID(), user, device, caseId]);
    });
  });

  describe('C. a clean install needs no skip list', () => {
    it('installs from an empty database in a fresh process with every migration applying cleanly, and backup_transfers is no longer unaccounted for', () => {
      // Separate process: the app's database pool is module-global, so a second full install cannot share this one.
      const {spawnSync} = require('child_process');
      const path = require('path');
      const result = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/schema-drift-report.js')], {encoding: 'utf8', env: {...process.env}, timeout: 240000});
      const output = `${result.stdout}
${result.stderr}`;
      expect(output).not.toContain('FAILED');
      expect(result.status).toBe(0);
      const expectedDb = require('fs').readdirSync(require('path').resolve(__dirname, '../db/migrations')).filter(f => f.endsWith('.sql')).length;
      expect(output).toContain(`clean install ok: 14 prisma migrations, ${expectedDb} db migrations`); // every migration file, no skip list
      expect(output).toContain('scratch database dropped');
      const missingSection = output.split('created by NO CREATE TABLE anywhere in the repo')[1] || '';
      expect(missingSection).not.toMatch(/backup_transfers/);
    }, 300000);
  });
});
