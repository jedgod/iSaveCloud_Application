const { Router } = require('express');
const { requireAuth } = require('../middleware/auth');
const { PLAN_ACCESS } = require('../billing/plan-access');

const router = Router();

router.get('/me/entitlements', requireAuth, async (req, res) => {
  const user = req.user;
  res.json({
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
    },
    plan: {
      id: user.plan_id,
      tier: user.tier,
      subscriptionStatus: user.subscription_status,
      trialEnd: user.trial_end,
    },
    features: PLAN_ACCESS[user.tier] || [],
  });
});

module.exports = router;
