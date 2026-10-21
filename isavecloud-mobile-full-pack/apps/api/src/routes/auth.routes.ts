import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { pool } from "../db";

export const authRouter = Router();

const registerSchema = z.object({ fullName: z.string().min(2), email: z.string().email(), password: z.string().min(8) });
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

authRouter.post("/api/auth/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid registration data" });
  const { fullName, email, password } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 12);
  const trialStart = new Date();
  const trialEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const result = await pool.query(
    `INSERT INTO users(full_name,email,password_hash,email_verified,plan,subscription_status,trial_started_at,trial_expires_at,storage_limit_gb,max_devices,max_recovery_cases)
     VALUES($1,$2,$3,true,'trial','trialing',$4,$5,3,1,1)
     RETURNING id, full_name, email, plan, trial_expires_at`,
    [fullName, email.toLowerCase(), passwordHash, trialStart, trialEnd]
  );
  await pool.query("INSERT INTO activity_logs(user_id, action, description) VALUES($1,'ACCOUNT_CREATED','30-day free trial activated')", [result.rows[0].id]);
  res.json({ ok: true, user: result.rows[0], message: "Account created. Free trial activated." });
});

authRouter.post("/api/auth/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid login data" });
  const { email, password } = parsed.data;
  const result = await pool.query("SELECT * FROM users WHERE email=$1", [email.toLowerCase()]);
  const user = result.rows[0];
  if (!user) return res.status(401).json({ error: "Invalid login" });
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: "Invalid login" });
  if (!user.email_verified) return res.status(403).json({ error: "Email verification required" });
  if (user.subscription_status === "trialing" && new Date(user.trial_expires_at) < new Date()) {
    await pool.query("UPDATE users SET subscription_status='trial_expired', updated_at=now() WHERE id=$1", [user.id]);
    return res.status(402).json({ error: "Trial expired. Please upgrade." });
  }
  const token = jwt.sign({ sub: user.id, email: user.email, plan: user.plan }, process.env.JWT_SECRET!, { expiresIn: "7d" });
  res.json({ token, user });
});
