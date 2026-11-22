const express = require('express');
const request = require('supertest');
const {structuredLog, enabled, levelFor} = require('../src/middleware/structured-log');

function appWith(env, lines) {
  const app = express();
  app.use((req, _res, next) => { req.id = 'req-1'; next(); });
  app.use(structuredLog({env, write: line => lines.push(JSON.parse(line))}));
  app.get('/items/:id', (req, res) => { req.auth = {userId: 'u-9'}; res.json({ok: true}); });
  app.get('/denied', (_req, res) => res.status(403).json({}));
  app.get('/boom', (_req, res) => res.status(500).json({}));
  return app;
}

describe('structured request log', () => {
  test('is off by default outside production and on with LOG_FORMAT=json or production', () => {
    expect(enabled({})).toBe(false);
    expect(enabled({LOG_FORMAT: 'json'})).toBe(true);
    expect(enabled({NODE_ENV: 'production'})).toBe(true);
    expect(enabled({NODE_ENV: 'production', LOG_FORMAT: 'off'})).toBe(false);
  });

  test('writes one JSON line with the route template, never the query string, headers or body', async () => {
    const lines = [];
    await request(appWith({LOG_FORMAT: 'json'}, lines)).get('/items/123?token=SECRET&email=a@b.c').set('Authorization', 'Bearer SECRET-TOKEN').set('Cookie', 'isc_rt=SECRET');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({event: 'http_request', level: 'info', requestId: 'req-1', method: 'GET', route: '/items/:id', status: 200});
    expect(typeof lines[0].durationMs).toBe('number');
    const text = JSON.stringify(lines[0]);
    expect(text).not.toMatch(/SECRET|a@b\.c|token=/);
  });

  test('security-relevant statuses and server errors get their own level', async () => {
    const lines = [];
    const app = appWith({LOG_FORMAT: 'json'}, lines);
    await request(app).get('/denied');
    await request(app).get('/boom');
    await request(app).get('/no/such/path/<script>');
    expect(lines[0]).toMatchObject({level: 'warn', securityEvent: 'forbidden', status: 403});
    expect(lines[1]).toMatchObject({level: 'error', status: 500});
    expect(lines[2].route).toBe('(unmatched)'); // attacker-chosen URL never reaches the index
    expect(JSON.stringify(lines[2])).not.toMatch(/script/);
  });

  test('a failing log writer never breaks the request', async () => {
    const app = express();
    app.use(structuredLog({env: {LOG_FORMAT: 'json'}, write: () => { throw new Error('disk full'); }}));
    app.get('/x', (_req, res) => res.json({ok: true}));
    expect((await request(app).get('/x')).status).toBe(200);
  });

  test('levelFor', () => {
    expect([200, 404, 401, 429, 503].map(levelFor)).toEqual(['info', 'info', 'warn', 'warn', 'error']);
  });
});
