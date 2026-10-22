const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');

function requireAdmin(req, res, next) {
  if (
    !['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'].includes(
      String(req.user?.role || '').toUpperCase(),
    )
  ) {
    return res.status(403).json({error: 'Administrator access is required.'});
  }
  next();
}

function createAdminRouter(database = pool, authenticate = requireAuth) {
  const router = Router();
  router.get(
    '/admin/overview',
    authenticate,
    requireAdmin,
    async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      const unavailable = [];
      const query = async (key, text) => {
        try {
          return (await database.query({text, query_timeout: 5000})).rows;
        } catch (error) {
          if (!['42P01', '42703'].includes(error.code)) throw error;
          unavailable.push(key);
          return null;
        }
      };
      try {
        await database.query('SELECT 1');
        const [
          users,
          active,
          storage,
          plans,
          activity,
          tickets,
          alerts,
          mfa,
          storageSeries,
        ] = await Promise.all([
          query(
            'users',
            'SELECT count(*)::int AS count FROM users WHERE account_deleted_at IS NULL',
          ),
          query(
            'active',
            `SELECT count(DISTINCT "userId")::int AS count FROM auth_sessions WHERE revoked_at IS NULL AND expires_at > NOW() AND last_used_at > NOW() - INTERVAL '30 days'`,
          ),
          query(
            'storage',
            `SELECT COALESCE(sum("sizeBytes"),0)::text AS bytes FROM "SecureFile" WHERE status = 'ACTIVE'`,
          ),
          query(
            'plans',
            `SELECT COALESCE(plan_id,'free') AS name, count(*)::int AS count FROM users WHERE account_deleted_at IS NULL GROUP BY plan_id ORDER BY count(*) DESC`,
          ),
          query(
            'activity',
            `SELECT a.id, a.action, a.severity, a."createdAt" AS time, COALESCE(u.full_name,u.name,'Administrator') AS actor FROM device_audit_logs a JOIN users u ON u.id::text = a."userId"::text WHERE upper(u.role) IN ('ADMIN','SUPER_ADMIN','DATABASE_ADMIN') ORDER BY a."createdAt" DESC LIMIT 8`,
          ),
          query(
            'tickets',
            `SELECT id, subject, status, created_at AS time FROM support_tickets WHERE upper(status) IN ('OPEN','IN_PROGRESS','PENDING') ORDER BY created_at LIMIT 8`,
          ),
          query(
            'alerts',
            `SELECT count(*)::int AS count FROM device_audit_logs WHERE upper(severity) IN ('WARNING','ERROR','CRITICAL') AND "createdAt" > NOW() - INTERVAL '30 days'`,
          ),
          query(
            'mfa',
            'SELECT count(*)::int AS count FROM user_mfa_settings WHERE enabled = true',
          ),
          query(
            'storageSeries',
            `SELECT to_char(day, 'Mon DD') AS date, COALESCE(sum(f."sizeBytes"),0)::text AS bytes FROM generate_series(CURRENT_DATE - INTERVAL '29 days', CURRENT_DATE, INTERVAL '1 day') AS day LEFT JOIN "SecureFile" f ON f.status = 'ACTIVE' AND f."createdAt" < day + INTERVAL '1 day' GROUP BY day ORDER BY day`,
          ),
        ]);
        res.json({
          updatedAt: new Date().toISOString(),
          administrator: {
            name: req.user.full_name || req.user.name || 'Administrator',
            role: req.user.role,
          },
          users: users?.[0]?.count ?? null,
          activeUsers: active?.[0]?.count ?? null,
          storageBytes: storage?.[0]?.bytes ?? null,
          storageSeries,
          plans,
          activity,
          tickets,
          alerts: alerts?.[0]?.count ?? null,
          mfaEnabled: mfa?.[0]?.count ?? null,
          unavailable,
        });
      } catch {
        res
          .status(503)
          .json({
            error: 'Admin monitoring is temporarily unavailable. Please retry.',
          });
      }
    },
  );
  return router;
}

module.exports = createAdminRouter();
module.exports.createAdminRouter = createAdminRouter;
module.exports.requireAdmin = requireAdmin;
