'use strict';
/**
 * RevenueCat server-to-server webhook.
 *
 * Mounted BEFORE the global JSON parser and before any session-authenticated router (see src/index.js): the provider has no user
 * session, and HMAC verification needs the exact bytes RevenueCat sent, so this route reads its own raw body.
 *
 * Defence in depth, all fail-closed:
 *   1. Authorization header: a shared secret (REVENUECAT_WEBHOOK_AUTH_TOKEN) compared in constant time. The endpoint refuses to
 *      operate when it is not configured.
 *   2. HMAC signature (REVENUECAT_WEBHOOK_HMAC_SECRET): RevenueCat signs `<t>.<raw body>` with HMAC-SHA256 and sends
 *      `X-RevenueCat-Webhook-Signature: t=<timestamp>,v1=<hex>`. Verified over the raw body in constant time, within a 5 minute
 *      window (replay protection for the delivery itself). Required in production (REVENUECAT_WEBHOOK_REQUIRE_HMAC defaults to true
 *      there); if it is required but no secret is configured the endpoint answers 503 and changes nothing.
 *   3. Environment isolation: only events from the expected RevenueCat environment (PRODUCTION in production, SANDBOX otherwise)
 *      are processed; the other environment is acknowledged and ignored, so sandbox purchases can never grant production access.
 *   4. The event body is only a trigger. Entitlements come from RevenueCat's subscriber API (lib/billing-reconcile.js), and event ids
 *      are processed once (duplicates and replays change nothing).
 */
const crypto = require('crypto');
const express = require('express');
const {Router} = express;
const {pool} = require('../db');
const {revenueCatService} = require('../services/revenuecat.service');
const {
  InvalidEventError,
  ProviderUnavailableError,
  processRevenueCatEvent,
} = require('../lib/billing-reconcile');

const SIGNATURE_HEADER = 'x-revenuecat-webhook-signature';
const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function isAuthorized(req, secret) {
  if (!secret) return false;
  const supplied = String(req.headers.authorization || '');
  // Hash both sides so lengths always match for timingSafeEqual.
  return crypto.timingSafeEqual(digest(supplied), digest(`Bearer ${secret}`));
}

/** Parses `t=<timestamp>,v1=<hex>[,v1=<hex>]` (several v1 values may be present while a secret is being rotated). */
function parseSignatureHeader(value) {
  const parts = String(value || '').split(',').map(part => part.trim());
  let timestamp = null;
  const signatures = [];
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq < 1) continue;
    const key = part.slice(0, eq);
    const val = part.slice(eq + 1);
    if (key === 't' && /^\d{9,16}$/.test(val)) timestamp = val;
    if (key === 'v1' && /^[0-9a-fA-F]{64}$/.test(val)) signatures.push(val.toLowerCase());
  }
  return {timestamp, signatures};
}

function timestampSeconds(raw) {
  const n = Number(raw);
  return n > 1e12 ? n / 1000 : n; // tolerate either seconds or milliseconds
}

/**
 * @returns {boolean} true only when the raw body was signed with `secret`, in constant time, within the tolerance window
 */
function verifyHmacSignature({rawBody, header, secret, now = Date.now(), toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS}) {
  if (!secret || !Buffer.isBuffer(rawBody) || !header) return false;
  const {timestamp, signatures} = parseSignatureHeader(header);
  if (!timestamp || !signatures.length) return false;
  if (Math.abs(now / 1000 - timestampSeconds(timestamp)) > toleranceSeconds) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  return signatures.some(sig => {
    const supplied = Buffer.from(sig, 'hex');
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  });
}

function defaultRequireHmac() {
  const configured = String(process.env.REVENUECAT_WEBHOOK_REQUIRE_HMAC || '').toLowerCase();
  if (configured === 'true') return true;
  if (configured === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

function defaultExpectedEnvironment() {
  const configured = String(process.env.REVENUECAT_EXPECTED_ENVIRONMENT || '').toUpperCase();
  if (configured === 'PRODUCTION' || configured === 'SANDBOX') return configured;
  return process.env.NODE_ENV === 'production' ? 'PRODUCTION' : 'SANDBOX';
}

function createRevenueCatWebhookRouter({
  db = pool,
  provider = revenueCatService,
  getSecret = () => process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN,
  getHmacSecret = () => process.env.REVENUECAT_WEBHOOK_HMAC_SECRET,
  getRequireHmac = defaultRequireHmac,
  getExpectedEnvironment = defaultExpectedEnvironment,
  now = () => Date.now(),
} = {}) {
  const router = Router();

  const handler = async (req, res) => {
    const secret = getSecret();
    if (!secret) {
      console.error('RevenueCat webhook rejected: REVENUECAT_WEBHOOK_AUTH_TOKEN is not configured.');
      return res.status(503).json({error: 'Webhook is not configured'});
    }
    if (!isAuthorized(req, secret)) {
      return res.status(401).json({error: 'Unauthorized'});
    }

    const hmacSecret = getHmacSecret();
    const rawBody = Buffer.isBuffer(req.body) ? req.body : null;
    if (getRequireHmac() && !hmacSecret) {
      console.error('RevenueCat webhook rejected: HMAC verification is required but REVENUECAT_WEBHOOK_HMAC_SECRET is not configured.');
      return res.status(503).json({error: 'Webhook is not configured'});
    }
    if (hmacSecret && !verifyHmacSignature({rawBody, header: req.headers[SIGNATURE_HEADER], secret: hmacSecret, now: now()})) {
      return res.status(401).json({error: 'Unauthorized'});
    }

    let payload = null;
    if (rawBody) {
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return res.status(400).json({error: 'Invalid event'});
      }
    } else if (req.body && typeof req.body === 'object') {
      payload = req.body; // already parsed upstream (only possible when HMAC is not in force)
    }

    const event = payload && typeof payload === 'object' ? payload.event : null;

    const environment = String(event?.environment || '').toUpperCase();
    if (environment && environment !== getExpectedEnvironment()) {
      // Acknowledged so RevenueCat does not retry, but nothing is processed or changed.
      return res.status(200).json({ok: true, status: 'ignored_environment'});
    }

    try {
      const result = await processRevenueCatEvent({
        pool: db,
        event,
        getSubscriber: userId => provider.getSubscriber(userId),
      });
      return res.status(200).json({ok: true, status: result.status});
    } catch (error) {
      if (error instanceof InvalidEventError) {
        return res.status(400).json({error: 'Invalid event'});
      }
      if (error instanceof ProviderUnavailableError) {
        // 5xx so RevenueCat retries once provider verification is possible. Nothing was changed.
        return res.status(503).json({error: 'Retry later'});
      }
      console.error('RevenueCat webhook processing failed: provider or database error (details withheld).');
      return res.status(503).json({error: 'Retry later'});
    }
  };

  router.post(['/billing/revenuecat/webhook', '/webhooks/revenuecat'], express.raw({type: () => true, limit: '256kb'}), handler);
  return router;
}

module.exports = {SIGNATURE_HEADER, createRevenueCatWebhookRouter, isAuthorized, parseSignatureHeader, verifyHmacSignature};
