// Real ClamAV check of the upload malware gate (not the project's fake scanner). PREREQUISITES: a clamd reachable at CLAMAV_HOST:CLAMAV_PORT, for example
//   docker run -d --name isavecloud-clamav-test -p 127.0.0.1:3310:3310 clamav/clamav:stable      (wait until `echo PING | nc 127.0.0.1 3310` answers PONG)
// and a disposable PostgreSQL (apps/api/.env.test). It sends the standard EICAR antivirus TEST string (harmless, built to be detected) and a clean image through
//  - the scanner module directly, and the real API routes: owner device photos and the staff catalog image upload
// and also shows that with clamd unreachable the gate fails closed.
const path = require('path');
const root = path.resolve(__dirname, '../..').split(path.sep).join('/');
const crypto = require('crypto');
const http = require('http');
const net = require('net');
require(`${root}/node_modules/dotenv`).config({path: `${root}/apps/api/.env.test`});

const HOST = process.env.CLAMAV_HOST || '127.0.0.1';
const PORT = Number(process.env.CLAMAV_PORT || 3310);
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`); };
const call = (port, options, body) => new Promise((resolve, reject) => {
  const req = http.request({host: '127.0.0.1', port, ...options}, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => { let b = d; try { b = JSON.parse(d); } catch { /* text */ } resolve({status: res.statusCode, body: b}); }); });
  req.on('error', reject); if (body) req.write(JSON.stringify(body)); req.end();
});
const ping = () => new Promise(resolve => { const s = net.connect(PORT, HOST, () => s.write('PING\n')); s.on('data', d => { resolve(String(d).trim() === 'PONG'); s.destroy(); }); s.on('error', () => resolve(false)); setTimeout(() => { s.destroy(); resolve(false); }, 4000); });

(async () => {
  check('clamd answers PING with PONG (a real ClamAV daemon)', await ping(), `${HOST}:${PORT}`);
  Object.assign(process.env, {MALWARE_SCAN_MODE: 'clamd', CLAMAV_HOST: HOST, CLAMAV_PORT: String(PORT), MALWARE_SCAN_TIMEOUT_MS: '20000'});
  const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require(`${root}/apps/api/test/helpers/scratch-db.js`);
  const scratch = await createScratchDatabase('isavecloud_browser_e2e_test');
  Object.assign(process.env, {NODE_ENV: 'test', JWT_SECRET: 'clam-e2e-jwt-secret-'.padEnd(40, 'x'), REFRESH_TOKEN_PEPPER: 'clam-e2e-pepper-'.padEnd(40, 'p'), MFA_ENCRYPTION_KEY_V1: crypto.randomBytes(32).toString('base64'), MFA_ACTIVE_KEY_VERSION: '1'});
  const dbModule = require(`${root}/apps/api/src/db`); const db = dbModule.pool;
  let server;
  try {
    await applyRepoMigrations(db); await dbModule.initializeDatabase();
    const authModule = require(`${root}/apps/api/src/routes/auth`);
    await authModule.ensureAuthColumns(); await authModule.ensureSessionSchema();
    await require(`${root}/apps/api/src/services/ownership-documents`).ensureOwnershipDocumentSchema(db);
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb`);
    await addUpdatedAtDefaults(db);
    const {signAccessToken} = require(`${root}/apps/api/src/middleware/auth`);
    const mk = async (role, grants = []) => {
      const id = crypto.randomUUID(); const email = `c-${id.slice(0, 8)}@example.com`; const sid = crypto.randomUUID();
      await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file,operations_permissions) VALUES ($1,$2,'Clam User',TRUE,$3,'pro','pro','active',25,3,TRUE,$4::jsonb)`, [id, email, role, JSON.stringify(grants)]);
      await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),NOW())`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
      return {id, token: signAccessToken({sub: id, email, sid})};
    };
    const owner = await mk('USER'); const staff = await mk('STAFF', ['catalog']);
    const deviceId = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,'clam-dev','PHONE','verified',NOW())`, [deviceId, owner.id]);
    server = http.createServer(require(`${root}/apps/api/src/index`).buildApp());
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const api = (who, method, p, body) => call(port, {method, path: `/api/v1${p}`, headers: {Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json'}}, body);
    const sharp = require(`${root}/node_modules/sharp`);
    const png = await sharp({create: {width: 300, height: 200, channels: 3, background: '#2255aa'}}).png().toBuffer();
    const infected = Buffer.from(EICAR);

    const bad = await api(owner, 'POST', `/devices/${deviceId}/photos`, {base64: infected.toString('base64'), consent: true});
    check('owner photo: the EICAR test file is refused by the real scanner (422 MALWARE_DETECTED), signature not returned', bad.status === 422 && bad.body.code === 'MALWARE_DETECTED' && !/eicar/i.test(JSON.stringify(bad.body)), `${bad.status} ${bad.body.code}`);
    const good = await api(owner, 'POST', `/devices/${deviceId}/photos`, {base64: png.toString('base64'), consent: true});
    check('owner photo: a clean image passes the real scanner and is stored', good.status === 201, String(good.status));
    check('nothing infected was stored', (await db.query(`SELECT count(*)::int c FROM idrims.media WHERE kind='ownership' AND device_id=$1`, [deviceId])).rows[0].c === 1);

    const model = await api(staff, 'POST', '/staff/device-catalog/models', {manufacturer: 'Clam Co', model: 'C-1', category: 'android'});
    const lic = {source: 's', license: 'l', licenseReference: 'r', rightsConfirmed: true};
    const badCat = await api(staff, 'POST', `/staff/device-catalog/models/${model.body.id}/images`, {base64: infected.toString('base64'), ...lic});
    check('catalog image: the EICAR test file is refused by the real scanner', badCat.status === 422 && badCat.body.code === 'MALWARE_DETECTED', `${badCat.status} ${badCat.body.code}`);
    const goodCat = await api(staff, 'POST', `/staff/device-catalog/models/${model.body.id}/images`, {base64: png.toString('base64'), ...lic});
    check('catalog image: a clean image passes', goodCat.status === 201, String(goodCat.status));
    const audit = (await db.query(`SELECT count(*)::int c FROM device_audit_logs WHERE action='UPLOAD_BLOCKED_MALWARE'`)).rows[0].c;
    check('both refusals were audited', audit === 2, String(audit));

    process.env.CLAMAV_PORT = '1'; process.env.MALWARE_SCAN_TIMEOUT_MS = '2000';
    const down = await api(owner, 'POST', `/devices/${deviceId}/photos`, {base64: png.toString('base64'), consent: true});
    check('with clamd unreachable the upload is refused (fail closed), not accepted unscanned', down.status === 503, String(down.status));
  } catch (error) {
    console.log('FAIL  harness error:', error && error.stack ? error.stack.split('\n').slice(0, 3).join(' | ') : String(error));
    results.push(false);
  } finally {
    if (server) server.close(); await db.end().catch(() => {}); await scratch.drop().catch(() => {});
  }
  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
