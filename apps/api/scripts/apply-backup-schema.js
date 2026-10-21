const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

dotenv.config({path: path.resolve(__dirname, '../.env')});
dotenv.config({path: path.resolve(__dirname, '../../../.env'), override: false});

const {pool} = require('../src/db');
const {ensureBackupStorageSchema} = require('../src/services/backup-quota');

async function main() {
  await ensureBackupStorageSchema();
  const streamingMigration = fs.readFileSync(
    path.resolve(
      __dirname,
      '../prisma/migrations/20260713030000_native_streaming_encryption/migration.sql',
    ),
    'utf8',
  );
  await pool.query(streamingMigration);
  const result = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = ANY($1)
    ORDER BY table_name
  `, [[
    'backup_files',
    'backup_policies',
    'backup_storage_ledgers',
    'storage_reservations',
  ]]);

  const actual = result.rows.map(row => row.table_name);
  if (actual.length !== 4) {
    throw new Error(`Backup schema verification failed: found ${actual.join(', ')}`);
  }

  const columns = await pool.query(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'backup_files'
      AND column_name = ANY($1)
  `, [[
    'plaintext_size_bytes',
    'encrypted_size_bytes',
    'encryption_format',
    'encryption_chunk_size',
    'nonce_prefix_base64',
  ]]);
  if (columns.rows.length !== 5) {
    throw new Error('Streaming-encryption metadata columns were not applied.');
  }

  console.log(`Backup schema ready with ISCENC01 metadata: ${actual.join(', ')}`);
}

main()
  .catch(error => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
