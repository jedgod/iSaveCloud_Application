import { Router } from "express";
import { requireAuth } from "../middleware/auth";

export const meRouter = Router();
meRouter.get("/api/me", requireAuth, async (req, res) => {
  const u = (req as any).user;
  res.json({ id: u.id, full_name: u.full_name, email: u.email, plan: u.plan, subscription_status: u.subscription_status, trial_expires_at: u.trial_expires_at, storage_limit_gb: u.storage_limit_gb, max_devices: u.max_devices, max_recovery_cases: u.max_recovery_cases });
});
