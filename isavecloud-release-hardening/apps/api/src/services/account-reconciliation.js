// Called only AFTER password/passkey verification and within a transaction.
// Reconcile safe derived metadata; never silently alter plan, suspension, MFA or verified email.
const { PublicError } = require('../middleware/error-boundary');
async function reconcileLoginAccount(client, userId, { audit } = {}) {
  if (!client?.query || !userId) throw new Error('DB client and authenticated user required');
  const r = await client.query('SELECT id, status, email_verified_at FROM users WHERE id = $1 FOR UPDATE', [userId]);
  if (r.rowCount !== 1) throw new PublicError('UNAUTHENTICATED');
  const user = r.rows[0];
  if (['SUSPENDED','DISABLED','DELETED','LOCKED'].includes(String(user.status).toUpperCase())) throw new PublicError('FORBIDDEN');
  // No mutations by default: application-specific reconciliation must be explicitly reviewed.
  await audit?.({ type: 'LOGIN_ACCOUNT_CHECK', userId, outcome: 'no_mutation' });
  return user;
}
module.exports = { reconcileLoginAccount };
