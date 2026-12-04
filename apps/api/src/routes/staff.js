const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');

function requireStaff(req, res, next) {
  if (
    !['STAFF', 'ADMIN', 'SUPER_ADMIN'].includes(
      String(req.user?.role || '').toUpperCase(),
    )
  ) {
    return res.status(403).json({error: 'Staff access is required.'});
  }
  next();
}

function maskEmail(email) {
  const [local, domain] = String(email || '').split('@');
  return local && domain
    ? `${local.slice(0, 1)}***@${domain}`
    : 'Account unavailable';
}

function createStaffRouter(database = pool, authenticate = requireAuth) {
  const router = Router();
  router.get(
    '/staff/overview',
    authenticate,
    requireStaff,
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
      // Normalize the two deployed support schemas without exposing customer records.
      const cte = `WITH tickets AS (SELECT t.id, t.subject, t.status, t.created_at, t.updated_at,
      COALESCE(to_jsonb(t)->>'priority','UNASSIGNED') AS priority,
      COALESCE(to_jsonb(t)->>'user_id',to_jsonb(t)->>'userId') AS customer_id FROM support_tickets t)`;
      const open = `upper(status) NOT IN ('CLOSED','RESOLVED','CANCELLED')`;
      try {
        await database.query('SELECT 1');
        const [stats, cases, impact] = await Promise.all([
          query(
            'cases',
            `${cte} SELECT count(*) FILTER (WHERE ${open})::int AS open,
          count(*) FILTER (WHERE ${open} AND upper(priority) IN ('HIGH','URGENT','CRITICAL'))::int AS high,
          count(DISTINCT customer_id) FILTER (WHERE ${open})::int AS impacted,
          count(*) FILTER (WHERE created_at >= CURRENT_DATE)::int AS today,
          count(*) FILTER (WHERE created_at >= CURRENT_DATE - INTERVAL '1 day' AND created_at < CURRENT_DATE)::int AS yesterday FROM tickets`,
          ),
          query(
            'cases',
            `${cte} SELECT t.id,t.subject,t.status,t.priority,t.updated_at AS time,u.email
          FROM tickets t LEFT JOIN users u ON u.id::text = t.customer_id
          WHERE upper(t.status) NOT IN ('CLOSED','RESOLVED','CANCELLED')
          ORDER BY CASE WHEN upper(t.priority) IN ('HIGH','URGENT','CRITICAL') THEN 0 ELSE 1 END, t.updated_at DESC LIMIT 100`,
          ),
          query(
            'impact',
            `${cte}, hours AS (SELECT generate_series(date_trunc('hour',NOW()) - INTERVAL '23 hours',date_trunc('hour',NOW()),INTERVAL '1 hour') AS hour)
          SELECT to_char(h.hour,'HH24:MI') AS label,count(DISTINCT t.customer_id)::int AS count FROM hours h LEFT JOIN tickets t ON t.created_at >= h.hour AND t.created_at < h.hour + INTERVAL '1 hour' GROUP BY h.hour ORDER BY h.hour`,
          ),
        ]);
        res.json({
          updatedAt: new Date().toISOString(),
          staff: {
            id: req.user.id || req.auth?.userId,
            name: req.user.full_name || req.user.name || 'Support Team',
            role: req.user.role,
          },
          stats: stats?.[0] || null,
          cases:
            cases?.map(({email, ...item}) => ({
              ...item,
              customer: maskEmail(email),
            })) ?? null,
          impact,
          unavailable: [...new Set(unavailable)],
          services: {
            api: 'Responding',
            uploads: 'Not monitored',
            sync: 'Not monitored',
            sharing: 'Not monitored',
          },
          incident: null,
          regions: null,
          operations: null,
          handoff: null,
        });
      } catch {
        res
          .status(503)
          .json({
            error: 'Staff monitoring is temporarily unavailable. Please retry.',
          });
      }
    },
  );
  return router;
}
module.exports = createStaffRouter();
module.exports.createStaffRouter = createStaffRouter;
module.exports.maskEmail = maskEmail;
module.exports.requireStaff = requireStaff;
