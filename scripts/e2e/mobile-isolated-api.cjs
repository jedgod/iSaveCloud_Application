// Runs the real API on a scratch database for testing the mobile app on a device or emulator, and keeps running until stopped.
//   node scripts/e2e/mobile-isolated-api.cjs [port=4121] [credentialsFile]
// It seeds ONE throwaway account (random e-mail and password, written only to the credentials file, never printed) and drops the scratch database on exit.
// Point the app at it with EXPO_PUBLIC_API_PORT=<port> and `adb reverse tcp:<port> tcp:<port>`. Never use it with development or production data.
const path = require('path');
const root = path.resolve(__dirname, '../..').split(path.sep).join('/');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
require(`${root}/node_modules/dotenv`).config({path: `${root}/apps/api/.env.test`});

const port = Number(process.argv[2] || 4121);
const credentialsFile = process.argv[3] || path.join(require('os').tmpdir(), 'isavecloud-mobile-test-account.json');

(async () => {
  const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require(`${root}/apps/api/test/helpers/scratch-db.js`);
  const scratch = await createScratchDatabase('isavecloud_browser_e2e_test');
  Object.assign(process.env, {
    NODE_ENV: 'test', JWT_SECRET: 'mobile-e2e-jwt-secret-'.padEnd(40, 'x'), REFRESH_TOKEN_PEPPER: 'mobile-e2e-pepper-'.padEnd(40, 'p'),
    MFA_ENCRYPTION_KEY_V1: crypto.randomBytes(32).toString('base64'), MFA_ACTIVE_KEY_VERSION: '1', DEVICE_REGISTRATION_RATE_LIMIT_PER_HOUR: '200',
  });
  const dbModule = require(`${root}/apps/api/src/db`);
  const db = dbModule.pool;
  await applyRepoMigrations(db);
  await dbModule.initializeDatabase();
  const authModule = require(`${root}/apps/api/src/routes/auth`);
  await authModule.ensureAuthColumns(); await authModule.ensureSessionSchema();
  await require(`${root}/apps/api/src/services/ownership-documents`).ensureOwnershipDocumentSchema(db);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
  await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
  await addUpdatedAtDefaults(db);
  await require(`${root}/apps/api/src/lib/device-conflicts`).ensureDeviceConflictSchema();

  const id = crypto.randomUUID();
  const email = `phone-${id.slice(0, 8)}@example.com`;
  const password = `Pw-${crypto.randomBytes(9).toString('base64url')}-1!`;
  await db.query(
    `INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file,password_hash)
     VALUES ($1,$2,'Phone Test User',TRUE,'USER','pro','pro','active',25,3,TRUE,$3)`, [id, email, await authModule.hashPassword(password)]);
  fs.writeFileSync(credentialsFile, JSON.stringify({email, password, port}), {mode: 0o600});

  const server = http.createServer(require(`${root}/apps/api/src/index`).buildApp()).listen(port, '0.0.0.0');
  console.log(`isolated API on port ${port}; test account written to ${credentialsFile}`);
  const stop = async () => { server.close(); await db.end().catch(() => {}); await scratch.drop().catch(() => {}); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
})().catch(error => { console.error('failed:', String(error && error.message || error)); process.exit(1); });
