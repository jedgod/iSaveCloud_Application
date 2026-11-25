// Real-browser test of R8.3 registration location: the consent control on the register-device page and the distinct registration marker on the
// Dashboard, My Devices and Recovery Center maps. PREREQUISITES (all local, disposable): same as step-up-browser.e2e.cjs
//   1. apps/web running on E2E_WEB_URL (default http://localhost:3830) with INTERNAL_API_BASE_URL=http://127.0.0.1:4120/api
//      e.g.  INTERNAL_API_BASE_URL=http://127.0.0.1:4120/api npx next dev -p 3830   (from apps/web)
//   2. apps/api/.env.test with TEST_DATABASE_URL pointing at a local throwaway PostgreSQL server
//   3. Google Chrome (CHROME_PATH) and puppeteer-core (`npm i --no-save puppeteer-core`)
// It creates and drops its own scratch database and runs the real API on 127.0.0.1:4120. Never point it at production or your development data.
const path = require('path');
const root = path.resolve(__dirname, '../..').split(path.sep).join('/');
const crypto = require('crypto');
const http = require('http');
require(`${root}/node_modules/dotenv`).config({path: `${root}/apps/api/.env.test`});
const puppeteer = require('puppeteer-core');

const WEB = process.env.E2E_WEB_URL || 'http://localhost:3830';
const PASSWORD = 'Correct-Horse-Battery-Staple-1!';
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require(`${root}/apps/api/test/helpers/scratch-db.js`);
  const scratch = await createScratchDatabase('isavecloud_browser_e2e_test');
  Object.assign(process.env, {
    NODE_ENV: 'test',
    JWT_SECRET: 'e2e-jwt-secret-'.padEnd(40, 'x'),
    REFRESH_TOKEN_PEPPER: 'e2e-pepper-'.padEnd(40, 'p'),
    MFA_ENCRYPTION_KEY_V1: crypto.randomBytes(32).toString('base64'),
    MFA_ACTIVE_KEY_VERSION: '1',
  });
  const dbModule = require(`${root}/apps/api/src/db`);
  const db = dbModule.pool;
  await applyRepoMigrations(db);
  await dbModule.initializeDatabase();
  const authModule = require(`${root}/apps/api/src/routes/auth`);
  await authModule.ensureAuthColumns();
  await authModule.ensureSessionSchema();
  await require(`${root}/apps/api/src/services/ownership-documents`).ensureOwnershipDocumentSchema(db);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
  await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
  await addUpdatedAtDefaults(db);

  const {signAccessToken} = require(`${root}/apps/api/src/middleware/auth`);
  const id = crypto.randomUUID();
  const email = `e2e-${id.slice(0, 8)}@example.com`;
  await db.query(
    `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file, password_hash)
     VALUES ($1,$2,'E2E User',TRUE,'USER','pro','pro','active',25,3,TRUE,$3)`, [id, email, await authModule.hashPassword(PASSWORD)]);
  const sid = crypto.randomUUID();
  await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
  const token = signAccessToken({sub: id, email, sid});
  const mkDevice = async name => {
    const d = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [d, id, name]);
    return d;
  };
  const registered = await mkDevice('Registered Phone');   // has a registration location
  const routineOnly = await mkDevice('Routine Phone');     // only a routine report: shown as First Known Location
  const nothing = await mkDevice('Silent Phone');          // nothing at all: no marker
  await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [crypto.randomUUID(), id, registered]);

  const apiServer = http.createServer(require(`${root}/apps/api/src/index`).buildApp()).listen(4120, '127.0.0.1');
  const api = (method, p, body) => new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port: 4120, path: `/api/v1${p}`, method, headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}}, res => {
      let data = ''; res.on('data', c => { data += c; }); res.on('end', () => resolve({status: res.statusCode, body: data ? JSON.parse(data) : null}));
    });
    req.on('error', reject); if (body) req.write(JSON.stringify(body)); req.end();
  });
  const first = await api('POST', '/devices/registration-location', {deviceId: registered, latitude: 38.9896, longitude: -76.9378, accuracy: 12.5, capturedAt: new Date().toISOString(), source: 'DEVICE_GPS', method: 'AUTO_DETECT', consent: {granted: true, version: 'drlot-2026-11'}});
  check('registration location recorded through the real API', first.status === 201, String(first.status));
  await api('POST', '/mobile/location/heartbeat', {deviceId: routineOnly, latitude: 40.7128, longitude: -74.006, accuracy: 20});
  await api('POST', '/mobile/location/heartbeat', {deviceId: registered, latitude: 41.8781, longitude: -87.6298, accuracy: 15}); // a later report must not move the registration marker

  const browser = await puppeteer.launch({executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox']});
  try {
    const page = await browser.newPage();
    await page.setViewport({width: 1500, height: 950});
    await page.evaluateOnNewDocument(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
    await page.goto(`${WEB}/login`, {waitUntil: 'networkidle2'});
    await page.waitForSelector('input[type="email"]', {timeout: 60000});
    await page.type('input[type="email"]', email);
    await page.type('input[type="password"]', PASSWORD);
    await Promise.all([page.waitForFunction(() => !location.pathname.startsWith('/login'), {timeout: 60000}).catch(() => null), page.click('button[type="submit"]')]);
    await sleep(1500);
    check('UI login succeeded', !new URL(page.url()).pathname.startsWith('/login'), page.url());

    const markers = async () => page.evaluate(() => [...document.querySelectorAll('.isave-registration-marker')].map(el => ({text: el.textContent.trim(), title: el.getAttribute('title') || el.parentElement?.getAttribute('title') || ''})));
    const waitForMarkers = async (count, ms = 60000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { const m = await markers(); if (m.length >= count) return m; await sleep(1000); }
      return markers();
    };

    // ------------------------------------------------------------ Dashboard
    await page.goto(`${WEB}/dashboard`, {waitUntil: 'networkidle2'});
    let found = await waitForMarkers(2);
    check('Dashboard map: registration marker (R) and First Known Location marker (F) are drawn', found.some(m => m.text === 'R') && found.some(m => m.text === 'F'), JSON.stringify(found));
    check('Dashboard map: a device with no location at all gets no marker', found.length === 2, String(found.length));
    await page.evaluate(() => { [...document.querySelectorAll('.isave-registration-marker')].find(el => el.textContent.trim() === 'R')?.click(); });
    await sleep(500);
    const popup = await page.evaluate(() => document.querySelector('.leaflet-popup-content')?.textContent || '');
    check('Dashboard popup says Registration Location, the source, and that it is not hardware-verified', /Registration Location/.test(popup) && /Not hardware-verified/.test(popup) && /device's own GPS/.test(popup), popup.replace(/\s+/g, ' ').slice(0, 160));
    check('Dashboard popup shows the reported accuracy, not an invented one', /Accuracy: \u00b113 m|Accuracy: \u00b112 m/.test(popup), popup.replace(/\s+/g, ' ').slice(0, 160));

    // ------------------------------------------------------------ My Devices
    await page.goto(`${WEB}/devices`, {waitUntil: 'networkidle2'});
    found = await waitForMarkers(2);
    check('My Devices map: registration marker and First Known Location marker are drawn', found.some(m => m.text === 'R') && found.some(m => m.text === 'F'), JSON.stringify(found));

    // ------------------------------------------------------------ Recovery Center
    await page.goto(`${WEB}/recovery`, {waitUntil: 'networkidle2'});
    found = await waitForMarkers(1, 60000);
    check('Recovery Center map: the case device shows its registration marker', found.some(m => m.text === 'R'), JSON.stringify(found));

    // ------------------------------------------------------------ the later (Chicago) report did not move it
    const stored = await api('GET', `/devices/${registered}/registration-location`);
    check('the registration location still holds the registered position after a later GPS report', stored.body?.registration?.lat === 38.9896 && stored.body?.registration?.lng === -76.9378);

    // ------------------------------------------------------------ register page: consent control
    await page.goto(`${WEB}/register-device`, {waitUntil: 'networkidle2'});
    await page.waitForSelector('input[type="checkbox"]', {timeout: 60000});
    const consent = () => page.evaluate(() => {
      const label = [...document.querySelectorAll('label')].find(l => /Record where this device is registered/.test(l.textContent));
      const box = label?.querySelector('input[type="checkbox"]');
      return label ? {checked: box.checked, disabled: box.disabled, text: label.parentElement.textContent} : null;
    });
    let c = await consent();
    check('register page: the consent control exists and is OFF by default', !!c && c.checked === false, JSON.stringify(c && {checked: c.checked, disabled: c.disabled}));
    check('register page: consent text explains what is stored, where, and that registration works without it', !!c && /separate from location history/.test(c.text) && /register without it/.test(c.text));
    await page.evaluate(() => { [...document.querySelectorAll('button')].find(b => /Enter device manually/.test(b.textContent))?.click(); });
    await sleep(500);
    c = await consent();
    check('register page: manual entry cannot read a location, so the control is disabled', !!c && c.disabled === true && c.checked === false);
    await page.evaluate(() => { [...document.querySelectorAll('button')].find(b => /Register this computer/.test(b.textContent))?.click(); });
    await sleep(800);
    c = await consent();
    check('register page: computer registration enables the control (still off until the person ticks it)', !!c && c.disabled === false && c.checked === false);
    const csp = await page.evaluate(() => window.__csp);
    check('no Content-Security-Policy violation on the register page', csp.length === 0, JSON.stringify(csp));
    const agentProbe = await page.evaluate(async () => { try { await fetch('http://localhost:4555/devices'); return 'reachable'; } catch (e) { return 'unreachable'; } });
    const cspAfter = await page.evaluate(() => window.__csp);
    check('the CSP allows the local USB agent address (a refused connection is fine; a CSP block is not)', !cspAfter.some(v => /connect-src/.test(v)), `${agentProbe} ${JSON.stringify(cspAfter)}`);
  } catch (error) {
    console.log('FAIL  harness error:', error && error.stack ? error.stack.split('\n').slice(0, 4).join(' | ') : String(error));
    results.push(false);
  } finally {
    await browser.close().catch(() => {});
    apiServer.close();
    await db.end().catch(() => {});
    await scratch.drop().catch(() => {});
  }
  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
