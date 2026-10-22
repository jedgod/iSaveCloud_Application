const {Router} = require('express');
const crypto = require('crypto');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const ROLES = ['ADMIN', 'SUPER_ADMIN', 'STAFF', 'DATABASE_ADMIN'];
function environmentOptions(env = process.env) {
  const active = ['production', 'staging', 'sandbox'].includes(
    String(env.OPERATIONS_ENVIRONMENT).toLowerCase(),
  )
    ? String(env.OPERATIONS_ENVIRONMENT).toLowerCase()
    : 'production';
  return ['production', 'staging', 'sandbox'].map(key => {
    let origin = null;
    try {
      const url = new URL(env[`OPERATIONS_${key.toUpperCase()}_URL`]);
      if (
        !url.username &&
        !url.password &&
        (url.protocol === 'https:' ||
          (env.NODE_ENV !== 'production' &&
            url.protocol === 'http:' &&
            ['localhost', '127.0.0.1'].includes(url.hostname)))
      )
        origin = url.origin;
    } catch {}
    return {
      name: key[0].toUpperCase() + key.slice(1),
      current: key === active,
      url: origin,
    };
  });
}
function createTopbarRouter(database = pool, authenticate = requireAuth) {
  const router = Router();
  router.get('/operations/topbar', authenticate, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const role = String(req.user?.role || '').toUpperCase();
    if (!ROLES.includes(role))
      return res.status(403).json({error: 'Operations access is required.'});
    const admin = ['ADMIN', 'SUPER_ADMIN'].includes(role);
    const notices = [];
    const optional = async (sql, params = []) => {
      try {
        return (
          await database.query({text: sql, values: params, query_timeout: 5000})
        ).rows;
      } catch (error) {
        if (['42P01', '42703'].includes(error.code)) return null;
        throw error;
      }
    };
    try {
      if (role !== 'DATABASE_ADMIN') {
        const [reviews, incidents, alerts, policy] = await Promise.all([
          optional(
            `SELECT id,kind,owner_name,payload,created_at FROM operations_records WHERE status='PENDING' AND kind IN ('review','message_review','policy_change') AND ($1::boolean OR owner_id=$2) ORDER BY created_at DESC LIMIT 10`,
            [admin, String(req.user.id)],
          ),
          optional(
            `SELECT id,payload,created_at FROM operations_records WHERE kind='incident' AND status='ACTIVE' ORDER BY created_at DESC LIMIT 5`,
          ),
          admin
            ? optional(
                `SELECT id,action,"createdAt" AS time FROM device_audit_logs WHERE upper(severity) IN ('WARNING','ERROR','CRITICAL') AND "createdAt">NOW()-INTERVAL '30 days' ORDER BY "createdAt" DESC LIMIT 10`,
              )
            : Promise.resolve([]),
          optional(
            `SELECT value FROM operations_settings WHERE key='policies'`,
          ),
        ]);
        for (const item of reviews || [])
          notices.push({
            id: `review-${item.id}`,
            category: 'approval',
            title:
              item.kind === 'message_review'
                ? `Message review: ${item.payload.subject}`
                : 'Operational request awaiting review',
            detail: item.owner_name,
            href: admin ? '/admin/reviews' : '/staff/reviews',
          });
        for (const item of alerts || [])
          notices.push({
            id: `alert-${item.id}`,
            category: 'security',
            title: item.action,
            detail: new Date(item.time).toISOString(),
            href: '/admin/security',
          });
        for (const item of incidents || [])
          notices.push({
            id: `incident-${item.id}`,
            category: 'system',
            title: item.payload.title || 'Active service incident',
            detail: String(item.payload.note || '').slice(0, 140),
            href: admin ? '/admin/security' : '/staff/incidents',
          });
        if (policy?.[0]?.value?.maintenance)
          notices.unshift({
            id: 'maintenance',
            category: 'system',
            title: 'Customer changes paused for maintenance',
            href: admin ? '/admin/settings' : '/staff/incidents',
          });
        if (!reviews || !incidents)
          notices.push({
            id: 'queues-unavailable',
            category: 'system',
            title: 'Some workspace queues are unavailable',
            detail: 'Open the operations overview and refresh to retry.',
            href: admin ? '/admin/dashboard' : '/staff/dashboard',
          });
        if (admin && !alerts)
          notices.push({
            id: 'alerts-unavailable',
            category: 'system',
            title: 'Security alert feed is unavailable',
            href: '/admin/security',
          });
      }
      res.json({
        user: {
          name: req.user.full_name || req.user.name || 'Operator',
          role: req.user.role,
          email: req.user.email,
        },
        environments: environmentOptions(),
        notifications: notices,
      });
    } catch {
      res
        .status(503)
        .json({error: 'Menu data is temporarily unavailable. Please retry.'});
    }
  });
  router.post('/operations/logout', authenticate, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (req.auth?.sessionId)
        await database.query(
          'UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1 AND "userId"::text=$2',
          [req.auth.sessionId, String(req.user.id)],
        );
      try {
        await database.query(
          `INSERT INTO operations_audit(id,actor_id,actor_name,action,target) VALUES($1,$2,$3,'Signed out',$4)`,
          [
            crypto.randomUUID(),
            String(req.user.id),
            req.user.full_name || req.user.name || 'Operator',
            String(req.auth?.sessionId || 'current'),
          ],
        );
      } catch (error) {
        if (error.code !== '42P01') throw error;
      }
      res.json({ok: true});
    } catch {
      res
        .status(503)
        .json({error: 'Unable to revoke this session. Please retry.'});
    }
  });
  return router;
}
module.exports = {createTopbarRouter, environmentOptions};
