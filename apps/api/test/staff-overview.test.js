jest.mock('../src/db', () => ({pool: {query: jest.fn()}}));
jest.mock('../src/middleware/auth', () => ({
  requireAuth: (_req, res) => res.sendStatus(401),
}));
const express = require('express');
const request = require('supertest');
const {createStaffRouter, maskEmail} = require('../src/routes/staff');
function appFor(role, query) {
  const app = express();
  app.use(
    createStaffRouter({query}, (req, _res, next) => {
      req.user = {id: 'staff-1', role, name: 'Support'};
      next();
    }),
  );
  return app;
}
test.each(['USER', 'DATABASE_ADMIN', '', 'STAFF_FAKE'])(
  'blocks %s before reading customer data',
  async role => {
    const query = jest.fn();
    await request(appFor(role, query)).get('/staff/overview').expect(403);
    expect(query).not.toHaveBeenCalled();
  },
);
test.each(['staff', 'ADMIN', 'SUPER_ADMIN'])(
  'permits %s and masks customer email on the server',
  async role => {
    const query = jest
      .fn()
      .mockResolvedValue({
        rows: [
          {
            email: 'private.person@example.com',
            id: 'case-1',
            status: 'OPEN',
            subject: 'Help',
          },
        ],
      });
    const response = await request(appFor(role, query))
      .get('/staff/overview')
      .expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.cases[0].customer).toBe('p***@example.com');
    expect(response.body.cases[0]).not.toHaveProperty('email');
  },
);
test('handles missing support telemetry without inventing zero counts', async () => {
  const query = jest
    .fn()
    .mockImplementation(sql =>
      typeof sql === 'string'
        ? Promise.resolve({rows: [{}]})
        : Promise.reject(Object.assign(new Error('missing'), {code: '42P01'})),
    );
  const response = await request(appFor('STAFF', query))
    .get('/staff/overview')
    .expect(200);
  expect(response.body.stats).toBeNull();
  expect(response.body.cases).toBeNull();
  expect(response.body.unavailable).toContain('cases');
});
test('does not leak database errors', async () => {
  const query = jest.fn().mockRejectedValue(new Error('secret hostname'));
  const response = await request(appFor('STAFF', query))
    .get('/staff/overview')
    .expect(503);
  expect(JSON.stringify(response.body)).not.toContain('secret');
});
test('requires authentication', async () => {
  const app = express();
  app.use(createStaffRouter());
  await request(app).get('/staff/overview').expect(401);
});
test('masks short emails and handles absent accounts', () => {
  expect(maskEmail('a@example.com')).toBe('a***@example.com');
  expect(maskEmail(null)).toBe('Account unavailable');
});
