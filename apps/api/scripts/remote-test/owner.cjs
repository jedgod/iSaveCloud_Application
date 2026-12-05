'use strict';
/**
 * Drives the test OWNER through the remote test API's real routes (http://localhost:4112), the way the web client does. No database shortcut.
 * State (email, password, TOTP secret, tokens) is kept in apps/api/.env.remote-test.owner.json (git-ignored). Secrets are never printed.
 *
 *   node scripts/remote-test/owner.cjs setup                     register, verify email, sign in, enroll TOTP MFA
 *   node scripts/remote-test/owner.cjs signin                    password + TOTP sign-in: a fresh session with MFA step-up
 *   node scripts/remote-test/owner.cjs device <name>             create a device record owned by the owner; prints its id
 *   node scripts/remote-test/owner.cjs authorize <deviceId>      owner-issued, single-use agent enrollment code (stored in state, not printed)
 *   node scripts/remote-test/owner.cjs revoke <deviceId>         owner revokes the device's active agent key (needs recent sign-in)
 *   node scripts/remote-test/owner.cjs lock <deviceId> [idemKey]  Protection Center lock request (POST /devices/:id/commands REMOTE_LOCK); reuse idemKey to replay it
 *   node scripts/remote-test/owner.cjs status <commandId>        the owner's live status of an R7 command
 *   node scripts/remote-test/owner.cjs get <path>                any owner GET under /api/v1 (JSON)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadRemoteTestEnv, API } = require('./env.cjs');

loadRemoteTestEnv();
const BASE = `http://localhost:${process.env.PORT || 4112}/api/v1`;
const ORIGIN = 'http://localhost:3811';
// REMOTE_TEST_OWNER selects another test owner (own state file), e.g. one per device while a free-plan owner holds one device.
const STATE = path.join(API, process.env.REMOTE_TEST_OWNER ? `.env.remote-test.owner-${process.env.REMOTE_TEST_OWNER.replace(/[^a-z0-9-]/gi, '')}.json` : '.env.remote-test.owner.json');
const AGENT_PACKAGE = 'com.isavecloud.agent';
const totp = require(path.join(API, 'src/lib/totp.js'));

const load = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {});
const save = (s) => fs.writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });
const SECRET_KEYS = /^(token|accessToken|refreshToken|challengeToken|verificationUrl|otpauthUrl|qrDataUrl|manualKey|authorization|recoveryCodes|password|nonce)$/;
const show = (value) => JSON.stringify(value, (k, v) => (SECRET_KEYS.test(k) ? '<redacted>' : v), 2);

async function call(method, route, { body, token, headers = {} } = {}) {
  const res = await fetch(BASE + route, {
    method, redirect: 'manual',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
  return { status: res.status, body: json };
}
function must(r, ok, what) {
  if (!ok.includes(r.status)) { console.error(`${what} failed: HTTP ${r.status} ${show(r.body)}`); process.exit(1); }
  return r.body;
}

async function signin(state) {
  const first = must(await call('POST', '/auth/login', { body: { email: state.email, password: state.password } }), [200], 'sign-in');
  let session = first;
  if (first.requiresMfa) {
    const code = await totp.generateToken(state.totpSecret);
    session = must(await call('POST', '/auth/mfa/verify', { body: { challengeToken: first.challengeToken, code } }), [200], 'MFA verification');
  }
  state.token = session.accessToken || session.token;
  state.sessionId = session.sessionId;
  state.userId = session.user?.id || state.userId;
  state.signedInAt = new Date().toISOString();
  state.mfaAtSignIn = Boolean(first.requiresMfa);
  save(state);
  return state;
}

const commands = {
  async setup() {
    const state = { email: `owner.${Date.now()}@remote-test.invalid`, password: `Rt-${crypto.randomUUID()}-aA1!` };
    const reg = must(await call('POST', '/auth/register', { body: { email: state.email, password: state.password, fullName: 'Remote Test Owner', dateOfBirth: '1980-01-01',
      acceptTerms: true, acceptPrivacy: true, acceptRecoveryLimitations: true, consentEncryptedStorage: true } }), [201], 'registration');
    const token = new URL(reg.verificationUrl).searchParams.get('token');
    must(await call('GET', `/auth/verify-email?token=${encodeURIComponent(token)}`), [200], 'email verification');
    state.userId = reg.user.id; save(state);
    await signin(state);
    const start = must(await call('POST', '/auth/mfa/enroll/start', { token: state.token, body: { password: state.password } }), [200], 'MFA enrollment start');
    state.totpSecret = String(start.manualKey).replace(/\s+/g, ''); save(state);
    must(await call('POST', '/auth/mfa/enroll/confirm', { token: state.token, body: { code: await totp.generateToken(state.totpSecret) } }), [200], 'MFA enrollment confirm');
    const status = must(await call('GET', '/auth/mfa/status', { token: state.token }), [200], 'MFA status');
    console.log(`Owner ${state.email} (${state.userId}) registered, email verified, TOTP MFA enabled: ${show(status)}`);
  },
  async signin() {
    const state = await signin(load());
    console.log(`Signed in ${state.email}: session ${state.sessionId}, MFA challenge answered: ${state.mfaAtSignIn}`);
  },
  async device(name = 'Remote test emulator') {
    const state = load();
    const out = must(await call('POST', '/devices', { token: state.token, body: { name, type: 'phone', platform: 'android', os: 'android', model: name } }), [200, 201], 'device creation');
    console.log(show(out));
  },
  async authorize(deviceId) {
    const state = load();
    const out = must(await call('POST', '/device-agent/enrollment/authorize', { token: state.token, body: { deviceId, packageName: AGENT_PACKAGE } }), [200], 'enrollment authorization');
    state.lastAuthorization = { deviceId, code: out.authorization, issuedAt: new Date().toISOString(), purpose: out.purpose }; save(state);
    console.log(`Enrollment code issued for ${deviceId} (${out.purpose}, valid ${out.expiresInSeconds}s); stored in the owner state file, not printed.`);
  },
  async revoke(deviceId) {
    const state = load();
    const r = await call('POST', '/device-agent/attestation/revoke', { token: state.token, body: { deviceId } });
    console.log(`HTTP ${r.status} ${show(r.body)}`);
  },
  async lock(deviceId, idempotencyKey = crypto.randomUUID()) {
    const state = load();
    const r = await call('POST', `/devices/${encodeURIComponent(deviceId)}/commands`, { token: state.token, headers: { 'idempotency-key': idempotencyKey }, body: { commandType: 'REMOTE_LOCK' } });
    console.log(`HTTP ${r.status} ${show(r.body)}`);
  },
  async status(commandId) {
    const state = load();
    console.log(show(must(await call('GET', `/r7/commands/${encodeURIComponent(commandId)}`, { token: state.token }), [200], 'status')));
  },
  async get(route) {
    const state = load();
    const r = await call('GET', route, { token: state.token });
    console.log(`HTTP ${r.status} ${show(r.body)}`);
  },
};

const [name, ...args] = process.argv.slice(2);
if (!commands[name]) { console.error(`Usage: owner.cjs ${Object.keys(commands).join('|')} …`); process.exit(2); }
// Exit explicitly: modules loaded through src/ keep handles open that would otherwise hold the process.
commands[name](...args).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
