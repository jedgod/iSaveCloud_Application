// One-time repair for manifests written before the API refused raw clientWrappedKey values.
// Dry-run is the default. Review the result and take a database backup before using --apply.
const crypto = require('node:crypto');
const path = require('node:path');
require('dotenv').config({path: path.resolve(__dirname, '../apps/api/.env')});
require('dotenv').config({path: path.resolve(__dirname, '../.env'), override: false});
const {pool} = require('../apps/api/src/db');

function fingerprint(rawKey) {
  return `fp1:${crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex')}`;
}

function isRawAesKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return false;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length === 32 && bytes.toString('base64') === value;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const client = await pool.connect();
  let scanned = 0;
  let migrated = 0;
  let unrecognized = 0;
  try {
    await client.query('BEGIN');
    const rows = await client.query(`
      SELECT id::text AS id, metadata->>'clientWrappedKey' AS client_wrapped_key
      FROM device_backups
      WHERE metadata ? 'clientWrappedKey'
      FOR UPDATE
    `);
    scanned = rows.rowCount;
    for (const row of rows.rows) {
      const value = row.client_wrapped_key;
      if (/^(fp1:[0-9a-f]{64}|wrap1:[A-Za-z0-9+/=_-]{48,})$/.test(String(value || ''))) continue;
      if (!isRawAesKey(value)) {
        unrecognized += 1;
        console.warn(`Skipped backup ${row.id}: unrecognized legacy key metadata (value not printed).`);
        continue;
      }
      if (apply) {
        await client.query(
          `UPDATE device_backups
           SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{clientWrappedKey}', to_jsonb($2::text), TRUE)
           WHERE id::text = $1`,
          [row.id, fingerprint(value)],
        );
      }
      migrated += 1;
    }
    if (apply) await client.query('COMMIT');
    else await client.query('ROLLBACK');
    console.log(JSON.stringify({mode: apply ? 'apply' : 'dry-run', scanned, migrated, unrecognized}));
    if (!apply && migrated) console.log('Run again with --apply only after taking a database backup and confirming the listed scope.');
    if (unrecognized) process.exitCode = 2;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Backup metadata migration failed.');
  process.exitCode = 1;
});
