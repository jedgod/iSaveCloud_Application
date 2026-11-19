'use strict';
/**
 * RevenueCat server-to-server webhook.
 *
 * Mounted BEFORE any session-authenticated router (see src/index.js) because the provider has no user session.
 * Authentication is a shared secret that RevenueCat sends in the Authorization header (configured in the
 * RevenueCat dashboard as the webhook "Authorization header value"). It is compared in constant time and the
 * endpoint refuses to operate when no secret is configured.
 *
 * The event body is only a trigger. Entitlements come from RevenueCat's subscriber API (see lib/billing-reconcile.js).
 */
const crypto = require('crypto');
const {Router} = require('express');
const {pool} = require('../db');
const {revenueCatService} = require('../services/revenuecat.service');
const {
  InvalidEventError,
  ProviderUnavailableError,
  processRevenueCatEvent,
} = require('../lib/billing-reconcile');

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function isAuthorized(req, secret) {
  if (!secret) return false;
  const supplied = String(req.headers.authorization || '');
  // Hash both sides so lengths always match for timingSafeEqual.
  return crypto.timingSafeEqual(digest(supplied), digest(`Bearer ${secret}`));
}

function createRevenueCatWebhookRouter({
  db = pool,
  provider = revenueCatService,
  getSecret = () => process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN,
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

    const event = req.body && typeof req.body === 'object' ? req.body.event : null;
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
      console.error('RevenueCat webhook processing failed:', error?.message || error);
      return res.status(503).json({error: 'Retry later'});
    }
  };

  router.post(['/billing/revenuecat/webhook', '/webhooks/revenuecat'], handler);
  return router;
}

module.exports = {createRevenueCatWebhookRouter, isAuthorized};
