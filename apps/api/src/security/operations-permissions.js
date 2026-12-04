'use strict';
const PERMISSIONS = Object.freeze(['support', 'storage', 'sharing', 'security', 'billing', 'platform', 'communications', 'directory', 'audit', 'catalog']);
function permissionForPath(path) {
  const name = String(path).replace(/^\/(operations\/)?/, '').split('/')[0];
  if (/^(files|files-overview|storage|storage-overview|storage-assist|quota-requests|retention-preview)$/.test(name)) return 'storage';
  if (/^(shares|sharing-assist|sharing-actions)$/.test(name)) return 'sharing';
  if (/^(security-overview|security-alerts|devices-overview|devices|sessions)$/.test(name)) return 'security';
  if (/^(billing-overview|invoices|plans)$/.test(name)) return 'billing';
  if (/^(incident-overview|incidents|integrations-overview|webhooks|deliveries|webhook-secret|settings-overview|system-settings|policies)$/.test(name)) return 'platform';
  if (/^(comms-overview|messages|kb|kb-suggestions)$/.test(name)) return 'communications';
  if (/^(users|directory|teams|invitations|geo-map|global-user-map|geo-coverage|staff-center)$/.test(name)) return 'directory';
  if (/^(audit-logs|audit-saved|reports)$/.test(name)) return 'audit';
  return 'support';
}
async function hasPermission(database, req, permission) {
  const role = String(req.user?.role || '').toUpperCase();
  if (['SUPER_ADMIN', 'ADMIN'].includes(role)) return true;
  if (role !== 'STAFF') return false;
  if (permission === 'support') return true;
  const row = (await database.query(`SELECT to_jsonb(u)->'operations_permissions' AS permissions FROM users u WHERE id::text=$1`, [String(req.auth?.userId || req.user?.id)])).rows[0];
  return Array.isArray(row?.permissions) && row.permissions.includes(permission);
}
function requirePermission(database, permission) {
  return async (req, res, next) => {
    try {
      if (!await hasPermission(database, req, permission)) return res.status(403).json({code: 'DEPARTMENT_PERMISSION_REQUIRED', error: `The ${permission} department permission is required.`});
      return next();
    } catch { return res.status(503).json({error: 'Department authorization is unavailable.'}); }
  };
}
module.exports = {PERMISSIONS, permissionForPath, hasPermission, requirePermission};
