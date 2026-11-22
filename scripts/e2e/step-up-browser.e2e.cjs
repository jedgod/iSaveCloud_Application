// Real-browser step-up test. PREREQUISITES (all local, disposable):
//   1. apps/web built (`npm --workspace web run build`) and started with INTERNAL_API_BASE_URL=http://127.0.0.1:4120/api on port 3830
//   2. apps/api/.env.test with TEST_DATABASE_URL pointing at a local throwaway PostgreSQL server
//   3. Google Chrome (CHROME_PATH) and puppeteer-core
// The script creates and drops its own scratch database and runs the real API on 127.0.0.1:4120. Never point it at production.
// Real-browser (Chrome) test of the step-up dialog against the real Next.js production build and the real API on a scratch database.
// Disposable: scratch DB is dropped at the end. Nothing here touches production. Results are printed as PASS/FAIL lines.
const path = require('path');
const root = path.resolve(__dirname, '../..').split(path.sep).join('/');
const crypto = require('crypto');
const http = require('http');
require(`${root}/node_modules/dotenv`).config({path: `${root}/apps/api/.env.test`});
// puppeteer-core is intentionally NOT a repo dependency: `npm i --no-save puppeteer-core` (or set NODE_PATH) before running.
const puppeteer = require('puppeteer-core');

const WEB = process.env.E2E_WEB_URL || 'http://localhost:3830';
const EVIL_PORT = 3899;
const PASSWORD = 'Correct-Horse-Battery-Staple-1!';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`);
};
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
  const totpLib = require(`${root}/apps/api/src/lib/totp`);
  const {encryptSecret} = require(`${root}/apps/api/src/lib/mfa-crypto`);
  const otplib = require(`${root}/node_modules/otplib`);
  const totpAt = (secret, offsetSeconds = 0) =>
    new otplib.TOTP({crypto: new otplib.NobleCryptoPlugin(), base32: new otplib.ScureBase32Plugin()}).generate({secret, epoch: Math.floor(Date.now() / 1000) + offsetSeconds});

  async function makeUser({mfa}) {
    const id = crypto.randomUUID();
    const email = `e2e-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file, password_hash)
       VALUES ($1,$2,'E2E User',TRUE,'USER','pro','pro','active',25,3,TRUE,$3)`,
      [id, email, await authModule.hashPassword(PASSWORD)],
    );
    let secret = null;
    if (mfa) {
      secret = totpLib.generateSecret();
      const enc = encryptSecret(secret);
      await db.query(
        `INSERT INTO user_mfa_settings (user_id, enabled, method, totp_secret_ciphertext, totp_secret_iv, totp_secret_tag, encryption_key_version, enrolled_at) VALUES ($1,TRUE,'TOTP',$2,$3,$4,$5,NOW())`,
        [id, enc.ciphertext, enc.iv, enc.tag, enc.keyVersion],
      );
    }
    return {id, email, secret};
  }
  const expireStepUp = userId => db.query(`UPDATE auth_sessions SET last_step_up_at = NOW() - INTERVAL '1 hour', mfa_verified_at = NOW() - INTERVAL '1 hour' WHERE "userId" = $1`, [userId]);
  const alive = async id => (await db.query(`SELECT account_deleted_at FROM users WHERE id=$1`, [id])).rows[0].account_deleted_at === null;

  // real API on 4120 (the Next BFF is started with INTERNAL_API_BASE_URL pointing here)
  const apiServer = http.createServer(require(`${root}/apps/api/src/index`).buildApp()).listen(4120, '127.0.0.1');
  // a cross-origin "evil" page on another port (same site, different origin)
  const evilServer = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><title>evil</title><body>evil</body>');
  }).listen(EVIL_PORT, '127.0.0.1');

  const browser = await puppeteer.launch({executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox']});
  try {
    // ---------------------------------------------------------------- scenario 1: password account, real login through the UI
    const user = await makeUser({mfa: false});
    const page = await browser.newPage();
    const calls = [];
    page.on('request', r => {
      const u = new URL(r.url());
      if (u.origin === WEB && u.pathname.startsWith('/api/')) calls.push({method: r.method(), path: u.pathname, origin: r.headers().origin, csrfHeaderless: !r.headers()['x-csrf-token']});
    });
    await page.goto(`${WEB}/login`, {waitUntil: 'networkidle2'});
    await page.waitForSelector('input[type="email"]', {timeout: 30000});
    await page.type('input[type="email"]', user.email);
    await page.type('input[type="password"]', PASSWORD);
    await Promise.all([page.waitForFunction(() => !location.pathname.startsWith('/login'), {timeout: 30000}).catch(() => null), page.click('button[type="submit"]')]);
    await sleep(1500);
    check('UI login succeeded (left /login)', !new URL(page.url()).pathname.startsWith('/login'), page.url());

    const client = await page.createCDPSession();
    const {cookies} = await client.send('Network.getAllCookies');
    const session = cookies.filter(c => /^isavecloud_(accessToken|refreshToken|sessionId)$/.test(c.name));
    check('session cookies are HttpOnly + SameSite=Lax (+Secure in production)', session.length >= 2 && session.every(c => c.httpOnly && c.sameSite === 'Lax' && c.secure), session.map(c => `${c.name}:${c.httpOnly}/${c.sameSite}/${c.secure}`).join(' '));
    const visible = await page.evaluate(() => document.cookie);
    check('page JavaScript cannot read the session cookies', !/isavecloud_/.test(visible), JSON.stringify(visible));
    check('no tokens in localStorage/sessionStorage', await page.evaluate(() => !/eyJ|refresh/i.test(JSON.stringify({...localStorage}) + JSON.stringify({...sessionStorage}))));

    await page.evaluate(() => { window.__r = []; });
    await expireStepUp(user.id);
    calls.length = 0;
    const destructive = () => page.evaluate(async () => {
      const response = await fetch('/api/account', {method: 'DELETE', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({confirmation: 'nope'})});
      return {status: response.status, body: await response.json().catch(() => null)};
    });
    let pendingResult = destructive();
    await page.waitForSelector('[role="dialog"]', {timeout: 15000});
    check('step-up dialog appears after the server refuses with STEP_UP_REQUIRED', true);
    check('the refused request was not retried before the user confirmed', calls.filter(c => c.method === 'DELETE' && c.path === '/api/account').length === 1);
    check('dialog asks for a password only (no authenticator field) on a non-MFA account', (await page.$('input[autocomplete="one-time-code"]')) === null);

    await page.type('input[type="password"]', 'wrong-password-123!');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="alert"]', {timeout: 15000});
    check('wrong password shows an error and the dialog stays open', (await page.$('[role="dialog"]')) !== null);
    check('the destructive request was still not replayed', calls.filter(c => c.method === 'DELETE' && c.path === '/api/account').length === 1);

    await page.$eval('input[type="password"]', el => { el.value = ''; });
    await page.type('input[type="password"]', PASSWORD);
    await page.keyboard.press('Enter');
    const finished = await pendingResult;
    check('correct password: the original request is retried exactly once and reaches the handler (400 = guard passed)', finished.status === 400 && calls.filter(c => c.method === 'DELETE' && c.path === '/api/account').length === 2, JSON.stringify(finished));
    await sleep(300);
    check('dialog closed afterwards', (await page.$('[role="dialog"]')) === null);
    check('account untouched', await alive(user.id));

    // cancel path
    await expireStepUp(user.id);
    calls.length = 0;
    pendingResult = destructive();
    await page.waitForSelector('[role="dialog"]', {timeout: 15000});
    const cancelButton = (await page.$$('[role="dialog"] button')).find(Boolean);
    await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].find(b => /cancel/i.test(b.textContent)).click());
    const cancelled = await pendingResult;
    check('cancel: the user gets the refusal, nothing is retried, no reauthentication call', cancelled.status === 403 && calls.filter(c => c.method === 'DELETE').length === 1 && !calls.some(c => c.path === '/api/auth/reauthenticate'), JSON.stringify({s: cancelled.status, n: calls.length}));
    void cancelButton;

    // concurrent refusals share one dialog
    await expireStepUp(user.id);
    const two = Promise.all([destructive(), destructive()]);
    await page.waitForSelector('[role="dialog"]', {timeout: 15000});
    check('two simultaneous refused requests open ONE dialog', (await page.$$('[role="dialog"]')).length === 1);
    await page.type('input[type="password"]', PASSWORD);
    await page.keyboard.press('Enter');
    const both = await two;
    check('both requests are retried after one confirmation', both.every(r => r.status === 400), JSON.stringify(both.map(r => r.status)));

    // ---------------------------------------------------------------- CSRF from another origin (same site, different origin)
    const evil = await browser.newPage();
    await evil.goto(`http://localhost:${EVIL_PORT}/`);
    await db.query(`UPDATE auth_sessions SET last_step_up_at = NOW() WHERE "userId" = $1`, [user.id]); // even with a FRESH step-up the forged request must fail
    const forged = [];
    evil.on('response', r => { if (r.url().startsWith(WEB)) forged.push({url: new URL(r.url()).pathname, status: r.status()}); });
    // simple cross-origin POST (no preflight) carrying the victim's cookies, as a malicious page would send
    await evil.evaluate(async web => {
      try {
        await fetch(`${web}/api/account/deletion/request`, {method: 'POST', credentials: 'include', mode: 'no-cors', headers: {'Content-Type': 'text/plain'}, body: JSON.stringify({reason: 'forged'})});
      } catch (e) { /* opaque or blocked */ }
    }, WEB);
    await sleep(2000);
    const deletionRows = await db.query(`SELECT count(*)::int c FROM account_deletion_requests WHERE "userId"=$1`, [user.id]).catch(() => ({rows: [{c: 0}]}));
    check('forged cross-origin POST did not schedule an account deletion', deletionRows.rows[0].c === 0 && (await alive(user.id)));
    check('forged request reached the web tier and was rejected (403 CSRF_REJECTED path)', forged.some(f => f.status === 403), JSON.stringify(forged));
    // control: the same request from the real origin is NOT rejected by the CSRF guard
    const control = await page.evaluate(async () => (await fetch('/api/account/deletion/request', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({reason: 'control'})})).status);
    check('control: same request from the real origin passes the CSRF guard (not 403 CSRF)', control !== 403, String(control));
    const evilCookies = await evil.evaluate(() => document.cookie);
    check('evil origin cannot read the victim cookies', !/isavecloud_/.test(evilCookies));
    await evil.close();

    // ---------------------------------------------------------------- scenario 2: MFA account (cookie set directly; sign-in through the UI is scenario 3)
    const mfaUser = await makeUser({mfa: true});
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW() - INTERVAL '1 hour',NOW() - INTERVAL '1 hour')`,
      [sid, mfaUser.id, crypto.randomUUID(), new Date(Date.now() + 86400000)],
    );
    const token = signAccessToken({sub: mfaUser.id, email: mfaUser.email, sid});
    const page2 = await browser.newPage();
    await page2.setCookie({name: 'isavecloud_accessToken', value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax'});
    await page2.goto(`${WEB}/login`, {waitUntil: 'networkidle2'});
    await sleep(1500); // let the step-up fetch wrapper install after hydration
    const destructive2 = () => page2.evaluate(async () => {
      const response = await fetch('/api/account', {method: 'DELETE', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({confirmation: 'nope'})});
      return {status: response.status, body: await response.json().catch(() => null)};
    });
    const mfaCalls = [];
    page2.on('request', r => { const u = new URL(r.url()); if (u.origin === WEB && u.pathname.startsWith('/api/')) mfaCalls.push(`${r.method()} ${u.pathname}`); });
    let pending2 = destructive2();
    await page2.waitForSelector('[role="dialog"]', {timeout: 15000});
    check('MFA account: first refusal opens the dialog', true);
    // the dialog first asks only for the password; the server then says MFA_REQUIRED and the dialog adds the code field
    await page2.type('[role="dialog"] input[type="password"]', PASSWORD);
    await page2.keyboard.press('Enter');
    await page2.waitForSelector('[role="dialog"] input[autocomplete="one-time-code"]', {timeout: 15000}).catch(() => null);
    check('password alone does not complete step-up for an MFA account: the authenticator field appears', (await page2.$('[role="dialog"] input[autocomplete="one-time-code"]')) !== null);
    check('the destructive request has not been retried yet', mfaCalls.filter(c => c === 'DELETE /api/account').length === 1, mfaCalls.join(' | '));
    const stale = await page2.evaluate(() => document.querySelector('[role="alert"]')?.textContent || '');
    void stale;

    // wrong code first
    await page2.$eval('[role="dialog"] input[type="password"]', el => { el.value = ''; });
    await page2.type('[role="dialog"] input[type="password"]', PASSWORD);
    await page2.type('[role="dialog"] input[autocomplete="one-time-code"]', '000000');
    await page2.keyboard.press('Enter');
    await page2.waitForSelector('[role="alert"]', {timeout: 15000});
    check('wrong authenticator code is refused, dialog stays open', (await page2.$('[role="dialog"]')) !== null);

    // a correct code works
    await page2.$eval('[role="dialog"] input[autocomplete="one-time-code"]', el => { el.value = ''; });
    await page2.type('[role="dialog"] input[autocomplete="one-time-code"]', await totpAt(mfaUser.secret));
    await page2.$eval('[role="dialog"] input[type="password"]', el => { el.value = ''; });
    await page2.type('[role="dialog"] input[type="password"]', PASSWORD);
    await page2.keyboard.press('Enter');
    const done2 = await pending2;
    check('MFA account: correct password + code completes step-up and the request is retried (400 = guard passed)', done2.status === 400, JSON.stringify(done2));

    // the same code cannot be used again (replay) -> expire and try the identical code
    await expireStepUp(mfaUser.id);
    const usedCode = await totpAt(mfaUser.secret);
    pending2 = destructive2();
    await page2.waitForSelector('[role="dialog"]', {timeout: 15000});
    await page2.type('[role="dialog"] input[type="password"]', PASSWORD);
    await page2.keyboard.press('Enter');
    await page2.waitForSelector('[role="dialog"] input[autocomplete="one-time-code"]', {timeout: 15000});
    await page2.type('[role="dialog"] input[autocomplete="one-time-code"]', usedCode);
    await page2.$eval('[role="dialog"] input[type="password"]', el => { el.value = ''; });
    await page2.type('[role="dialog"] input[type="password"]', PASSWORD);
    await page2.keyboard.press('Enter');
    await page2.waitForSelector('[role="alert"]', {timeout: 15000});
    const alertText = await page2.evaluate(() => document.querySelector('[role="alert"]').textContent);
    check('a code that was already used is refused in the real browser', /already used|incorrect/i.test(alertText), alertText);
    await page2.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].find(b => /cancel/i.test(b.textContent)).click());
    await pending2;
    check('MFA account untouched', await alive(mfaUser.id));

    // ---------------------------------------------------------------- scenario 3: MFA account signs in through the web login page
    const mfaLogin = await makeUser({mfa: true});
    // a fresh browser context: nothing from the earlier scenarios (cookies) may leak into this one
    const ctx3 = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser);
    const page3 = await ctx3.newPage();
    const loginCalls = [];
    page3.on('request', r => { const u = new URL(r.url()); if (u.origin === WEB && u.pathname.startsWith('/api/auth/')) loginCalls.push(`${r.method()} ${u.pathname}`); });
    await page3.goto(`${WEB}/login`, {waitUntil: 'networkidle2'});
    await page3.waitForSelector('input[type="email"]', {timeout: 30000});
    await page3.type('input[type="email"]', mfaLogin.email);
    await page3.type('input[type="password"]', PASSWORD);
    await page3.click('button[type="submit"]');
    await page3.waitForSelector('input[name="mfa-code"]', {timeout: 30000}).catch(() => null);
    check('MFA login: after the password the page asks for a code instead of signing in', (await page3.$('input[name="mfa-code"]')) !== null);
    check('MFA login: the password field is gone from the page', (await page3.$('input[type="password"]')) === null);
    const before = (await (await page3.createCDPSession()).send('Network.getAllCookies')).cookies.filter(c => /^isavecloud_(accessToken|refreshToken|sessionId)$/.test(c.name));
    check('MFA login: no session cookie exists before the code is verified', before.length === 0, before.map(c => c.name).join(','));
    check('MFA login: still on /login', new URL(page3.url()).pathname.startsWith('/login'));

    await page3.type('input[name="mfa-code"]', '000000');
    await page3.click('form[aria-label="Two-step verification"] button[type="submit"]');
    await page3.waitForFunction(() => /invalid|incorrect|expired|code/i.test(document.querySelector('[role="status"]')?.textContent || ''), {timeout: 20000}).catch(() => null);
    const wrongStatus = await page3.evaluate(() => document.querySelector('[role="status"]')?.textContent || '');
    check('MFA login: a wrong code is refused with a message and no session', /invalid|incorrect|expired/i.test(wrongStatus) && new URL(page3.url()).pathname.startsWith('/login'), wrongStatus);

    await page3.type('input[name="mfa-code"]', await totpAt(mfaLogin.secret));
    await Promise.all([page3.waitForFunction(() => !location.pathname.startsWith('/login'), {timeout: 30000}).catch(() => null), page3.click('form[aria-label="Two-step verification"] button[type="submit"]')]);
    await sleep(1500);
    check('MFA login: the correct code signs in (left /login)', !new URL(page3.url()).pathname.startsWith('/login'), page3.url());
    const after = (await (await page3.createCDPSession()).send('Network.getAllCookies')).cookies.filter(c => /^isavecloud_(accessToken|refreshToken|sessionId)$/.test(c.name));
    check('MFA login: session cookies are HttpOnly + SameSite=Lax', after.length >= 2 && after.every(c => c.httpOnly && c.sameSite === 'Lax'), after.map(c => `${c.name}:${c.httpOnly}/${c.sameSite}`).join(' '));
    check('MFA login: page JavaScript cannot read the session cookies', !/isavecloud_/.test(await page3.evaluate(() => document.cookie)));
    check('MFA login: no token or challenge in local/session storage', await page3.evaluate(() => !/eyJ|refresh|challenge/i.test(JSON.stringify({...localStorage}) + JSON.stringify({...sessionStorage}))));
    check('MFA login: a session row with MFA verified was created', (await db.query(`SELECT count(*)::int c FROM auth_sessions WHERE "userId"=$1 AND mfa_verified_at IS NOT NULL`, [mfaLogin.id])).rows[0].c >= 1);

    // a used code cannot sign in a second browser (replay)
    const ctx4 = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser);
    const page4 = await ctx4.newPage();
    await page4.goto(`${WEB}/login`, {waitUntil: 'networkidle2'});
    await page4.waitForSelector('input[type="email"]', {timeout: 30000});
    await page4.type('input[type="email"]', mfaLogin.email);
    await page4.type('input[type="password"]', PASSWORD);
    await page4.click('button[type="submit"]');
    await page4.waitForSelector('input[name="mfa-code"]', {timeout: 30000});
    await page4.type('input[name="mfa-code"]', await totpAt(mfaLogin.secret)); // same 30 s window as the code just used
    await page4.click('form[aria-label="Two-step verification"] button[type="submit"]');
    await sleep(3000);
    check('MFA login: replaying an already-used code does not sign in', new URL(page4.url()).pathname.startsWith('/login'), page4.url());
  } catch (error) {
    console.log('FAIL  harness error:', error && error.stack ? error.stack.split('\n').slice(0, 4).join(' | ') : String(error));
    results.push(false);
  } finally {
    await browser.close().catch(() => {});
    apiServer.close();
    evilServer.close();
    await db.end().catch(() => {});
    await scratch.drop().catch(() => {});
  }
  const failed = results.filter(r => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
