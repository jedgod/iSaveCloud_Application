'use strict';

const express = require('express');
const request = require('supertest');
const {createAdminWorkspaceRouter} = require('../src/routes/admin-workspace');

function fixture() {
  const client = {query: jest.fn().mockResolvedValue({rows: [], rowCount: 0}), release: jest.fn()};
  const database = {connect: jest.fn().mockResolvedValue(client), query: jest.fn()};
  const authenticate = (req, _res, next) => { req.user = {id: 'admin-test', role: req.headers['x-role'] || 'ADMIN'}; next(); };
  const app = express();
  app.use(express.json());
  app.use(createAdminWorkspaceRouter(database, authenticate));
  return {app, database, client};
}

test('rejects non-administrators before database access', async () => {
  const {app, database} = fixture();
  await request(app).get('/admin/workspace/overview').set('x-role', 'STAFF').expect(403);
  expect(database.connect).not.toHaveBeenCalled();
});

test('rejects unsupported workflow triggers', async () => {
  const {app, client} = fixture();
  await request(app).post('/admin/workspace/workflows').send({name: 'Invalid workflow', triggerType: 'ARBITRARY_TRIGGER', actions: [{type: 'NOTIFY_USER'}]}).expect(400);
  expect(client.release).toHaveBeenCalled();
});

test('rejects unrecognized or unsafe workflow actions', async () => {
  const {app} = fixture();
  await request(app).post('/admin/workspace/workflows').send({name: 'Invalid action', triggerType: 'USER_CREATED', actions: [{type: 'DELETE_DATABASE'}]}).expect(400);
});

test('does not gate or intercept routes outside /admin/workspace', async () => {
  const {app, database} = fixture();
  app.get('/me/entitlements', (_req, res) => res.json({ok: true}));
  await request(app).get('/me/entitlements').set('x-role', 'user').expect(200);
  expect(database.connect).not.toHaveBeenCalled();
});
