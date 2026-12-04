const { Router } = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const quota = require('../services/backup-quota');

const router = Router();

function getUserId(req) {
  return String(req.auth?.userId || req.user?.id || '');
}

function severityForAction(action) {
  if (/WIPE|FACTORY_RESET|SUSPICIOUS|REUSE/.test(action)) return 'CRITICAL';
  if (/LOCK|LOST_MODE|SIM_CHANGE|SECURITY_EVENT/.test(action)) return 'WARNING';
  return 'INFO';
}

function titleForAction(action) {
  return String(action || 'Activity')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^./, char => char.toUpperCase());
}

router.get('/dashboard', requireAuth, async (req, res) => {
  try {
    const userId = getUserId(req);

    const [userResult, deviceResult, backupResult, activityResult] = await Promise.all([
      pool.query(
        `SELECT email_verified, recovery_pin_hash, biometric_preference_enabled,
                onboarding_complete, location_permission_granted, notification_permission_granted
         FROM users WHERE id::text = $1`,
        [userId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE trust_status = 'trusted')::int AS trusted,
                COALESCE(SUM("storageUsedGb"), 0) AS used_gb,
                COALESCE(SUM("storageTotalGb"), 0) AS total_gb,
                MAX("lastSyncAt") AS last_sync
         FROM devices WHERE "userId" = $1`,
        [userId]
      ),
      pool
        .query(`SELECT snapshot_count, file_count FROM backup_storage_ledgers WHERE user_id = $1`, [userId])
        .catch(() => ({ rows: [] })),
      pool.query(
        `SELECT id, action, severity, metadata, "createdAt"
         FROM device_audit_logs
         WHERE "userId" = $1
         ORDER BY "createdAt" DESC
         LIMIT 20`,
        [userId]
      ),
    ]);

    const user = userResult.rows[0] || {};
    const device = deviceResult.rows[0] || {};
    const backup = backupResult.rows[0] || {};

    const hasBackup = Number(backup.snapshot_count || 0) > 0 || Number(backup.file_count || 0) > 0;
    const factors = [
      Boolean(user.recovery_pin_hash),
      user.biometric_preference_enabled === true,
      Number(device.trusted || 0) > 0,
      hasBackup,
      user.email_verified === true,
      true, // phone verification is not yet collected; do not penalize the score for it
      user.location_permission_granted === true,
      user.notification_permission_granted === true,
    ];
    const recoveryScore = Math.round((factors.filter(Boolean).length / factors.length) * 100);

    const activity = activityResult.rows.map(row => ({
      id: row.id,
      title: titleForAction(row.action),
      severity: row.severity || severityForAction(row.action),
      createdAt: row.createdAt.toISOString(),
    }));

    const alerts = activity.filter(item => item.severity !== 'INFO').slice(0, 10);

    // Storage belongs to the SUBSCRIPTION, not to the devices: the plan's allowance and what completed backups use of it. This is the same figure as GET /storage/usage, so the
    // web dashboard, the phone dashboard and Billing cannot disagree. (It used to add up every device's own disk size, which is not what the account may store.)
    const GIB = 1024 ** 3;
    let storage = { usedGb: 0, totalGb: 0, plan: null, entitlementStatus: null, unavailable: true };
    try {
      const usage = quota.serializeUsage(await quota.getUsage(userId, req.user));
      storage = {
        usedGb: usage.usedBytes / GIB,
        totalGb: usage.totalBytes / GIB,
        usedBytes: usage.usedBytes,
        totalBytes: usage.totalBytes,
        plan: usage.plan,
        entitlementStatus: usage.entitlementStatus,
        overQuota: usage.overQuota,
      };
    } catch (_error) {
      // leave the explicit "unavailable" marker: a zero is never presented as the allowance
    }

    res.json({
      recoveryScore,
      onboardingComplete: Boolean(user.onboarding_complete),
      protectedDevices: Number(device.total || 0),
      trustedDevices: Number(device.trusted || 0),
      storage,
      lastSync: device.last_sync ? device.last_sync.toISOString() : null,
      alerts,
      activity: activity.slice(0, 10),
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load dashboard' });
  }
});

module.exports = router;
