import { Router } from "express";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";

export const mobileModulesRouter = Router();

mobileModulesRouter.get("/api/mobile/family", requireAuth, async (req, res) => {
  const user = (req as any).user;
  await ensureMobileTables();
  const result = await pool.query(
    `SELECT id, name, email, role, status, can_recover AS "canRecover", created_at AS "createdAt"
     FROM family_contacts WHERE user_id=$1 ORDER BY created_at DESC`,
    [user.id]
  );
  res.json({ members: result.rows });
});

mobileModulesRouter.post("/api/mobile/family/invite", requireAuth, async (req, res) => {
  const user = (req as any).user;
  const { name, email, role } = req.body;
  await ensureMobileTables();
  const result = await pool.query(
    `INSERT INTO family_contacts (user_id, name, email, role, status, can_recover)
     VALUES ($1,$2,$3,$4,'pending',false)
     RETURNING id, name, email, role, status, can_recover AS "canRecover", created_at AS "createdAt"`,
    [user.id, name, email, role ?? "trusted_contact"]
  );
  await logMobileActivity(user.id, "family", "Family invite sent", `Invite sent to ${email}.`, "info");
  res.json({ ok: true, member: result.rows[0] });
});

mobileModulesRouter.get("/api/mobile/activity", requireAuth, async (req, res) => {
  const user = (req as any).user;
  await ensureMobileTables();
  const result = await pool.query(
    `SELECT id, type, title, description, severity, created_at AS "createdAt"
     FROM mobile_activity_logs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`,
    [user.id]
  );
  res.json({ items: result.rows });
});

mobileModulesRouter.get("/api/mobile/settings", requireAuth, async (req, res) => {
  const user = (req as any).user;
  await ensureMobileTables();
  const result = await pool.query(`SELECT * FROM mobile_user_settings WHERE user_id=$1`, [user.id]);
  if (!result.rows[0]) {
    const created = await pool.query(
      `INSERT INTO mobile_user_settings (user_id) VALUES ($1) RETURNING *`,
      [user.id]
    );
    return res.json({ settings: mapSettings(created.rows[0]) });
  }
  res.json({ settings: mapSettings(result.rows[0]) });
});

mobileModulesRouter.patch("/api/mobile/settings", requireAuth, async (req, res) => {
  const user = (req as any).user;
  const s = req.body;
  await ensureMobileTables();
  const result = await pool.query(
    `INSERT INTO mobile_user_settings (
      user_id, biometric, lost_mode_alerts, location_heartbeat,
      trusted_contact_alerts, evidence_auto_backup, two_factor
    ) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (user_id) DO UPDATE SET
      biometric=EXCLUDED.biometric,
      lost_mode_alerts=EXCLUDED.lost_mode_alerts,
      location_heartbeat=EXCLUDED.location_heartbeat,
      trusted_contact_alerts=EXCLUDED.trusted_contact_alerts,
      evidence_auto_backup=EXCLUDED.evidence_auto_backup,
      two_factor=EXCLUDED.two_factor,
      updated_at=now()
    RETURNING *`,
    [user.id, s.biometric, s.lostModeAlerts, s.locationHeartbeat, s.trustedContactAlerts, s.evidenceAutoBackup, s.twoFactor]
  );
  await logMobileActivity(user.id, "settings", "Settings updated", "Mobile preference controls were updated.", "info");
  res.json({ ok: true, settings: mapSettings(result.rows[0]) });
});

mobileModulesRouter.get("/api/mobile/support", requireAuth, async (_req, res) => {
  res.json({ responseTime: "Under 4 hours", priority: "Standard", phone: "+1 (240) 901 5567", email: "support@isavecloud.com" });
});

mobileModulesRouter.post("/api/mobile/support/tickets", requireAuth, async (req, res) => {
  const user = (req as any).user;
  const { subject, message, priority } = req.body;
  await ensureMobileTables();
  const result = await pool.query(
    `INSERT INTO support_tickets (user_id, subject, message, priority, status)
     VALUES ($1,$2,$3,$4,'open') RETURNING *`,
    [user.id, subject, message, priority ?? "standard"]
  );
  await logMobileActivity(user.id, "support", "Support ticket created", subject, "info");
  res.json({ ok: true, ticket: result.rows[0] });
});

async function logMobileActivity(userId: string, type: string, title: string, description: string, severity: string) {
  await pool.query(
    `INSERT INTO mobile_activity_logs (user_id, type, title, description, severity)
     VALUES ($1,$2,$3,$4,$5)`,
    [userId, type, title, description, severity]
  );
}

function mapSettings(row: any) {
  return {
    biometric: row.biometric,
    lostModeAlerts: row.lost_mode_alerts,
    locationHeartbeat: row.location_heartbeat,
    trustedContactAlerts: row.trusted_contact_alerts,
    evidenceAutoBackup: row.evidence_auto_backup,
    twoFactor: row.two_factor,
  };
}

async function ensureMobileTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS family_contacts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'trusted_contact',
      status TEXT NOT NULL DEFAULT 'pending',
      can_recover BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS mobile_activity_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      created_at TIMESTAMP DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS mobile_user_settings (
      user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      biometric BOOLEAN DEFAULT true,
      lost_mode_alerts BOOLEAN DEFAULT true,
      location_heartbeat BOOLEAN DEFAULT true,
      trusted_contact_alerts BOOLEAN DEFAULT true,
      evidence_auto_backup BOOLEAN DEFAULT false,
      two_factor BOOLEAN DEFAULT true,
      updated_at TIMESTAMP DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS support_tickets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      priority TEXT DEFAULT 'standard',
      status TEXT DEFAULT 'open',
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    );
  `);
}
