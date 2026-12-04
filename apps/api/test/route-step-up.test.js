// Route-level step-up enforcement. Introspects the real Express routers (no database needed) so that removing the guard
// from a destructive route fails this test, and exercises the guard's fail-closed behavior with a stubbed pool.
jest.mock('../src/db', () => ({pool: {query: jest.fn()}}));

const {pool} = require('../src/db');
const {requireRecentAuthentication} = require('../src/lib/recent-auth');

const PROTECTED = [
  ['../src/routes/backups', 'post', '/backups/restore'],
  ['../src/routes/backups', 'delete', '/backups/:id'],
  ['../src/routes/devices', 'post', '/devices/:deviceId/wipe'],
  ['../src/routes/devices', 'post', '/devices/:deviceId/secure-freeze'],
  ['../src/routes/devices', 'delete', '/devices/:deviceId/remove'],
  ['../src/routes/devices', 'delete', '/devices/:deviceId/delete-permanently'],
  ['../src/routes/devices', 'delete', '/devices/:deviceId'],
  ['../src/routes/secure-files', 'delete', '/secure-files/:id'],
  ['../src/routes/secure-files', 'patch', '/secure-files/:id/share'],
  ['../src/routes/secure-sharing', 'post', '/secure-sharing'],
  ['../src/routes/secure-sharing', 'patch', '/secure-sharing/:id/extend'],
  ['../src/routes/ownership-documents', 'delete', '/ownership-documents/:documentId'],
];

function routeHandlers(router, method, path) {
  const layer = router.stack.find(l => l.route && l.route.path === path && l.route.methods[method]);
  return layer ? layer.route.stack.map(s => s.handle) : null;
}

describe('destructive routes require recent authentication', () => {
  test.each(PROTECTED)('%s %s %s', (modulePath, method, path) => {
    const handlers = routeHandlers(require(modulePath), method, path);
    expect(handlers).not.toBeNull();
    expect(handlers).toContain(requireRecentAuthentication);
    // the guard must run before the handler body
    expect(handlers.indexOf(requireRecentAuthentication)).toBeLessThan(handlers.length - 1);
  });

  test('revoking a share stays available without step-up (it only reduces exposure)', () => {
    const handlers = routeHandlers(require('../src/routes/secure-sharing'), 'patch', '/secure-sharing/:id/revoke');
    expect(handlers).not.toContain(requireRecentAuthentication);
  });
});

describe('requireRecentAuthentication fails closed', () => {
  const call = req =>
    new Promise(resolve => {
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(body) {
          resolve({status: this.statusCode, body});
        },
      };
      requireRecentAuthentication(req, res, error => resolve({next: true, error}));
    });
  const auth = {auth: {sessionId: 's1', userId: 'u1'}};

  beforeEach(() => pool.query.mockReset());

  test('no session', async () => {
    expect((await call({auth: {userId: 'u1'}})).status).toBe(401);
  });
  test('stale step-up is refused with STEP_UP_REQUIRED', async () => {
    pool.query.mockResolvedValue({rows: [{last_step_up_at: new Date(Date.now() - 3600_000)}]});
    const result = await call(auth);
    expect(result.status).toBe(403);
    expect(result.body.code).toBe('STEP_UP_REQUIRED');
  });
  test('missing step-up record or revoked session is refused', async () => {
    pool.query.mockResolvedValue({rows: []});
    expect((await call(auth)).status).toBe(403);
    pool.query.mockResolvedValue({rows: [{last_step_up_at: null}]});
    expect((await call(auth)).status).toBe(403);
  });
  test('recent step-up proceeds', async () => {
    pool.query.mockResolvedValue({rows: [{last_step_up_at: new Date()}]});
    expect(await call(auth)).toEqual({next: true, error: undefined});
  });
  test('MFA account: a recent password step-up is NOT enough, a recent MFA verification is', async () => {
    const recent = new Date();
    const stale = new Date(Date.now() - 3600_000);
    pool.query.mockResolvedValue({rows: [{last_step_up_at: recent, mfa_verified_at: stale, mfa_enabled: true}]});
    const refused = await call(auth);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('MFA_STEP_UP_REQUIRED');
    pool.query.mockResolvedValue({rows: [{last_step_up_at: recent, mfa_verified_at: null, mfa_enabled: true}]});
    expect((await call(auth)).status).toBe(403);
    pool.query.mockResolvedValue({rows: [{last_step_up_at: stale, mfa_verified_at: recent, mfa_enabled: true}]});
    expect(await call(auth)).toEqual({next: true, error: undefined});
  });
  test('a database failure does not allow the action', async () => {
    pool.query.mockRejectedValue(new Error('db down'));
    const result = await call(auth);
    expect(result.next).toBe(true);
    expect(result.error).toBeInstanceOf(Error); // forwarded to the error boundary, never to the handler
  });
});
