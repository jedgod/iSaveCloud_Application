jest.mock('../src/db', () => ({pool: {query: jest.fn()}}));
jest.mock('../src/middleware/auth', () => ({
  requireAuth: (_req, res) => res.sendStatus(401),
}));
const express = require('express');
const request = require('supertest');
const {createAdminRouter} = require('../src/routes/admin');

function appFor(role, query) {
  const app = express();
  app.use(
    createAdminRouter({query}, (req, _res, next) => {
      req.user = {role, name: 'Test Admin'};
      next();
    }),
  );
  return app;
}

test.each(['USER', 'STAFF', '', 'admin-fake'])(
  'denies %s before accessing monitoring data',
  async role => {
    const query = jest.fn();
    await request(appFor(role, query)).get('/admin/overview').expect(403);
    expect(query).not.toHaveBeenCalled();
  },
);

test.each(['admin', 'SUPER_ADMIN', 'DATABASE_ADMIN'])(
  'allows %s and prevents caching',
  async role => {
    const query = jest
      .fn()
      .mockResolvedValue({rows: [{count: 3, bytes: '2048'}]});
    const response = await request(appFor(role, query))
      .get('/admin/overview')
      .expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.activeUsers).toBe(3);
    expect(response.body.administrator.role).toBe(role);
    expect(query).toHaveBeenCalledTimes(10);
  },
);

test('keeps unavailable optional telemetry distinct from a zero count', async () => {
  const query = jest
    .fn()
    .mockImplementation(sql =>
      typeof sql === 'string'
        ? Promise.resolve({rows: [{}]})
        : Promise.reject(
            Object.assign(new Error('missing relation'), {code: '42P01'}),
          ),
    );
  const response = await request(appFor('ADMIN', query))
    .get('/admin/overview')
    .expect(200);
  expect(response.body.activeUsers).toBeNull();
  expect(response.body.storageSeries).toBeNull();
  expect(response.body.unavailable).toContain('tickets');
});

test('reports database failure without leaking connection details', async () => {
  const query = jest
    .fn()
    .mockRejectedValue(new Error('secret database hostname'));
  const response = await request(appFor('ADMIN', query))
    .get('/admin/overview')
    .expect(503);
  expect(JSON.stringify(response.body)).not.toContain('secret');
});

test('requires authentication', async () => {
  const app = express();
  app.use(createAdminRouter());
  await request(app).get('/admin/overview').expect(401);
});
