import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";
export const activityRouter = Router();
activityRouter.get("/api/activity", requireAuth, async (req, res) => {
  const user = (req as any).user;
  const result = await pool.query("SELECT * FROM activity_logs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50", [user.id]);
  res.json({ logs: result.rows });
});
