const { Router } = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pool } = require('../db');
const { DEFAULT_BILLING_PLANS, PAID_PLAN_BENEFITS } = require('../services/billing-catalog');
const { formatRegionalPrice, getPricingRegion } = require('../services/geo-pricing.service');
const { revenueCatService } = require('../services/revenuecat.service');
const { resolveUserId } = require('../lib/request-user');
const { buildPaymentActivationUrl } = require('../lib/trial-access');
const { requireAuth, signAccessToken, verifyAccessToken } = require('../middleware/auth');

const router = Router();
// Scope session auth to billing endpoints. A bare router.use(requireAuth) on a router mounted at the API root
// also intercepted every request that fell through to it, hiding which later routers were actually protected.
router.use('/billing', requireAuth);

const PLAN_ALIAS_TO_CANONICAL = {
  personal: 'basic',
  professional: 'pro',
  basic: 'basic',
  pro: 'pro',
  enterprise: 'enterprise',
  basic_trial: 'free',
  trial: 'free',
  free: 'free',
};

const PRODUCT_TO_PLAN = {
  isavecloud_basic_monthly: 'basic',
  isavecloud_pro_monthly: 'pro',
  isavecloud_enterprise_monthly: 'enterprise',
  basic_access: 'basic',
  pro_access: 'pro',
  enterprise_access: 'enterprise',
  isavecloud_personal_monthly: 'basic',
  isavecloud_professional_monthly: 'pro',
  isave_basic_monthly: 'basic',
  isave_pro_monthly: 'pro',
  isave_enterprise_monthly: 'enterprise',
  personal: 'basic',
  professional: 'pro',
  enterprise: 'enterprise',
  basic: 'basic',
  pro: 'pro',
};

const DOWNLOADABLE_PACKS_DIR = path.resolve(__dirname, '../../../../isavecloud-downloadable-packs-professional');

const PACK_FILE_BY_ID = {
  'plan-comparison': 'isavecloud-plan-comparison.pdf',
  'pricing-guide': 'isavecloud-pricing-guide.pdf',
  'api-documentation': 'isavecloud-api-documentation.pdf',
  'security-whitepaper': 'isavecloud-security-whitepaper.pdf',
};

function resolveWebBaseUrl() {
  const configured =
    process.env.PUBLIC_WEB_URL ||
    process.env.WEB_URL ||
    process.env.NEXT_PUBLIC_WEB_URL ||
    '';

  const normalized = String(configured || '').trim().replace(/\/$/, '');
  if (!normalized) {
    return 'http://localhost:3810';
  }

  // Keep local defaults aligned with the workspace web port.
  if (/^https?:\/\/localhost:3000(?:$|\/)/i.test(normalized)) {
    return normalized.replace('localhost:3000', 'localhost:3810');
  }

  return normalized;
}

function getUserId(req) {
  if (req.auth?.userId) {
    return String(req.auth.userId);
  }
  return resolveUserId(req);
}

function normalizePlanId(planId) {
  return PLAN_ALIAS_TO_CANONICAL[String(planId || '').toLowerCase()] || String(planId || '').toLowerCase();
}

function getCanonicalPlanRecord(planId) {
  const normalizedPlanId = normalizePlanId(planId);
  return DEFAULT_BILLING_PLANS.find((plan) => plan.id === normalizedPlanId) || null;
}

function getPlanLimits(planId) {
  if (planId === 'basic') {
    return { storageLimitGb: 10, maxDevices: 5 };
  }

  if (planId === 'pro') {
    return { storageLimitGb: 20, maxDevices: 25 };
  }

  if (planId === 'enterprise') {
    return { storageLimitGb: 110, maxDevices: null };
  }

  return { storageLimitGb: 3, maxDevices: 1 };
}

function getPlanTier(planId) {
  if (planId === 'enterprise') return 'ENTERPRISE';
  if (planId === 'pro') return 'PRO';
  if (planId === 'basic') return 'BASIC';
  return 'FREE';
}

function getPlanName(planId) {
  if (planId === 'enterprise') return 'Enterprise';
  if (planId === 'pro') return 'Pro';
  if (planId === 'basic') return 'Basic';
  return 'Free';
}

function getAuthPayload(req) {
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) {
    return null;
  }

  try {
    return verifyAccessToken(header.replace('Bearer ', ''));
  } catch {
    return null;
  }
}

function normalizeBillingPlanRow(plan) {
  const canonical = getCanonicalPlanRecord(plan?.id);
  if (!canonical) {
    return plan;
  }

  return {
    ...plan,
    id: canonical.id,
    revenuecat_entitlement: canonical.revenueCatEntitlement,
    revenuecat_product_id: canonical.revenueCatProductId,
    storage_gb: plan?.storage_gb ?? canonical.storageGb,
    monthly_usd: canonical.monthlyUsd,
    recovery_cases_limit: canonical.recoveryCasesLimit,
    device_tracking_limit: canonical.deviceTrackingLimit,
    evidence_export_tier: canonical.evidenceExportTier,
    priority_support: canonical.prioritySupport,
    api_access: canonical.apiAccess,
    team_members: canonical.teamMembers,
    agency_dashboard: canonical.agencyDashboard,
    compliance_center: canonical.complianceCenter,
  };
}

router.get('/billing/context', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const region = getPricingRegion(req);
    const plans = await loadPlans();
    const subscription = await loadSubscription(userId);
    const invoices = await loadInvoices(userId);
    const packs = await loadPacks();

    await logBillingEvent({
      userId,
      category: 'billing',
      action: 'BILLING_CONTEXT_VIEWED',
      status: 'success',
      ipAddress: req.ip,
      countryCode: region.countryCode,
      metadata: { currencyCode: region.currencyCode },
    });

    res.json({
      user: await loadUserIdentity(userId),
      region: {
        ...region,
        ip: req.ip || '192.0.2.45',
        detectedAutomatically: true,
      },
      currentPlanId: normalizePlanId(subscription?.plan_id ?? 'free'),
      subscription,
      plans: plans.map((plan) => ({
        ...plan,
        price: formatRegionalPrice(Number(plan.monthly_usd ?? plan.monthlyUsd), region),
      })),
      paidPlanBenefits: PAID_PLAN_BENEFITS,
      downloadablePacks: packs,
      invoices,
      guarantees: [
        { title: '30-Day Money-Back Guarantee', description: 'Not satisfied? Get a full refund within 30 days.' },
        { title: 'Secure Checkout', description: 'Your payment information is encrypted and secure.' },
        { title: 'No Hidden Fees', description: 'Transparent pricing with no surprise charges.' },
      ],
    });
  } catch (error) {
    next(error);
  }
});

async function createCheckoutForPlan(req, planId, email) {
  const userId = getUserId(req);
  const region = getPricingRegion(req);
  const plans = await loadPlans();
  const plan = plans.find((item) => item.id === planId);

  if (!plan) {
    return {status: 404, body: {error: 'Plan not found'}};
  }

  const checkout = await revenueCatService.createCheckout({
    userId,
    planId,
    productId: plan.revenuecat_product_id || plan.revenueCatProductId,
    email,
    returnUrl: `${resolveWebBaseUrl()}/billing`,
    webhookUrl:
      process.env.REVENUECAT_WEBHOOK_URL ||
      `${process.env.PUBLIC_API_URL || 'http://localhost:4111/api'}/billing/revenuecat/webhook`,
  });

  await logBillingEvent({
    userId,
    category: 'billing',
    action: 'CHECKOUT_STARTED',
    planId,
    provider: 'revenuecat',
    status: 'success',
    ipAddress: req.ip,
    countryCode: region.countryCode,
    metadata: checkout,
  });

  return {status: 200, body: checkout};
}

router.post('/billing/checkout', async (req, res, next) => {
  try {
    const { planId, email } = req.body || {};
    const result = await createCheckoutForPlan(req, planId, email);
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.post('/billing/revenuecat/checkout', async (req, res, next) => {
  try {
    const {planId, productId, email} = req.body || {};
    const resolvedPlanId = normalizePlanId(planId || PRODUCT_TO_PLAN[productId] || 'pro');
    const result = await createCheckoutForPlan(req, resolvedPlanId, email);

    if (result.status !== 200) {
      res.status(result.status).json(result.body);
      return;
    }

    const plans = await loadPlans();
    const matchedPlan = plans.find(item => item.id === resolvedPlanId) || null;

    res.json({
      checkoutUrl: result.body.checkoutUrl,
      plan: matchedPlan,
      provider: result.body.provider,
      configured: result.body.configured,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/billing/payment-activation', async (req, res, next) => {
  try {
    const planId = req.body?.planId || req.query?.planId || 'basic';
    const result = await createCheckoutForPlan(req, planId, req.body?.email);
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

// SECURITY: this endpoint previously granted a paid plan with no payment verification (and fell back to a
// hardcoded demo identity). Paid entitlements are now granted ONLY by verified provider billing state, applied
// by the authenticated RevenueCat webhook (routes/revenuecat-webhook.js + lib/billing-reconcile.js).
router.post('/billing/confirm-payment', async (req, res) => {
  await logBillingEvent({
    userId: getUserId(req),
    category: 'billing',
    action: 'CONFIRM_PAYMENT_BLOCKED',
    planId: normalizePlanId(req.body?.planId),
    provider: 'revenuecat',
    status: 'blocked',
    ipAddress: req.ip,
  });
  res.status(403).json({
    error: 'Payment confirmation from the client is not supported. Your plan updates after your payment is verified by the billing provider.',
    code: 'PAYMENT_CONFIRMATION_DISABLED',
  });
});

router.get('/billing/history', async (req, res, next) => {
  try {
    res.json(await loadInvoices(getUserId(req)));
  } catch (error) {
    next(error);
  }
});

router.get('/billing/packs/:packId/download', async (req, res, next) => {
  try {
    const { packId } = req.params;
    const packs = await loadPacks();
    const pack = packs.find((item) => item.id === packId);
    if (!pack) return res.status(404).json({ error: 'Pack not found' });

    const preferredFileName = PACK_FILE_BY_ID[packId] || pack.file_name || `${pack.id}.pdf`;
    const filePath = path.join(DOWNLOADABLE_PACKS_DIR, preferredFileName);
    const exists = fs.existsSync(filePath);

    if (!exists) {
      return res.status(404).json({
        error: 'Pack file not found',
        packId,
        expectedFileName: preferredFileName,
      });
    }

    await logBillingEvent({
      userId: getUserId(req),
      category: 'billing',
      action: 'PACK_DOWNLOADED',
      status: 'success',
      ipAddress: req.ip,
      metadata: { packId },
    });

    res.download(filePath, preferredFileName);
  } catch (error) {
    next(error);
  }
});

// The RevenueCat webhook is NOT served from this session-authenticated router. See routes/revenuecat-webhook.js.

async function tryQuery(sql, params = []) {
  try {
    return await pool.query(sql, params);
  } catch {
    return null;
  }
}

async function loadPlans() {
  const result = await tryQuery('SELECT * FROM billing_plans ORDER BY sort_order ASC');
  if (result?.rows?.length) return result.rows.map(normalizeBillingPlanRow);

  return DEFAULT_BILLING_PLANS.map((plan, index) => ({
    id: plan.id,
    name: plan.name,
    subtitle: plan.subtitle,
    monthly_usd: plan.monthlyUsd,
    storage_gb: plan.storageGb,
    recovery_cases_limit: plan.recoveryCasesLimit,
    device_tracking_limit: plan.deviceTrackingLimit,
    evidence_export_tier: plan.evidenceExportTier,
    cloud_backup_gb: plan.cloudBackupGb,
    priority_support: plan.prioritySupport,
    api_access: plan.apiAccess,
    team_members: plan.teamMembers,
    agency_dashboard: plan.agencyDashboard,
    compliance_center: plan.complianceCenter,
    analytics: plan.analytics,
    custom_integrations: plan.customIntegrations,
    revenuecat_entitlement: plan.revenueCatEntitlement,
    revenuecat_product_id: plan.revenueCatProductId,
    sort_order: index + 1,
    is_popular: plan.isPopular,
  }));
}

async function loadSubscription(userId) {
  const result = await tryQuery('SELECT * FROM user_subscriptions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [userId]);
  const row = result?.rows?.[0];
  return row ? { ...row, plan_id: normalizePlanId(row.plan_id) } : null;
}

// The account shown in the page header. Never a placeholder: it is the signed-in user's own name (falling back to their e-mail, then a neutral label).
const ROLE_LABELS = { USER: 'Account Owner', OWNER: 'Account Owner' };
async function loadUserIdentity(userId) {
  const result = await tryQuery('SELECT name, email, role FROM users WHERE id::text = $1 LIMIT 1', [String(userId)]);
  const row = result?.rows?.[0];
  const role = String(row?.role || 'USER').toUpperCase();
  return {
    id: String(userId),
    name: String(row?.name || '').trim() || String(row?.email || '').trim() || 'Account',
    role: ROLE_LABELS[role] || role.toLowerCase().split('_').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' '),
  };
}

async function loadInvoices(userId) {
  const result = await tryQuery('SELECT * FROM billing_invoices WHERE user_id=$1 ORDER BY issued_at DESC LIMIT 10', [userId]);
  return result?.rows || [];
}

async function loadPacks() {
  const result = await tryQuery('SELECT * FROM billing_downloadable_packs WHERE is_active=true ORDER BY created_at ASC');
  if (result?.rows?.length) {
    return result.rows.map((row) => {
      const canonicalFileName = PACK_FILE_BY_ID[row.id] || row.file_name;
      return {
        ...row,
        file_name: canonicalFileName,
        file_type: row.file_type || 'application/pdf',
      };
    });
  }

  return [
    { id: 'plan-comparison', title: 'Plan Comparison (PDF)', description: 'Detailed feature comparison', file_name: PACK_FILE_BY_ID['plan-comparison'], file_type: 'application/pdf' },
    { id: 'pricing-guide', title: 'Pricing Guide (PDF)', description: 'Complete pricing information', file_name: PACK_FILE_BY_ID['pricing-guide'], file_type: 'application/pdf' },
    { id: 'api-documentation', title: 'API Documentation (PDF)', description: 'Integration and API reference', file_name: PACK_FILE_BY_ID['api-documentation'], file_type: 'application/pdf' },
    { id: 'security-whitepaper', title: 'Security Whitepaper (PDF)', description: 'Security and compliance overview', file_name: PACK_FILE_BY_ID['security-whitepaper'], file_type: 'application/pdf' },
  ];
}

async function logBillingEvent(input) {
  await tryQuery(
    `INSERT INTO billing_events (user_id, category, action, plan_id, provider, status, ip_address, country_code, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [input.userId, input.category, input.action, input.planId, input.provider, input.status || 'success', input.ipAddress, input.countryCode, input.metadata || {}],
  );
}

module.exports = router;
