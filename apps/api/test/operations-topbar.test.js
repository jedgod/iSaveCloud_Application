jest.mock('../src/db', () => ({pool: {query: jest.fn()}}));
jest.mock('../src/middleware/auth', () => ({
  requireAuth: (_req, res) => res.sendStatus(401),
}));
const express = require('express'),
  request = require('supertest');
const {
  createTopbarRouter,
  environmentOptions,
} = require('../src/routes/operations-topbar');
function appFor(role, query) {
  const app = express();
  app.use(express.json());
  app.use(
    createTopbarRouter({query}, (req, _res, next) => {
      req.user = {
        id: 'operator',
        name: 'Operator',
        role,
        email: 'work@example.invalid',
      };
      req.auth = {sessionId: 'current'};
      next();
    }),
  );
  return app;
}
test('rejects ordinary accounts without reading metadata', async () => {
  const query = jest.fn();
  await request(appFor('USER', query)).get('/operations/topbar').expect(403);
  expect(query).not.toHaveBeenCalled();
});
test('requires authentication', async () => {
  const app = express();
  app.use(createTopbarRouter());
  await request(app).get('/operations/topbar').expect(401);
});
test('returns server identity and separate notification categories', async () => {
  const query = jest
    .fn()
    .mockImplementation(({text}) =>
      Promise.resolve({
        rows: text.includes('kind IN')
          ? [
              {
                id: 'request',
                kind: 'review',
                owner_name: 'Staff',
                payload: {},
                created_at: new Date(),
              },
            ]
          : text.includes("kind='incident'")
          ? [
              {
                id: 'incident',
                payload: {title: 'Investigating sync', note: 'Follow-up'},
                created_at: new Date(),
              },
            ]
          : text.includes('device_audit_logs')
          ? [{id: 'signal', action: 'Security signal', time: new Date()}]
          : [],
      }),
    );
  const response = await request(appFor('ADMIN', query))
    .get('/operations/topbar')
    .expect(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.body.user.email).toBe('work@example.invalid');
  expect(
    new Set(response.body.notifications.map(item => item.category)),
  ).toEqual(new Set(['approval', 'security', 'system']));
  expect(
    response.body.notifications.find(item => item.category === 'approval').href,
  ).toBe('/admin/reviews');
});
test('shows unavailable feeds as notices instead of false healthy counts', async () => {
  const query = jest
    .fn()
    .mockRejectedValue(
      Object.assign(new Error('missing table'), {code: '42P01'}),
    );
  const response = await request(appFor('ADMIN', query))
    .get('/operations/topbar')
    .expect(200);
  expect(
    response.body.notifications.some(item => item.id === 'alerts-unavailable'),
  ).toBe(true);
});
test('staff metadata never queries security audit data', async () => {
  const query = jest.fn().mockResolvedValue({rows: []});
  const response = await request(appFor('STAFF', query))
    .get('/operations/topbar')
    .expect(200);
  expect(response.body.notifications).toEqual([]);
  expect(
    query.mock.calls.some(([sql]) => sql.text.includes('device_audit_logs')),
  ).toBe(false);
});
test('sign out revokes only the authenticated account session', async () => {
  const query = jest.fn().mockResolvedValue({rows: []});
  await request(appFor('ADMIN', query)).post('/operations/logout').expect(200);
  expect(query.mock.calls[0][1]).toEqual(['current', 'operator']);
  expect(query.mock.calls[0][0]).toContain('"userId"::text=$2');
});
test('environment destinations are configured HTTPS origins without credentials', () => {
  const options = environmentOptions({
    NODE_ENV: 'production',
    OPERATIONS_ENVIRONMENT: 'staging',
    OPERATIONS_PRODUCTION_URL: 'https://example.invalid/admin?token=secret',
    OPERATIONS_STAGING_URL: 'https://stage.example.invalid',
    OPERATIONS_SANDBOX_URL: 'https://user:secret@sandbox.example.invalid',
  });
  expect(options[0].url).toBe('https://example.invalid');
  expect(options[1].current).toBe(true);
  expect(options[2].url).toBeNull();
  expect(
    environmentOptions({
      NODE_ENV: 'production',
      OPERATIONS_STAGING_URL: 'http://localhost:3800',
    })[1].url,
  ).toBeNull();
});
