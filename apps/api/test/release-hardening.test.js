const http = require('node:http');
const express = require('express');
const {Readable, Writable} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {PublicError, errorBoundary, notFound, requestId, sanitizeServerErrors} = require('../src/middleware/error-boundary');
const {createRiskStepUp} = require('../src/security/risk-step-up');
const {byteLimitTransform, multerLimits, requireContentLengthWithin} = require('../src/security/upload-limits');
const {createHealthRouter} = require('../src/routes/health');

const LEAK = /postgres:\/\/|relation "|ECONN|\/var\/app|node_modules|at Object\.|secret-host/i;

function serve(app) {
  return new Promise(resolve => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve({server, base: `http://127.0.0.1:${server.address().port}`}));
  });
}
const closeServer = server => new Promise(resolve => server.close(resolve));

describe('error boundary', () => {
  let ctx;
  beforeAll(async () => {
    const quiet = {error() {}};
    const app = express();
    app.use(requestId);
    app.use(sanitizeServerErrors(quiet));
    app.use(express.json({limit: '1kb'}));
    app.get('/legacy-500', (_req, res) => res.status(500).json({error: 'relation "users" does not exist at /var/app/src/routes/x.js'}));
    app.get('/legacy-503-code', (_req, res) => res.status(503).json({error: 'Secure file storage is unavailable.', code: 'SECURE_FILE_STORAGE_UNAVAILABLE'}));
    app.get('/legacy-400', (_req, res) => res.status(400).json({error: 'Name is required'}));
    app.get('/throws', () => {
      throw new Error('connect ECONNREFUSED postgres://u:p@secret-host:5432/db');
    });
    app.post('/echo', (_req, res) => res.json({ok: true}));
    app.use(notFound);
    app.use(errorBoundary(quiet));
    ctx = await serve(app);
  });
  afterAll(() => closeServer(ctx.server));

  test('raw 500 bodies from route handlers are replaced and carry a request id', async () => {
    const r = await fetch(`${ctx.base}/legacy-500`);
    const text = await r.text();
    expect(r.status).toBe(500);
    expect(text).not.toMatch(LEAK);
    expect(JSON.parse(text)).toMatchObject({error: 'Internal server error', code: 'INTERNAL_ERROR'});
    expect(JSON.parse(text).requestId).toBe(r.headers.get('x-request-id'));
  });
  test('thrown errors never reach the client', async () => {
    const r = await fetch(`${ctx.base}/throws`);
    const text = await r.text();
    expect(r.status).toBe(500);
    expect(text).not.toMatch(LEAK);
  });
  test('explicit coded 5xx and intentional 4xx messages pass through', async () => {
    expect((await (await fetch(`${ctx.base}/legacy-503-code`)).json()).code).toBe('SECURE_FILE_STORAGE_UNAVAILABLE');
    expect((await (await fetch(`${ctx.base}/legacy-400`)).json()).error).toBe('Name is required');
  });
  test('unknown routes return a JSON 404, oversized and malformed bodies map to safe codes', async () => {
    expect((await fetch(`${ctx.base}/nope`)).status).toBe(404);
    const big = await fetch(`${ctx.base}/echo`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({a: 'x'.repeat(5000)})});
    expect(big.status).toBe(413);
    expect((await big.json()).code).toBe('PAYLOAD_TOO_LARGE');
    const bad = await fetch(`${ctx.base}/echo`, {method: 'POST', headers: {'content-type': 'application/json'}, body: '{"a":'});
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toMatch(/Unexpected|JSON at position/);
  });
});

describe('fail-closed risk step-up', () => {
  const run = (deps, auth = {userId: 'u', sessionId: 's'}) => {
    const mw = createRiskStepUp({audit: async () => {}, verifyStepUp: async () => true, assess: async () => ({verdict: 'allow'}), ...deps})('delete-device');
    return new Promise(resolve => mw({auth, ip: '127.0.0.1'}, {}, resolve));
  };
  test.each([
    ['unknown verdict', {assess: async () => ({verdict: 'unknown'})}, 'SERVICE_UNAVAILABLE'],
    ['missing decision', {assess: async () => undefined}, 'SERVICE_UNAVAILABLE'],
    [
      'risk service throws',
      {
        assess: async () => {
          throw new Error('down');
        },
      },
      'SERVICE_UNAVAILABLE',
    ],
    ['deny', {assess: async () => ({verdict: 'deny'})}, 'FORBIDDEN'],
    ['step-up without proof', {assess: async () => ({verdict: 'step_up'}), verifyStepUp: async () => false}, 'STEP_UP_REQUIRED'],
    [
      'audit sink unavailable',
      {
        audit: async () => {
          throw new Error('audit down');
        },
      },
      'SERVICE_UNAVAILABLE',
    ],
  ])('%s denies', async (_name, deps, code) => {
    const err = await run(deps);
    expect(err).toBeInstanceOf(PublicError);
    expect(err.code).toBe(code);
  });
  test('no authenticated session denies; explicit allow proceeds', async () => {
    expect((await run({}, {})).code).toBe('UNAUTHENTICATED');
    expect(await run({})).toBeUndefined();
  });
});

describe('upload limits', () => {
  const sink = () =>
    new Writable({
      write(_c, _e, cb) {
        cb();
      },
    });
  test('stream limit rejects the byte after the cap even without a Content-Length', async () => {
    await expect(pipeline(Readable.from([Buffer.alloc(3), Buffer.alloc(4)]), byteLimitTransform(6), sink())).rejects.toMatchObject({code: 'PAYLOAD_TOO_LARGE'});
    await expect(pipeline(Readable.from([Buffer.alloc(6)]), byteLimitTransform(6), sink())).resolves.toBeUndefined();
  });
  test('Content-Length is checked at the cap and non-numeric headers are rejected', () => {
    const check = value => {
      let result;
      requireContentLengthWithin(100)({headers: {'content-length': value}}, {}, e => {
        result = e;
      });
      return result;
    };
    expect(check('100')).toBeUndefined();
    expect(check('101').code).toBe('PAYLOAD_TOO_LARGE');
    expect(check('abc').code).toBe('PAYLOAD_TOO_LARGE');
    expect(check('-1').code).toBe('PAYLOAD_TOO_LARGE');
  });
  test('multipart limit matches the declared policy', () => expect(multerLimits('backupChunk').fileSize).toBe(8 * 1024 * 1024));
});

describe('health', () => {
  test('liveness never touches the database; readiness reports only ready/not_ready', async () => {
    const calls = [];
    const pool = {
      fail: false,
      hang: false,
      query: async sql => {
        calls.push(sql);
        if (pool.hang) return new Promise(() => {});
        if (pool.fail) throw new Error('password authentication failed for user "x" at secret-host');
        return undefined;
      },
    };
    const app = express();
    app.use(createHealthRouter({pool, timeoutMs: 200}));
    const {server, base} = await serve(app);
    try {
      expect(await (await fetch(`${base}/health/live`)).json()).toEqual({status: 'alive'});
      expect(calls).toHaveLength(0);
      expect(await (await fetch(`${base}/health/ready`)).json()).toEqual({status: 'ready'});
      pool.fail = true;
      const down = await fetch(`${base}/health/ready`);
      expect(down.status).toBe(503);
      const text = await down.text();
      expect(JSON.parse(text)).toEqual({status: 'not_ready'});
      expect(text).not.toMatch(/secret-host|password/);
      pool.fail = false;
      pool.hang = true;
      expect((await fetch(`${base}/health/ready`)).status).toBe(503);
    } finally {
      await closeServer(server);
    }
    const dep = express();
    dep.use(
      createHealthRouter({
        pool: {query: async () => undefined},
        checkDependencies: async () => {
          throw new Error('limiter down');
        },
      }),
    );
    const second = await serve(dep);
    try {
      expect((await fetch(`${second.base}/health/ready`)).status).toBe(503);
    } finally {
      await closeServer(second.server);
    }
  });
});
