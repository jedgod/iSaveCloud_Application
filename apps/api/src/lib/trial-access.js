const { pool } = require('../db');
const { verifyAccessToken } = require('../middleware/auth');

const TRIAL_DAYS = 30;
const TRIAL_PLAN_IDS = new Set(['free', 'trial', 'basic_trial']);
const ACTIVE_PAID_STATUSES = new Set(['active', 'trialing']);
let trialColumnsReady = false;

function addTrialDays(date = new Date()) {
  const next = new Date(date);
  next.setDate(next.getDate() + TRIAL_DAYS);
  return next;
}

function normalizePlanId(planId) {
  const normalized = String(planId || '').toLowerCase();
  if (normalized === 'enterprise') return 'enterprise';
  if (normalized === 'pro' || normalized === 'professional') return 'pro';
  if (normalized === 'basic' || normalized === 'personal') return 'basic';
  return 'free';
}

function readBearerToken(req) {
  const header = String(req?.headers?.authorization || '').trim();
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
}

function getAuthenticatedUserId(req) {
  const token = readBearerToken(req);
  if (!token) return null;

  try {
    const decoded = verifyAccessToken(token);
    return decoded?.sub == null ? null : String(decoded.sub);
  } catch {
    return null;
  }
}

function buildPaymentActivationUrl(planId = 'basic') {
  const webBase = String(
    process.env.PUBLIC_WEB_URL ||
      process.env.WEB_URL ||
      process.env.NEXT_PUBLIC_WEB_URL ||
      'http://localhost:3810',
  ).replace(/\/$/, '');

  return `${webBase}/billing?activatePayment=1&plan=${encodeURIComponent(
    planId,
  )}`;
}

function getTrialStatus(user = {}) {
  const planId = normalizePlanId(user.plan_id || user.plan);
  const subscriptionStatus = String(
    user.subscription_status || 'trialing',
  ).toLowerCase();
  const isPaidPlan = !TRIAL_PLAN_IDS.has(planId);
  const cardOnFile = Boolean(
    user.card_on_file ||
      user.revenuecat_customer_id ||
      (isPaidPlan && ACTIVE_PAID_STATUSES.has(subscriptionStatus)),
  );
  const trialStartedAt = user.trial_started_at || user.trial_start || null;
  const trialExpiresAt = user.trial_expires_at || user.trial_end || null;
  const expiresAtDate = trialExpiresAt ? new Date(trialExpiresAt) : null;
  const now = new Date();
  const expired =
    !isPaidPlan &&
    !cardOnFile &&
    Boolean(expiresAtDate) &&
    expiresAtDate.getTime() <= now.getTime();
  const daysRemaining = expiresAtDate
    ? Math.max(
        0,
        Math.ceil((expiresAtDate.getTime() - now.getTime()) / 86400000),
      )
    : null;

  return {
    trialDays: TRIAL_DAYS,
    trialStartedAt,
    trialExpiresAt,
    daysRemaining,
    expired,
    cardOnFile,
    paymentActivationUrl: buildPaymentActivationUrl('basic'),
  };
}

async function loadTrialUser(userId) {
  if (!trialColumnsReady) {
    await pool
      .query("ALTER TABLE users ADD COLUMN IF NOT EXISTS card_on_file BOOLEAN DEFAULT false")
      .catch(() => {});
    trialColumnsReady = true;
  }

  const result = await pool.query(
    `
      SELECT
        id,
        plan,
        plan_id,
        subscription_status,
        trial_start,
        trial_end,
        trial_started_at,
        trial_expires_at,
        revenuecat_customer_id,
        COALESCE(card_on_file, false) AS card_on_file
      FROM users
      WHERE id::text = $1
      LIMIT 1
    `,
    [String(userId)],
  );
  return result.rows[0] || null;
}

function isBillingOrAccountPath(pathname) {
  return (
    pathname.startsWith('/api/billing') ||
    pathname.startsWith('/api/v1/billing') ||
    pathname.startsWith('/api/me') ||
    pathname.startsWith('/api/v1/me') ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/v1/auth')
  );
}

/**
 * Writes that PRESERVE or COMPLETE safety evidence stay available after a trial/subscription lapses: an expired
 * plan must never strand an owner mid-recovery or stop evidence capture. New cases, new commands and every other
 * write remain blocked. Nothing here deletes data; ownership documents can still be added/confirmed, never removed.
 */
const EVIDENCE_PRESERVING_WRITES = [
  ['POST', /^\/api(?:\/v1)?\/r7\/agent\/[^/]+(?:\/[^/]+)*$/],
  ['PATCH', /^\/api(?:\/v1)?\/recovery\/cases\/[^/]+\/(?:recovered|close)$/],
  ['POST', /^\/api(?:\/v1)?\/recovery\/cases\/[^/]+\/lost-mode\/stop$/],
  ['POST', /^\/api(?:\/v1)?\/recovery\/locations$/],
  ['POST', /^\/api(?:\/v1)?\/device-agent\/[^/]+(?:\/[^/]+)*$/],
  ['POST', /^\/api(?:\/v1)?\/devices\/[^/]+\/ownership-documents$/],
  ['PATCH', /^\/api(?:\/v1)?\/ownership-documents\/[^/]+\/confirm$/],
];

function isEvidencePreservingWrite(method, fullPath) {
  const verb = String(method || '').toUpperCase();
  const path = String(fullPath || '').toLowerCase().replace(/\/+$/, '');
  return EVIDENCE_PRESERVING_WRITES.some(([m, pattern]) => m === verb && pattern.test(path));
}

function enforceActiveTrialForWrites() {
  return async (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return next();
    }

    // req.path is relative to the mount point ('/billing/...' under app.use('/api/v1')), so the exemption must
    // be matched against the full original path or billing/account/auth writes would never be exempt.
    const fullPath = String(req.originalUrl || req.url || '').split('?')[0].toLowerCase();
    if (isBillingOrAccountPath(fullPath) || isEvidencePreservingWrite(req.method, fullPath)) {
      return next();
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return next();
    }

    try {
      const user = await loadTrialUser(userId);
      const trial = getTrialStatus(user || {});

      if (trial.expired) {
        return res.status(402).json({
          error: 'Trial expired',
          message:
            'Your 30-day trial has ended. Add a payment method or upgrade to continue using protected actions.',
          trial,
        });
      }
    } catch {
      // Fail closed: if entitlement state cannot be read, protected writes are denied rather than allowed.
      // Billing/account/auth paths are exempt above, so users can still sign in and recover their subscription.
      return res.status(503).json({
        error: 'Subscription status could not be verified. Please try again shortly.',
        code: 'ENTITLEMENT_CHECK_UNAVAILABLE',
      });
    }

    return next();
  };
}

module.exports = {
  TRIAL_DAYS,
  addTrialDays,
  buildPaymentActivationUrl,
  enforceActiveTrialForWrites,
  getAuthenticatedUserId,
  getTrialStatus,
  isEvidencePreservingWrite,
};
