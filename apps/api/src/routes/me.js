const { Router } = require('express');
const { requireAuth } = require('../middleware/auth');
const { PLAN_ACCESS } = require('../billing/plan-access');
const { getTrialStatus } = require('../lib/trial-access');

const router = Router();

function normalizePlanId(planId) {
  const normalized = String(planId || '').toLowerCase();
  if (normalized === 'enterprise') return 'enterprise';
  if (normalized === 'pro' || normalized === 'professional') return 'pro';
  if (normalized === 'basic' || normalized === 'personal') return 'basic';
  return 'free';
}

router.get('/me/entitlements', requireAuth, async (req, res) => {
  const user = req.user;
  const normalizedPlan = normalizePlanId(user.plan_id || user.plan || 'free');
  const tier = String(user.tier || (normalizedPlan === 'enterprise' ? 'ENTERPRISE' : normalizedPlan === 'pro' ? 'PRO' : normalizedPlan === 'basic' ? 'BASIC' : 'FREE')).toUpperCase();
  const trial = getTrialStatus(user);
  const limits = {
    storageGb: Number(user.storage_limit_gb ?? user.storage_gb ?? (normalizedPlan === 'enterprise' ? 110 : normalizedPlan === 'pro' ? 20 : normalizedPlan === 'basic' ? 10 : 3)),
    devices: normalizedPlan === 'enterprise' ? null : Number(user.max_devices ?? user.device_limit ?? (normalizedPlan === 'pro' ? 25 : normalizedPlan === 'basic' ? 5 : 1)),
    recoveryCases: normalizedPlan === 'enterprise' ? null : Number(user.recovery_case_limit ?? (normalizedPlan === 'pro' ? 25 : normalizedPlan === 'basic' ? 5 : 1)),
  };

  res.json({
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role || 'user',
    },
    plan: {
      id: normalizedPlan,
      tier,
      subscriptionStatus: user.subscription_status || 'trialing',
    },
    trial,
    billing: {
      cardOnFile: trial.cardOnFile,
      paymentActivationUrl: trial.paymentActivationUrl,
    },
    limits,
    features: PLAN_ACCESS[tier] || PLAN_ACCESS.FREE,
  });
});

module.exports = router;
