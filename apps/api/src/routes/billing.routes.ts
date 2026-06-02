import {Router} from 'express';

import {pool} from '../db';
import {requireAuth} from '../middleware/auth';

export const billingRouter = Router();

const REVENUECAT_API_BASE = 'https://api.revenuecat.com/v1';
void REVENUECAT_API_BASE;

billingRouter.post('/api/billing/revenuecat/checkout', requireAuth, async (req, res) => {
  const user = (req as any).user;
  const {planId} = req.body;

  const planResult = await pool.query(
    `
      SELECT *
      FROM billing_plans
      WHERE id = $1
      `,
    [planId],
  );

  const plan = planResult.rows[0];

  if (!plan) {
    return res.status(404).json({error: 'Plan not found'});
  }

  await pool.query(
    `
      UPDATE users
      SET revenuecat_customer_id = COALESCE(revenuecat_customer_id, id::text)
      WHERE id = $1
      `,
    [user.id],
  );

  const checkoutUrl =
    `${process.env.REVENUECAT_WEB_CHECKOUT_URL}` +
    `?app_user_id=${encodeURIComponent(user.id)}` +
    `&product_id=${encodeURIComponent(plan.revenuecat_product_id)}`;

  return res.json({
    checkoutUrl,
    plan,
  });
});

billingRouter.post('/api/billing/revenuecat/webhook', async (req, res) => {
  const auth = req.headers.authorization;

  if (auth !== process.env.REVENUECAT_WEBHOOK_SECRET) {
    return res.status(401).json({error: 'Unauthorized webhook'});
  }

  const event = req.body.event;
  const userId = event?.app_user_id;
  const entitlementIds: string[] = event?.entitlement_ids ?? [];
  const productId = event?.product_id;

  if (!userId) return res.json({received: true, ignored: true});

  const plan = await resolvePlan(entitlementIds, productId);

  if (!plan) return res.json({received: true, ignored: true});

  if (['CANCELLATION', 'EXPIRATION'].includes(event.type)) {
    await pool.query(
      `
      UPDATE users
      SET
        plan='trial',
        subscription_status='expired',
        storage_limit_gb=3,
        max_devices=1,
        max_recovery_cases=1,
        updated_at=now()
      WHERE id=$1
      `,
      [userId],
    );

    return res.json({received: true});
  }

  await pool.query(
    `
    UPDATE users
    SET
      plan=$1,
      subscription_status='active',
      storage_limit_gb=$2,
      max_devices=$3,
      max_recovery_cases=$4,
      revenuecat_customer_id=$5,
      updated_at=now()
    WHERE id=$6
    `,
    [
      plan.id,
      plan.storage_gb,
      plan.device_limit,
      plan.recovery_case_limit,
      userId,
      userId,
    ],
  );

  await pool.query(
    `
    INSERT INTO user_subscriptions (
      user_id,
      plan_id,
      revenuecat_customer_id,
      revenuecat_product_id,
      revenuecat_entitlement,
      status,
      current_period_start,
      current_period_end
    )
    VALUES (
      $1,$2,$3,$4,$5,'active',
      to_timestamp($6),
      to_timestamp($7)
    )
    ON CONFLICT DO NOTHING
    `,
    [
      userId,
      plan.id,
      userId,
      productId,
      plan.revenuecat_entitlement,
      event.purchased_at_ms ? event.purchased_at_ms / 1000 : null,
      event.expiration_at_ms ? event.expiration_at_ms / 1000 : null,
    ],
  );

  res.json({received: true});
});

async function resolvePlan(entitlementIds: string[], productId?: string) {
  const result = await pool.query(
    `
    SELECT *
    FROM billing_plans
    WHERE revenuecat_product_id = $1
       OR revenuecat_entitlement = ANY($2::text[])
    LIMIT 1
    `,
    [productId ?? '', entitlementIds],
  );

  return result.rows[0];
}
