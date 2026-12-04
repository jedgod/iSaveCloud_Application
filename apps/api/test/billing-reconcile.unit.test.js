const express = require('express');
const request = require('supertest');
const {
  collectAppUserIds,
  derivePlanFromSubscriber,
} = require('../src/lib/billing-reconcile');
const {createRevenueCatWebhookRouter, isAuthorized} = require('../src/routes/revenuecat-webhook');

const NOW = new Date('2026-11-19T12:00:00Z');
const future = '2027-01-01T00:00:00Z';
const past = '2026-01-01T00:00:00Z';

describe('derivePlanFromSubscriber (authoritative entitlements only)', () => {
  it('returns free with no entitlements, missing or malformed subscriber data', () => {
    for (const subscriber of [null, undefined, {}, {entitlements: null}, {entitlements: 'pro'}, {entitlements: []}]) {
      expect(derivePlanFromSubscriber(subscriber, NOW).plan).toBe('free');
    }
  });

  it('grants the plan for an active entitlement', () => {
    const s = {entitlements: {pro_access: {product_identifier: 'isavecloud_pro_monthly', expires_date: future}}};
    expect(derivePlanFromSubscriber(s, NOW)).toMatchObject({plan: 'pro', productId: 'isavecloud_pro_monthly'});
  });

  it('ignores expired entitlements and unparsable dates (fail closed)', () => {
    expect(derivePlanFromSubscriber({entitlements: {pro_access: {expires_date: past}}}, NOW).plan).toBe('free');
    expect(derivePlanFromSubscriber({entitlements: {pro_access: {expires_date: 'not-a-date'}}}, NOW).plan).toBe('free');
    expect(derivePlanFromSubscriber({entitlements: {pro_access: {expires_date: future, grace_period_expires_date: 'garbage'}}}, NOW).plan).toBe('free');
  });

  it('honours an unexpired grace period after expiry', () => {
    const s = {entitlements: {basic_access: {expires_date: past, grace_period_expires_date: future}}};
    expect(derivePlanFromSubscriber(s, NOW).plan).toBe('basic');
  });

  it('ignores unknown entitlement ids and picks the highest active plan', () => {
    const s = {
      entitlements: {
        root_access: {product_identifier: 'x', expires_date: future},
        basic_access: {expires_date: future},
        enterprise_access: {expires_date: future},
        pro_access: {expires_date: past},
      },
    };
    expect(derivePlanFromSubscriber(s, NOW).plan).toBe('enterprise');
  });

  it('treats a null expiry as non-expiring', () => {
    expect(derivePlanFromSubscriber({entitlements: {basic_access: {expires_date: null}}}, NOW).plan).toBe('basic');
  });
});

describe('collectAppUserIds', () => {
  it('collects valid ids, skips anonymous and malformed ones, sorts for stable lock order', () => {
    const ids = collectAppUserIds({
      app_user_id: 'u-2',
      original_app_user_id: '$RCAnonymousID:abc',
      transferred_from: ['u-1', "u'; DROP TABLE users;--", 42],
      transferred_to: ['u-3'],
    });
    expect(ids).toEqual(['u-1', 'u-2', 'u-3']);
  });
  it('returns nothing for missing or oversized ids', () => {
    expect(collectAppUserIds({})).toEqual([]);
    expect(collectAppUserIds({app_user_id: 'x'.repeat(500)})).toEqual([]);
  });
});

describe('webhook credential check', () => {
  const req = authorization => ({headers: authorization === undefined ? {} : {authorization}});
  it('requires the exact bearer secret', () => {
    expect(isAuthorized(req('Bearer s3cret'), 's3cret')).toBe(true);
    for (const bad of [undefined, '', 'Bearer ', 'Bearer wrong', 's3cret', 'bearer s3cret', 'Bearer s3cret ']) {
      expect(isAuthorized(req(bad), 's3cret')).toBe(false);
    }
  });
  it('never authorizes when no secret is configured', () => {
    for (const secret of [undefined, null, '']) {
      expect(isAuthorized(req('Bearer '), secret)).toBe(false);
      expect(isAuthorized(req('Bearer undefined'), secret)).toBe(false);
    }
  });
});

describe('webhook router authentication (no database reached)', () => {
  function appWith(secret) {
    const db = {connect: () => {throw new Error('database must not be reached before authentication');}};
    const app = express();
    app.use(express.json());
    app.use('/api', createRevenueCatWebhookRouter({db, provider: {getSubscriber: async () => {throw new Error('no');}}, getSecret: () => secret}));
    return app;
  }
  const body = {event: {id: 'evt_1', type: 'INITIAL_PURCHASE', app_user_id: 'victim', product_id: 'isavecloud_enterprise_monthly'}};

  it.each(['/api/billing/revenuecat/webhook', '/api/webhooks/revenuecat'])('rejects unsigned requests on %s', async path => {
    await request(appWith('s3cret')).post(path).send(body).expect(401);
  });
  it('rejects a wrong credential', async () => {
    await request(appWith('s3cret')).post('/api/webhooks/revenuecat').set('Authorization', 'Bearer nope').send(body).expect(401);
  });
  it('fails closed with 503 when no secret is configured, even for a matching-looking header', async () => {
    await request(appWith(undefined)).post('/api/webhooks/revenuecat').set('Authorization', 'Bearer ').send(body).expect(503);
    await request(appWith('')).post('/api/webhooks/revenuecat').send(body).expect(503);
  });
  it('rejects an authorised call with no event as a bad request', async () => {
    await request(appWith('s3cret')).post('/api/webhooks/revenuecat').set('Authorization', 'Bearer s3cret').send({}).expect(400);
  });
});
