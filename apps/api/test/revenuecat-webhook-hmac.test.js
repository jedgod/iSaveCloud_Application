const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');
const {createRevenueCatWebhookRouter, parseSignatureHeader, verifyHmacSignature} = require('../src/routes/revenuecat-webhook');

const AUTH = 'webhook-auth-credential-for-tests';
const HMAC_SECRET = 'whsec_test_signing_secret_for_tests_only';
const sign = (body, {t = Math.floor(Date.now() / 1000), secret = HMAC_SECRET} = {}) =>
  `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex')}`;

function makeApp({requireHmac = true, hmacSecret = HMAC_SECRET, environment = 'PRODUCTION', authSecret = AUTH} = {}) {
  const touched = [];
  const db = {
    connect: () => {
      touched.push('connect');
      throw new Error('database must not be touched');
    },
  };
  const app = express();
  // like the real app: the webhook router is mounted BEFORE any JSON parser
  app.use('/api', createRevenueCatWebhookRouter({
    db,
    provider: {getSubscriber: () => {
      touched.push('provider');
      throw new Error('provider must not be called');
    }},
    getSecret: () => authSecret,
    getHmacSecret: () => hmacSecret,
    getRequireHmac: () => requireHmac,
    getExpectedEnvironment: () => environment,
  }));
  app.use(express.json());
  return {app, touched};
}

async function post(app, body, headers = {}) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/billing/revenuecat/webhook`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', ...headers},
      body: raw,
    });
    return {status: response.status, body: await response.json().catch(() => null), raw};
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const testEvent = (extra = {}) => JSON.stringify({event: {id: 'evt_hmac_1', type: 'TEST', app_user_id: 'u1', environment: 'PRODUCTION', ...extra}});
const authHeader = {Authorization: `Bearer ${AUTH}`};

describe('RevenueCat webhook: HMAC signature verification', () => {
  test('a correctly signed, authorized, in-window delivery is accepted (TEST events change nothing)', async () => {
    const {app, touched} = makeApp();
    const body = testEvent();
    const result = await post(app, body, {...authHeader, 'X-RevenueCat-Webhook-Signature': sign(body)});
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('ignored');
    expect(touched).toEqual([]);
  });

  test.each([
    ['missing signature header', () => ({})],
    ['signature made with another secret', body => ({'X-RevenueCat-Webhook-Signature': sign(body, {secret: 'someone-elses-secret'})})],
    ['malformed header', () => ({'X-RevenueCat-Webhook-Signature': 'v1=nothex,t=abc'})],
    ['timestamp outside the 5 minute window (replayed delivery)', body => ({'X-RevenueCat-Webhook-Signature': sign(body, {t: Math.floor(Date.now() / 1000) - 3600})})],
    ['timestamp in the far future', body => ({'X-RevenueCat-Webhook-Signature': sign(body, {t: Math.floor(Date.now() / 1000) + 3600})})],
  ])('refused (401), nothing touched: %s', async (_name, headersFor) => {
    const {app, touched} = makeApp();
    const body = testEvent();
    const result = await post(app, body, {...authHeader, ...headersFor(body)});
    expect(result.status).toBe(401);
    expect(touched).toEqual([]);
  });

  test('a body altered after signing is refused, even with a valid-looking header', async () => {
    const {app, touched} = makeApp();
    const signed = testEvent();
    const tampered = testEvent({type: 'INITIAL_PURCHASE', product_id: 'enterprise'});
    const result = await post(app, tampered, {...authHeader, 'X-RevenueCat-Webhook-Signature': sign(signed)});
    expect(result.status).toBe(401);
    expect(touched).toEqual([]);
  });

  test('re-serialized JSON does not verify: the signature covers the exact raw bytes', async () => {
    const {app} = makeApp();
    const raw = '{"event": {"id":"evt_hmac_2","type":"TEST","environment":"PRODUCTION"}}'; // note the space
    const header = sign(raw);
    expect((await post(app, raw, {...authHeader, 'X-RevenueCat-Webhook-Signature': header})).status).toBe(200);
    const reserialized = JSON.stringify(JSON.parse(raw));
    expect((await post(app, reserialized, {...authHeader, 'X-RevenueCat-Webhook-Signature': header})).status).toBe(401);
  });

  test('a valid signature does not replace the Authorization header', async () => {
    const {app, touched} = makeApp();
    const body = testEvent();
    const noAuth = await post(app, body, {'X-RevenueCat-Webhook-Signature': sign(body)});
    expect(noAuth.status).toBe(401);
    const wrongAuth = await post(app, body, {Authorization: 'Bearer wrong', 'X-RevenueCat-Webhook-Signature': sign(body)});
    expect(wrongAuth.status).toBe(401);
    expect(touched).toEqual([]);
  });

  test('fails closed (503) when HMAC is required but no signing secret is configured', async () => {
    const {app, touched} = makeApp({requireHmac: true, hmacSecret: ''});
    const body = testEvent();
    const result = await post(app, body, {...authHeader, 'X-RevenueCat-Webhook-Signature': sign(body)});
    expect(result.status).toBe(503);
    expect(touched).toEqual([]);
  });

  test('a configured signing secret is enforced even when HMAC is not marked required', async () => {
    const {app} = makeApp({requireHmac: false});
    const body = testEvent();
    expect((await post(app, body, authHeader)).status).toBe(401);
    expect((await post(app, body, {...authHeader, 'X-RevenueCat-Webhook-Signature': sign(body)})).status).toBe(200);
  });

  test('during secret rotation any one valid v1 value is accepted', () => {
    const body = Buffer.from(testEvent());
    const t = Math.floor(Date.now() / 1000);
    const good = sign(body.toString(), {t}).split(',')[1];
    const header = `t=${t},v1=${'a'.repeat(64)},${good}`;
    expect(parseSignatureHeader(header).signatures).toHaveLength(2);
    expect(verifyHmacSignature({rawBody: body, header, secret: HMAC_SECRET})).toBe(true);
  });
});

describe('RevenueCat webhook: environment isolation', () => {
  test('sandbox events are acknowledged but never processed by a production deployment', async () => {
    const {app, touched} = makeApp({environment: 'PRODUCTION'});
    const body = JSON.stringify({event: {id: 'evt_sbx_1', type: 'INITIAL_PURCHASE', app_user_id: 'u1', environment: 'SANDBOX', product_id: 'enterprise'}});
    const result = await post(app, body, {...authHeader, 'X-RevenueCat-Webhook-Signature': sign(body)});
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('ignored_environment');
    expect(touched).toEqual([]);
  });

  test('production events are ignored by a sandbox/staging deployment', async () => {
    const {app, touched} = makeApp({environment: 'SANDBOX'});
    const body = JSON.stringify({event: {id: 'evt_prod_1', type: 'INITIAL_PURCHASE', app_user_id: 'u1', environment: 'PRODUCTION'}});
    const result = await post(app, body, {...authHeader, 'X-RevenueCat-Webhook-Signature': sign(body)});
    expect(result.body.status).toBe('ignored_environment');
    expect(touched).toEqual([]);
  });
});
