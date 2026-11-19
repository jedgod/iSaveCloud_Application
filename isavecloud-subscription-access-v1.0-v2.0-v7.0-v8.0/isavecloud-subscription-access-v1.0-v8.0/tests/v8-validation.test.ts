import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { subscriptionRouter } from '../src/v8/router.js';
import { stripeWebhookRouter } from '../src/webhooks.js';
import { CatalogSchema, PlanSchema, catalog } from '../src/v3-catalog.js';
import { features } from '../src/policy.js';

// Regression tests that pin request-validation behavior across Zod major versions.
// A "400" means the schema rejected the input; any other status means it passed validation.

const UUID = '3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f';
const identity = { userId: 'u1', tenantId: 't1', role: 'owner' as const, sessionId: 's1' };
const dbStub: any = {
  organization: { findUnique: async () => ({ suspended: false }) },
  organizationMember: { findUnique: async () => null }, // valid requests stop at 403 MEMBERSHIP_INVALID
  subscription: { findUnique: async () => null },
};
const billing = {
  createCheckout: async () => ({ redirectUrl: 'https://example.test', providerSessionId: 'x' }),
  createPortal: async () => ({ redirectUrl: 'https://example.test' }),
};

let apiServer: Server, hookServer: Server, api = '', hook = '';
const SECRET = 'whsec_test_secret';

beforeAll(async () => {
  const a = express();
  a.use(express.json({ limit: '1mb' }));
  a.use('/api/subscriptions', subscriptionRouter({ db: dbStub, billing, authenticate: (_q, _r, n) => n(), identity: () => identity }));
  apiServer = a.listen(0, '127.0.0.1');
  const h = express();
  h.use('/webhooks', stripeWebhookRouter({} as any, SECRET));
  hookServer = h.listen(0, '127.0.0.1');
  await Promise.all([apiServer, hookServer].map(s => new Promise(r => s.once('listening', r))));
  api = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}/api/subscriptions`;
  hook = `http://127.0.0.1:${(hookServer.address() as AddressInfo).port}/webhooks/stripe`;
});
afterAll(() => { apiServer?.close(); hookServer?.close(); });

const post = (path: string, body: unknown, raw = false) =>
  fetch(api + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ? (body as string) : JSON.stringify(body) });
const nest = (depth: number): unknown => { let o: unknown = 'x'; for (let i = 0; i < depth; i++) o = { a: o }; return o; };

describe('checkout validation', () => {
  it('accepts a valid body (passes schema, stops at membership check)', async () => {
    const r = await post('/checkout', { plan: 'plus', requestId: UUID });
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe('MEMBERSHIP_INVALID');
  });
  it('rejects unknown fields (strict)', async () => expect((await post('/checkout', { plan: 'plus', requestId: UUID, tenantId: 'other' })).status).toBe(400));
  it('rejects prototype-pollution keys', async () => expect((await post('/checkout', '{"plan":"plus","requestId":"' + UUID + '","__proto__":{"role":"owner"}}', true)).status).toBe(400));
  it('rejects the free plan and unknown plans', async () => {
    for (const plan of ['free', 'root', '', 'PLUS']) expect((await post('/checkout', { plan, requestId: UUID })).status).toBe(400);
  });
  it('rejects non-UUID and missing requestId', async () => {
    for (const requestId of ['abc', '', 123, null, [UUID]]) expect((await post('/checkout', { plan: 'plus', requestId })).status).toBe(400);
    expect((await post('/checkout', { plan: 'plus' })).status).toBe(400);
  });
  it('rejects malformed body shapes', async () => {
    for (const body of [[], 'plus', 1, null, [{ plan: 'plus', requestId: UUID }]]) expect((await post('/checkout', body)).status).toBe(400);
  });
  it('rejects oversized arrays and deeply nested objects without crashing', async () => {
    expect((await post('/checkout', { plan: 'plus', requestId: Array.from({ length: 5_000 }, () => UUID) })).status).toBe(400);
    expect((await post('/checkout', { plan: nest(200), requestId: UUID })).status).toBe(400);
    expect((await post('/checkout', { plan: 'plus', requestId: UUID, extra: nest(500) })).status).toBe(400);
  });
});

describe('entitlement query validation', () => {
  const get = (q: string) => fetch(`${api}/entitlements?${q}`);
  const f = features[0];
  it('accepts a valid query', async () => expect((await get(`feature=${f}&period=2026-11`)).status).not.toBe(400));
  it('rejects unknown features, missing and array params', async () => {
    for (const q of ['feature=root.admin&period=p', `feature=${f}`, `period=p`, `feature=${f}&feature=${f}&period=p`, `feature[a]=1&period=p`])
      expect((await get(q)).status).toBe(400);
  });
  it('rejects bad period characters and over-long periods', async () => {
    for (const p of ['a b', 'a/b', "a'--", '', 'x'.repeat(81), encodeURIComponent('é')]) expect((await get(`feature=${f}&period=${p}`)).status).toBe(400);
    expect((await get(`feature=${f}&period=${'x'.repeat(80)}`)).status).not.toBe(400);
  });
  it('does not reject unknown extra query fields (documented non-strict behavior)', async () => expect((await get(`feature=${f}&period=p&extra=1`)).status).not.toBe(400));
});

describe('subscription catalog policy schema', () => {
  it('accepts the shipped catalog', () => expect(CatalogSchema.safeParse(catalog).success).toBe(true));
  it('accepts partial plan maps (current behavior)', () =>
    expect(CatalogSchema.safeParse({ ...catalog, plans: { free: { 'devices.register': 1 } } }).success).toBe(true));
  it('rejects unknown plan keys', () =>
    expect(CatalogSchema.safeParse({ ...catalog, plans: { root: { 'devices.register': 1 } } }).success).toBe(false));
  it('rejects negative, fractional, string and undefined limits; allows null (unlimited)', () => {
    const mk = (v: unknown) => CatalogSchema.safeParse({ ...catalog, plans: { free: { 'devices.register': v } } }).success;
    expect([mk(-1), mk(1.5), mk('1'), mk(undefined), mk(NaN), mk(Infinity)]).toEqual([false, false, false, false, false, false]);
    expect([mk(0), mk(5), mk(null)]).toEqual([true, true, true]);
  });
  it('rejects malformed version and effectiveAt', () => {
    for (const version of ['3.0', 'v3', 'v3.0.1', '']) expect(CatalogSchema.safeParse({ ...catalog, version }).success).toBe(false);
    for (const effectiveAt of ['2026-01-01', 'yesterday', '', 5]) expect(CatalogSchema.safeParse({ ...catalog, effectiveAt }).success).toBe(false);
  });
  it('rejects malformed top-level shapes and deep nesting', () => {
    for (const v of [null, [], 'x', 1, {}, { ...catalog, plans: [] }, { ...catalog, plans: { free: nest(300) } }]) expect(CatalogSchema.safeParse(v).success).toBe(false);
  });
  it('plan enum accepts only the four plans', () => {
    for (const p of ['free', 'plus', 'premium', 'enterprise']) expect(PlanSchema.safeParse(p).success).toBe(true);
    for (const p of ['Free', 'admin', '', null, undefined, 1]) expect(PlanSchema.safeParse(p).success).toBe(false);
  });
});

describe('stripe webhook payload validation (after signature verification)', () => {
  const send = (raw: string, signed = true) => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', SECRET).update(`${ts}.`).update(raw).digest('hex');
    return fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json', ...(signed ? { 'stripe-signature': `t=${ts},v1=${sig}` } : {}) }, body: raw });
  };
  const ok = { id: 'evt_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'cus_1' } } };
  it('rejects unsigned and bad-signature requests', async () => {
    expect((await send(JSON.stringify(ok), false)).status).toBe(400);
    const r = await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}` }, body: JSON.stringify(ok) });
    expect((await r.json()).error).toBe('INVALID_SIGNATURE');
  });
  it('accepts a well-formed signed event past validation (503 = reached reconcile, no DB here)', async () => expect((await send(JSON.stringify(ok))).status).toBe(503));
  it('accepts unknown extra fields (passthrough)', async () => expect((await send(JSON.stringify({ ...ok, livemode: false, extra: nest(50) }))).status).toBe(503));
  it('rejects malformed signed payloads', async () => {
    for (const body of ['not json', '{}', '[]', 'null', '"x"', JSON.stringify({ ...ok, id: 5 }), JSON.stringify({ ...ok, type: null }), JSON.stringify({ id: 'e', type: 't' }),
      JSON.stringify({ ...ok, data: { object: { id: 5 } } }), JSON.stringify({ ...ok, data: { object: { customer: [] } } }), JSON.stringify({ ...ok, data: { object: 'x' } })])
      expect((await send(body)).status).toBe(400);
  });
  it('handles deeply nested and oversized payloads without a server error', async () => {
    const deep = '{"id":"evt_1","type":"t","data":{"object":{"id":"a","deep":' + '{"a":'.repeat(2000) + '1' + '}'.repeat(2000) + '}}}';
    expect([200, 400, 503]).toContain((await send(deep)).status);
    expect((await send(JSON.stringify({ ...ok, pad: 'x'.repeat(300_000) }))).status).toBe(413);
  });
});
