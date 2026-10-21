import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
export const billingRouter = Router();
const PLANS: any = {
  basic_access: { plan: "basic", storage: 10, devices: 5, cases: 5 },
  pro_access: { plan: "pro", storage: 20, devices: 25, cases: 25 },
  enterprise_access: { plan: "enterprise", storage: 110, devices: null, cases: null }
};
billingRouter.post("/api/billing/revenuecat/webhook", async (req, res) => {
  if (req.headers.authorization !== process.env.REVENUECAT_WEBHOOK_SECRET) return res.status(401).json({ error: "Unauthorized" });
  const event = req.body.event;
  const userId = event?.app_user_id;
  const entitlements: string[] = event?.entitlement_ids ?? [];
  const matched = entitlements.map(e => PLANS[e]).find(Boolean);
  if (!userId || !matched) return res.json({ received: true, ignored: true });
  if (["CANCELLATION", "EXPIRATION"].includes(event.type)) {
    await pool.query("UPDATE users SET plan='trial', subscription_status='expired', storage_limit_gb=3, max_devices=1, max_recovery_cases=1 WHERE id=$1", [userId]);
  } else {
    await pool.query("UPDATE users SET plan=$1, subscription_status='active', storage_limit_gb=$2, max_devices=$3, max_recovery_cases=$4 WHERE id=$5", [matched.plan, matched.storage, matched.devices, matched.cases, userId]);
  }
  res.json({ received: true });
});
billingRouter.post("/api/billing/mock-upgrade", requireAuth, async (req, res) => {
  const user = (req as any).user;
  const plan = req.body.plan ?? "basic";
  const map: any = { basic: [10,5,5], pro: [20,25,25], enterprise: [110,null,null] };
  const v = map[plan] ?? map.basic;
  await pool.query("UPDATE users SET plan=$1, subscription_status='active', storage_limit_gb=$2, max_devices=$3, max_recovery_cases=$4 WHERE id=$5", [plan, v[0], v[1], v[2], user.id]);
  res.json({ ok: true, plan });
});
