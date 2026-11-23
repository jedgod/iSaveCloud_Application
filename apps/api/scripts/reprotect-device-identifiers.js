// Re-protects stored device identifiers (see src/lib/device-identifier-migration.js).
//
//   Dry run (default, always rolled back):
//     DEVICE_MIGRATION_DATABASE_URL=postgres://.../isave_restore_copy  DEVICE_MIGRATION_CONFIRM=restored-copy  npm run migrate:device-identifiers
//   Apply to a RESTORED COPY, to rehearse:      ... npm run migrate:device-identifiers -- --apply
//   Apply to production: not possible from this script until DEVICE_MIGRATION_ALLOW_PRODUCTION=i-approve-this-change is also set, after
//   the rehearsal was reviewed. Needs DEVICE_IDENTIFIER_ENCRYPTION_KEY_V<N>, DEVICE_IDENTIFIER_ACTIVE_KEY_VERSION and DEVICE_IDENTIFIER_HMAC_KEY.
//
// It never prints identifier values; it prints counts and device ids only.
const path = require('path');
const {Pool} = require(path.resolve(__dirname, '../../../node_modules/pg'));

const url = process.env.DEVICE_MIGRATION_DATABASE_URL || '';
const apply = process.argv.includes('--apply');
let dbName = '';
try { dbName = new URL(url).pathname.replace(/^\//, ''); } catch { /* handled below */ }
const looksLikeCopy = /(copy|rehearsal|scratch|test)/i.test(dbName);

if (!url || !dbName) {
  console.error('Refusing: set DEVICE_MIGRATION_DATABASE_URL.');
  process.exit(2);
}
if (process.env.DEVICE_MIGRATION_CONFIRM !== 'restored-copy' && process.env.DEVICE_MIGRATION_ALLOW_PRODUCTION !== 'i-approve-this-change') {
  console.error('Refusing: set DEVICE_MIGRATION_CONFIRM=restored-copy (the target is a restored copy), or approve a production run explicitly.');
  process.exit(2);
}
if (apply && !looksLikeCopy && process.env.DEVICE_MIGRATION_ALLOW_PRODUCTION !== 'i-approve-this-change') {
  console.error('Refusing --apply: the database name must contain "copy", "rehearsal", "scratch" or "test" unless production is explicitly approved.');
  process.exit(2);
}

// The shared pool in src/db.js reads DATABASE_URL, so point it at the migration target before loading any module that uses it.
process.env.DATABASE_URL = url;

(async () => {
  const {ensureDeviceConflictSchema} = require('../src/lib/device-conflicts');
  const {reprotectLegacyDevices} = require('../src/lib/device-identifier-migration');
  const {assertIdentifierKeysConfigured} = require('../src/lib/device-identifiers');
  assertIdentifierKeysConfigured();
  await ensureDeviceConflictSchema();

  const db = new Pool({connectionString: url, max: 1});
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const summary = await reprotectLegacyDevices(client);
    console.log(JSON.stringify({database: dbName, mode: apply ? 'APPLY' : 'DRY RUN (rolled back)', ...summary}, null, 2));
    if (summary.undecryptable.length) console.error(`${summary.undecryptable.length} device(s) were left unchanged because their ciphertext could not be opened (key mismatch?).`);
    if (summary.conflicts.length) console.error(`${summary.conflicts.length} identifier clash(es) between devices were found; review them before relying on the registry.`);
    if (apply) {
      await client.query('COMMIT');
      console.log('Committed.');
    } else {
      await client.query('ROLLBACK');
      console.log('Rolled back (dry run). Re-run with --apply to keep the changes.');
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error(`Failed and rolled back: ${error.message}`);
    process.exitCode = 1;
  } finally {
    client.release();
    await db.end();
    await require('../src/db').pool.end().catch(() => undefined);
  }
})();
