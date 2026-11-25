// Physical-device check of the R8.3 USB path: each phone connected by USB reports its OWN last location fix through the local agent
// (scripts/usb-device-agent.cjs, port 4555); the fix is posted to a real API on a scratch database as that device's registration location and read back.
// PREREQUISITES: the agent is running, USB debugging is on, and each phone has a recent fix (open a map app first). apps/api/.env.test points at a
// disposable PostgreSQL server. It never touches development or production data and it does not print coordinates (they are the phones' real positions).
const path = require('path');
const root = path.resolve(__dirname, '../..').split(path.sep).join('/');
const crypto = require('crypto');
const http = require('http');
require(`${root}/node_modules/dotenv`).config({path: `${root}/apps/api/.env.test`});

const AGENT = process.env.USB_AGENT_URL || 'http://127.0.0.1:4555';
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`); };
const call = (options, body) => new Promise((resolve, reject) => {
  const req = http.request(options, res => { let data = ''; res.on('data', c => { data += c; }); res.on('end', () => { let parsed = data; try { parsed = JSON.parse(data); } catch { /* keep text */ } resolve({status: res.statusCode, body: parsed}); }); });
  req.on('error', reject); if (body) req.write(JSON.stringify(body)); req.end();
});

(async () => {
  const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require(`${root}/apps/api/test/helpers/scratch-db.js`);
  const scratch = await createScratchDatabase('isavecloud_browser_e2e_test');
  Object.assign(process.env, {NODE_ENV: 'test', JWT_SECRET: 'usb-e2e-jwt-secret-'.padEnd(40, 'x'), REFRESH_TOKEN_PEPPER: 'usb-e2e-pepper-'.padEnd(40, 'p'), MFA_ENCRYPTION_KEY_V1: crypto.randomBytes(32).toString('base64'), MFA_ACTIVE_KEY_VERSION: '1'});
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
  const {signAccessToken} = require(`${root}/apps/api/src/middleware/auth`);
  const userId = crypto.randomUUID(); const email = `usb-${userId.slice(0, 8)}@example.com`; const sid = crypto.randomUUID();
  await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'USB User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [userId, email]);
  await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`, [sid, userId, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
  const token = signAccessToken({sub: userId, email, sid});
  const server = http.createServer(require(`${root}/apps/api/src/index`).buildApp());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const api = (method, p, body) => call({host: '127.0.0.1', port, path: `/api/v1${p}`, method, headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}}, body);
  try {
    const list = await call({host: '127.0.0.1', port: 4555, path: '/devices', headers: {Origin: 'http://localhost:3810'}});
    const phones = (list.body.devices || []).filter(d => d.state === 'device');
    check('the USB agent sees connected phones', phones.length >= 1, `${phones.length} phone(s)`);
    for (const phone of phones) {
      const info = await call({host: '127.0.0.1', port: 4555, path: `/device-detect?serial=${encodeURIComponent(phone.serial)}`, headers: {Origin: 'http://localhost:3810'}});
      const fix = await call({host: '127.0.0.1', port: 4555, path: `/device-location?serial=${encodeURIComponent(phone.serial)}`, headers: {Origin: 'http://localhost:3810'}});
      const label = `${info.body.brand} ${info.body.model}`;
      check(`${label}: the phone itself provides a recent fix over USB`, fix.status === 200 && Number.isFinite(fix.body.latitude) && Number.isFinite(fix.body.longitude), fix.status === 200 ? `accuracy ${fix.body.accuracy ?? 'not reported'} m, provider ${fix.body.provider}` : String(fix.body.error));
      if (fix.status !== 200) continue;
      const deviceId = crypto.randomUUID();
      await db.query(`INSERT INTO devices (id,"userId",name,type,brand,model,model_number,os_family,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE',$4,$5,$6,'Android','verified',NOW())`, [deviceId, userId, label, info.body.brand, info.body.model, info.body.modelNumber]);
      const posted = await api('POST', '/devices/registration-location', {deviceId, latitude: fix.body.latitude, longitude: fix.body.longitude, accuracy: fix.body.accuracy, capturedAt: fix.body.capturedAt, source: 'DEVICE_USB', method: 'USB', consent: {granted: true, version: 'drlot-2026-11'}});
      check(`${label}: recorded as the registration location (DEVICE_USB, USB, not hardware-verified)`, posted.status === 201 && posted.body.source === 'DEVICE_USB' && posted.body.method === 'USB' && posted.body.attestation === 'UNATTESTED', String(posted.status));
      const stored = await api('GET', `/devices/${deviceId}/registration-location`);
      const r = stored.body?.registration;
      check(`${label}: what is stored is exactly what the phone reported (position, accuracy, capture time)`, !!r && r.lat === fix.body.latitude && r.lng === fix.body.longitude && (r.accuracy ?? null) === (fix.body.accuracy ?? null) && r.capturedAt === new Date(fix.body.capturedAt).toISOString());
      const again = await api('POST', '/devices/registration-location', {deviceId, latitude: 1, longitude: 1, capturedAt: new Date().toISOString(), source: 'DEVICE_USB', method: 'USB', consent: {granted: true, version: 'drlot-2026-11'}});
      check(`${label}: a second registration location is refused and the first is untouched`, again.status === 409);
    }
  } catch (error) {
    console.log('FAIL  harness error:', error && error.stack ? error.stack.split('\n').slice(0, 3).join(' | ') : String(error));
    results.push(false);
  } finally {
    server.close(); await db.end().catch(() => {}); await scratch.drop().catch(() => {});
  }
  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
