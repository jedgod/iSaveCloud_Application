'use strict';
/**
 * R7 command delivery wake-up: the signed agent registers its Firebase token (owner taken from the trust record, never the request), and new
 * work for a device (a queued command or a hardening policy) sends a data-only wake-up. The push never carries a command and never fails the request.
 * The R6 signature check is faked (it names the device); queue and hardening modules are mocked; no database or network.
 */
jest.mock('../src/r7/commands.cjs', () => ({enqueue: jest.fn(), pull: jest.fn(), acknowledge: jest.fn()}));
jest.mock('../src/r7/hardening.cjs', () => ({request: jest.fn(), status: jest.fn(), forAgent: jest.fn(), recordReport: jest.fn()}));

const express = require('express');
const request = require('supertest');
const commands = require('../src/r7/commands.cjs');
const hardening = require('../src/r7/hardening.cjs');
const {createR7} = require('../src/r7/router.cjs');

const TOKEN = 'fcm-token_ABC:def.123-' + 'x'.repeat(40);
const flush = () => new Promise((resolve) => setImmediate(resolve));

function build({trust = {owner_id: 'owner-1', state: 'verified'}, push, wakeOutbox} = {}) {
  const pool = {query: jest.fn(async (sql) => (/r7\.device_trust/.test(sql) && trust ? {rowCount: 1, rows: [trust]} : {rowCount: 0, rows: []}))};
  const pass = (_req, _res, next) => next();
  const asDevice = (req, _res, next) => { if (req.headers['x-test-device']) req.verifiedDevice = {deviceId: req.headers['x-test-device'], keyId: 'key-1'}; next(); };
  const asUser = (req, _res, next) => { req.user = {id: 'owner-1'}; req.auth = {userId: 'owner-1'}; next(); };
  const app = express();
  app.use(createR7({pool, requireUser: asUser, requireSignedAgent: asDevice, requireDeviceAgent: asDevice, resolveStepUp: pass, rateLimit: pass, requireStaff: pass, push, wakeOutbox}));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({code: err.code}));
  return {app, pool};
}

const fakePush = (overrides = {}) => ({registerToken: jest.fn(async () => undefined), wakeDevice: jest.fn(async () => 1), enabled: jest.fn(() => true), ...overrides});

beforeEach(() => jest.clearAllMocks());

describe('POST /agent/push-token', () => {
  test('registers the token for the owner on the device trust record', async () => {
    const push = fakePush();
    const {app} = build({push});
    const res = await request(app).post('/agent/push-token').set('x-test-device', 'dev-1').send({token: TOKEN, userId: 'attacker'}).expect(200);
    expect(res.body).toEqual({registered: true, pushEnabled: true});
    expect(push.registerToken).toHaveBeenCalledWith({userId: 'owner-1', deviceId: 'dev-1', token: TOKEN, platform: 'android'});
  });

  test('refuses an unsigned request', async () => {
    const push = fakePush();
    await request(build({push}).app).post('/agent/push-token').send({token: TOKEN}).expect(403);
    expect(push.registerToken).not.toHaveBeenCalled();
  });

  test.each([['too short', 'abc'], ['whitespace', `${TOKEN} x`], ['not a string', 12345], ['missing', undefined]])('refuses a bad token (%s)', async (_label, token) => {
    const push = fakePush();
    const res = await request(build({push}).app).post('/agent/push-token').set('x-test-device', 'dev-1').send({token}).expect(400);
    expect(res.body.code).toBe('BAD_TOKEN');
    expect(push.registerToken).not.toHaveBeenCalled();
  });

  test.each([['revoked', {owner_id: 'owner-1', state: 'revoked'}], ['unknown', null]])('refuses a %s device', async (_label, trust) => {
    const push = fakePush();
    const res = await request(build({push, trust}).app).post('/agent/push-token').set('x-test-device', 'dev-1').send({token: TOKEN}).expect(403);
    expect(res.body.code).toBe('DEVICE_NOT_VERIFIED');
    expect(push.registerToken).not.toHaveBeenCalled();
  });
});

describe('wake-ups for new work', () => {
  test('a newly queued command goes through the durable outbox when it is installed', async () => {
    commands.enqueue.mockResolvedValue({id: 'c1', state: 'pending', wake: 'outbox', expires_at: new Date().toISOString()});
    const push = fakePush(); const wakeOutbox = {kick: jest.fn(), start: jest.fn()};
    await request(build({push, wakeOutbox}).app).post('/devices/dev-1/commands').set('Idempotency-Key', 'k'.repeat(20)).send({action: 'REQUEST_LOCATION'}).expect(202);
    await flush();
    expect(wakeOutbox.kick).toHaveBeenCalledTimes(1);
    expect(push.wakeDevice).not.toHaveBeenCalled();
  });

  test('without the outbox table a newly queued command wakes the device directly, with a reason only', async () => {
    commands.enqueue.mockResolvedValue({id: 'c1', state: 'pending', wake: 'direct', expires_at: new Date().toISOString()});
    const push = fakePush();
    await request(build({push}).app).post('/devices/dev-1/commands').set('Idempotency-Key', 'k'.repeat(20)).send({action: 'REQUEST_LOCATION'}).expect(202);
    await flush();
    expect(push.wakeDevice).toHaveBeenCalledWith('owner-1', 'dev-1', 'COMMAND');
  });

  test('an idempotent replay of a finished command does not wake again', async () => {
    commands.enqueue.mockResolvedValue({id: 'c1', state: 'acknowledged', expires_at: new Date().toISOString()}); // a replay carries no wake
    const push = fakePush();
    await request(build({push}).app).post('/devices/dev-1/commands').set('Idempotency-Key', 'k'.repeat(20)).send({action: 'REQUEST_LOCATION'}).expect(202);
    await flush();
    expect(push.wakeDevice).not.toHaveBeenCalled();
  });

  test('a refused command sends no wake-up', async () => {
    commands.enqueue.mockRejectedValue(Object.assign(new Error('Denied'), {status: 403, code: 'STEP_UP_REQUIRED'}));
    const push = fakePush();
    await request(build({push}).app).post('/devices/dev-1/commands').set('Idempotency-Key', 'k'.repeat(20)).send({action: 'REQUEST_LOCATION'}).expect(403);
    await flush();
    expect(push.wakeDevice).not.toHaveBeenCalled();
  });

  test('a hardening policy change wakes the device', async () => {
    hardening.request.mockResolvedValue({version: 2, restrictions: ['no_factory_reset'], removed: []});
    const push = fakePush();
    const res = await request(build({push}).app).put('/devices/dev-1/hardening').send({restrictions: ['no_factory_reset']}).expect(202);
    await flush();
    expect(res.body.version).toBe(2);
    expect(push.wakeDevice).toHaveBeenCalledWith('owner-1', 'dev-1', 'HARDENING');
  });

  test('a push failure never fails the owner request', async () => {
    commands.enqueue.mockResolvedValue({id: 'c1', state: 'pending', wake: 'direct', expires_at: new Date().toISOString()});
    const push = fakePush({wakeDevice: jest.fn(() => { throw new Error('firebase down'); })});
    await request(build({push}).app).post('/devices/dev-1/commands').set('Idempotency-Key', 'k'.repeat(20)).send({action: 'REQUEST_LOCATION'}).expect(202);
    await flush();
    expect(push.wakeDevice).toHaveBeenCalled();
  });
});
