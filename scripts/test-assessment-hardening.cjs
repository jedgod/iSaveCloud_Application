const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const apiRequire = createRequire(path.resolve(__dirname, '../apps/api/package.json'));
const express = apiRequire('express');
const request = apiRequire('supertest');
const {rotateRefreshSession} = require('../apps/api/src/services/refresh-session');
const {linkRegistrationEvidence} = require('../apps/api/src/services/registration-evidence');
const {createCommandPolicy} = require('../apps/api/src/security/command-policy');
const {evaluate} = require('../apps/api/src/r7/policy.cjs');
const {productionConfigProblems} = require('../apps/api/src/security/production-config');
const {permissionForPath, hasPermission} = require('../apps/api/src/security/operations-permissions');
const {createSharedRateLimiter} = require('../apps/api/src/security/shared-rate-limit');
const {platformFor, freshTimestamp, policyResponse, createFormatProtectionRouter} = require('../apps/api/src/routes/format-policy-v2');
const now = Date.now();
const device = {device_id: 'd1', owner_id: 'u1', state: 'verified', r6_key_id: 'k1', attested_at: new Date(now), last_verified_at: new Date(now), risk_score: 0};

test('QR reference excludes secrets/raw identifiers and never upgrades pending status', () => {
  const ts = require('typescript');
  const source = fs.readFileSync(path.resolve(__dirname, '../apps/web/lib/registration-reference.ts'), 'utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS}});
  const mod = {exports: {}};
  new Function('exports', outputText)(mod.exports);
  const ref = JSON.parse(mod.exports.createRegistrationReference({uniqueDeviceId: 'd1', registrationStatus: 'UNDER_REVIEW', trustStatus: 'pending', secretCode: 'secret', imei: 'raw', serial: 'raw'}));
  assert.deepEqual(ref, {type: 'iSaveCloud registration reference', deviceId: 'd1', registrationStatus: 'UNDER_REVIEW', trustStatus: 'pending'});
});

test('refresh serializes concurrent old-token submissions and commits replay revocation', async () => {
  const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
  const row = {id: 's1', userId: 'u1', refresh_token_hash: hashToken('old'), refresh_token_family_id: 'f1', expires_at: new Date(now + 60000)};
  let tail = Promise.resolve(), minted = 0;
  const pool = {async connect() {
    let unlock;
    return {release() {}, async query(sql, params) {
      if (sql.includes('FROM auth_sessions')) {
        const prior = tail; tail = new Promise(resolve => { unlock = resolve; }); await prior;
        return {rows: [{...row}]};
      }
      if (sql.includes('FROM users')) return {rows: [{id: 'u1', email: 'u@example.test'}]};
      if (sql.includes('refresh_token_hash=$1')) row.refresh_token_hash = params[0];
      if (sql.includes('revoked_at=NOW()')) row.revoked_at = new Date();
      if (sql === 'COMMIT' || sql === 'ROLLBACK') { unlock?.(); unlock = undefined; }
      return {rows: []};
    }};
  }};
  const issue = () => rotateRefreshSession(pool, {sessionId: 's1', refreshToken: 'old', hashToken, createToken: () => `new-${++minted}`});
  const results = await Promise.all([issue(), issue()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
  assert.equal(minted, 1);
  assert.ok(row.revoked_at);
});

test('registration evidence must contain durable, account-scoped uploads of distinct document types', async () => {
  let updated = false;
  const rows = [{id: 'p', uploadKind: 'profile-photo'}, {id: 'a', uploadKind: 'id-document', documentType: 'Passport'}, {id: 'b', uploadKind: 'id-document', documentType: 'School ID'}];
  const db = {async query(sql, params) { assert.equal(params[1] === 'code' || params[1] === 'u1', true); if (sql.startsWith('UPDATE')) updated = true; return {rows}; }};
  assert.equal(await linkRegistrationEvidence(db, {userId: 'u1', deviceId: 'd1', code: 'code', uploadIds: ['p', 'a', 'b']}), 3);
  assert.equal(updated, true);
  rows[2].documentType = 'Passport';
  await assert.rejects(linkRegistrationEvidence(db, {userId: 'u1', deviceId: 'd1', code: 'code', uploadIds: ['p', 'a', 'b']}), {code: 'EVIDENCE_INCOMPLETE'});
  rows[2].documentType = 'School ID'; rows[0].deviceId = 'other';
  await assert.rejects(linkRegistrationEvidence(db, {userId: 'u1', deviceId: 'd1', code: 'code', uploadIds: ['p', 'a', 'b']}), {code: 'EVIDENCE_INCOMPLETE'});
});

test('both command aliases reject disputes, stale attestation and password-only step-up before dispatch', async () => {
  let disputed = false, mfa = true, trust = {...device}, issued = 0;
  const db = {async query(sql) {
    if (sql.startsWith('SELECT 1 FROM devices')) return {rowCount: 1, rows: [{}]};
    if (sql.startsWith('INSERT INTO device_audit_logs')) return {rowCount: 1, rows: []};
    if (sql.includes('auth_sessions')) return {rows: [{last_step_up_at: new Date(now), mfa_verified_at: mfa ? new Date(now) : null}]};
    if (sql.includes('device_trust')) return {rows: [trust]};
    if (sql.includes('device_ownership_disputes')) return {rowCount: disputed ? 1 : 0};
    throw new Error('Unexpected query');
  }};
  const auth = (req, _res, next) => {req.auth = {userId: 'u1', sessionId: 's1'}; req.user = {id: 'u1'}; next();};
  const app = express(); app.use(express.json());
  app.use(['/api/v1', '/api'], createCommandPolicy({pool: db, requireAuth: auth, ensureDisputes: async () => {}}));
  app.post(['/api/v1/devices/d1/commands', '/api/devices/d1/commands'], (_req, res) => {issued++; res.sendStatus(202);});
  for (const prefix of ['/api', '/api/v1']) {
    mfa = false;
    assert.equal((await request(app).post(`${prefix}/devices/d1/commands`).send({commandType: 'REMOTE_LOCK'})).body.code, 'MFA_STEP_UP_REQUIRED');
    mfa = true; disputed = true;
    assert.equal((await request(app).post(`${prefix}/devices/d1/commands`).send({commandType: 'LOST_MODE'})).body.code, 'OWNERSHIP_DISPUTED');
    disputed = false; trust.last_verified_at = new Date(now - 86400001);
    assert.equal((await request(app).post(`${prefix}/devices/d1/commands`).send({commandType: 'REMOTE_LOCATE'})).body.code, 'ATTESTATION_STALE');
    trust.last_verified_at = new Date(now);
    assert.equal((await request(app).post(`${prefix}/devices/d1/commands`).send({commandType: 'REMOTE_LOCK'})).status, 202);
  }
  assert.equal(issued, 2);
});

test('invalid or future trust/step-up timestamps cannot authorize sensitive actions', () => {
  const run = (d, stepUp) => evaluate({actor: {id: 'u1'}, device: d, action: 'LOCK_DEVICE', stepUp, now});
  assert.equal(run({...device, last_verified_at: 'invalid'}, {verifiedAt: new Date(now), method: 'mfa'}).code, 'ATTESTATION_STALE');
  assert.equal(run(device, {verifiedAt: new Date(now+1), method: 'mfa'}).code, 'MFA_STEP_UP_REQUIRED');
  assert.equal(run(device, {verifiedAt: 'invalid', method: 'mfa'}).code, 'MFA_STEP_UP_REQUIRED');
});

test('production refuses unsafe boot config and development remains usable', () => {
  assert.deepEqual(productionConfigProblems({NODE_ENV: 'development'}), []);
  const problems = productionConfigProblems({NODE_ENV: 'production', ENABLE_DEMO_AUTH: 'true', JWT_SECRET: 'short'});
  assert.ok(problems.some(p => p.includes('JWT_SECRET')));
  assert.ok(problems.some(p => p.includes('ENABLE_DEMO_AUTH')));
  assert.ok(problems.some(p => p.includes('R6_AGENT_SIGNING')));
});

test('department permissions deny cross-department staff access without a grant', async () => {
  const db = {query: async () => ({rows: [{permissions: ['storage']}]})};
  const staff = {user: {role: 'STAFF', id: 'u1'}};
  assert.equal(await hasPermission(db, staff, permissionForPath('/operations/billing-overview')), false);
  assert.equal(await hasPermission(db, staff, permissionForPath('/operations/storage-overview')), true);
  assert.equal(await hasPermission(db, staff, 'support'), true);
  assert.equal(await hasPermission(db, {user: {role: 'USER'}}, 'support'), false);
});

test('shared rate limiting normalizes API aliases and fails closed on store failure', async () => {
  const counts = new Map(); let broken = false;
  const db = {async query(_sql, [key]) {if (broken) throw new Error('unavailable'); const count = (counts.get(key) || 0)+1; counts.set(key, count); return {rows: [{count}]};}};
  const app = express(); app.use(createSharedRateLimiter({pool: db, windowMs: 60000, max: 1, keyFn: () => 'ip'}));
  app.post(['/api/auth/login', '/api/v1/auth/login'], (_req, res) => res.sendStatus(200));
  assert.equal((await request(app).post('/api/auth/login')).status, 200);
  assert.equal((await request(app).post('/api/v1/auth/login')).status, 429);
  broken = true;
  assert.equal((await request(app).post('/api/auth/login')).status, 503);
});

test('managed policy refuses unsigned reports and never treats historical HMAC acknowledgements as OS evidence', async () => {
  const app = express(); app.use(express.json()); app.use(createFormatProtectionRouter());
  assert.equal((await request(app).post('/device-agent/policies/p1/acknowledge').send({timestamp: new Date().toISOString()})).status, 401);
  assert.equal(platformFor({os_family: 'Windows'}), 'unsupported');
  assert.equal(platformFor({os_family: 'Android'}), 'android');
  assert.equal(freshTimestamp('invalid'), false);
  assert.equal(policyResponse({id: 'd1', os_family: 'Android'}, {status: 'active', verified_at: new Date()}).serverVerified, false);
});
