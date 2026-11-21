const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Load the real apps/web/lib/csrf.ts (no mocks).
const file = path.join(__dirname, '../apps/web/lib/csrf.ts');
const {outputText} = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
});
const mod = {exports: {}};
new Function('module', 'exports', 'process', outputText)(mod, mod.exports, process);
const {checkMutationRequest, buildMutationAllowedOrigins, guardMutation} = mod.exports;

const SELF = 'https://app.isavecloud.test';
const allowed = new Set([SELF, 'https://www.isavecloud.test']);

const req = (overrides = {}) => ({
  method: 'POST',
  origin: null,
  secFetchSite: null,
  hasAuthorizationHeader: false,
  hasSessionCookie: false,
  allowedOrigins: allowed,
  ...overrides,
});
const ok = r => r.ok === true;

test('safe methods are never blocked', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) {
    assert.ok(ok(checkMutationRequest(req({method, origin: 'https://evil.test', hasSessionCookie: true}))));
  }
});

test('Origin present: only allowlisted origins pass, everything else is rejected', () => {
  assert.ok(ok(checkMutationRequest(req({origin: SELF, hasSessionCookie: true}))));
  assert.ok(ok(checkMutationRequest(req({origin: 'https://www.isavecloud.test', hasSessionCookie: true}))));
  for (const origin of ['https://evil.test', 'null', 'https://app.isavecloud.test.evil.test', 'http://app.isavecloud.test', 'https://sub.app.isavecloud.test']) {
    const result = checkMutationRequest(req({origin, hasSessionCookie: true}));
    assert.equal(result.ok, false, origin);
    assert.equal(result.reason, 'origin_not_allowed');
  }
});

test('a cross-site Origin is rejected even when an Authorization header is present with a cookie session', () => {
  assert.equal(checkMutationRequest(req({origin: 'https://evil.test', hasAuthorizationHeader: true, hasSessionCookie: true})).ok, false);
});

test('no Origin but Fetch Metadata present: only same-origin passes', () => {
  assert.ok(ok(checkMutationRequest(req({secFetchSite: 'same-origin', hasSessionCookie: true}))));
  for (const secFetchSite of ['cross-site', 'same-site', 'none']) {
    const result = checkMutationRequest(req({secFetchSite, hasSessionCookie: true}));
    assert.equal(result.ok, false, secFetchSite);
    assert.equal(result.reason, 'fetch_site_not_same_origin');
  }
});

test('no browser signals: cookie-session requests are rejected, explicit-credential and credential-less ones are not', () => {
  const cookieOnly = checkMutationRequest(req({hasSessionCookie: true}));
  assert.equal(cookieOnly.ok, false);
  assert.equal(cookieOnly.reason, 'missing_origin_for_cookie_session');
  // native/mobile or server-to-server client with an explicit bearer token
  assert.ok(ok(checkMutationRequest(req({hasAuthorizationHeader: true}))));
  assert.ok(ok(checkMutationRequest(req({hasAuthorizationHeader: true, hasSessionCookie: false}))));
  // nothing ambient to abuse (e.g. first login)
  assert.ok(ok(checkMutationRequest(req())));
});

test('all state-changing methods are guarded', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal(checkMutationRequest(req({method, origin: 'https://evil.test', hasSessionCookie: true})).ok, false, method);
  }
});

test('allowlist: self + configured origins, localhost only outside production, junk ignored', () => {
  const prod = buildMutationAllowedOrigins('https://app.example.com', {
    NODE_ENV: 'production',
    PUBLIC_WEB_URL: 'https://www.example.com/path?x=1',
    AUTH_ALLOWED_ORIGINS: 'https://a.example.com, not a url ,javascript:alert(1), ftp://files.example.com',
  });
  assert.deepEqual([...prod].sort(), ['https://a.example.com', 'https://app.example.com', 'https://www.example.com']);
  assert.ok(!prod.has('http://localhost:3810'));

  const dev = buildMutationAllowedOrigins('http://localhost:3810', {NODE_ENV: 'development'});
  assert.ok(dev.has('http://localhost:3810') && dev.has('http://127.0.0.1:3810'));
});

test('guardMutation reads headers and cookies from a Next-style request', () => {
  const headers = new Map(Object.entries({origin: 'https://evil.test'}));
  const request = {
    method: 'POST',
    headers: {get: name => headers.get(name.toLowerCase()) ?? null},
    cookies: {get: name => (name === 'isavecloud_accessToken' ? {value: 'x'} : undefined)},
  };
  assert.equal(guardMutation(request, SELF, ['isavecloud_accessToken'], {NODE_ENV: 'production'}).ok, false);
  headers.set('origin', SELF);
  assert.equal(guardMutation(request, SELF, ['isavecloud_accessToken'], {NODE_ENV: 'production'}).ok, true);
  headers.delete('origin');
  assert.equal(guardMutation(request, SELF, ['isavecloud_accessToken'], {NODE_ENV: 'production'}).ok, false);
  headers.set('authorization', 'Bearer t');
  assert.equal(guardMutation(request, SELF, ['isavecloud_accessToken'], {NODE_ENV: 'production'}).ok, true);
});
