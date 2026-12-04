'use strict';
/**
 * Registry of approved Android agent application identities (package name + signing-certificate SHA-256 digests).
 * Operator-run: there is deliberately no HTTP endpoint that registers an application.
 */
const DIGEST = /^[a-f0-9]{64}$/;
const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const bad = (message) => Object.assign(new Error(message), { status: 400, code: 'BAD_APPLICATION' });

const normalizeDigest = (d) => String(d || '').replace(/:/g, '').trim().toLowerCase();

async function register(db, { packageName, certDigests, note = null }) {
  const digests = [...new Set((certDigests || []).map(normalizeDigest))];
  if (!PACKAGE.test(String(packageName || '')) || packageName.length > 150) throw bad('Invalid package name');
  if (!digests.length || digests.length > 8 || !digests.every((d) => DIGEST.test(d))) throw bad('Signing certificate digests must be 1-8 SHA-256 hex values');
  const r = await db.query(
    `INSERT INTO r6_agent_applications(platform, package_name, cert_digests, note) VALUES ('android', $1, $2, $3)
     ON CONFLICT (platform, package_name) DO UPDATE SET cert_digests = EXCLUDED.cert_digests, note = EXCLUDED.note, status = 'active', revoked_at = NULL, revoked_reason = NULL
     RETURNING id`, [packageName, digests, note]);
  return r.rows[0].id;
}

/** Revoking an application also revokes every device key it created, so its agents stop authenticating immediately. */
async function revoke(db, { packageName, reason = 'application_revoked' }) {
  const app = await db.query(`UPDATE r6_agent_applications SET status='revoked', revoked_at=now(), revoked_reason=$2 WHERE platform='android' AND package_name=$1 AND status='active' RETURNING id`, [packageName, reason]);
  if (!app.rowCount) return { revoked: 0, keys: 0 };
  const keys = await db.query(`UPDATE r6_device_keys SET status='revoked', revoked_at=now(), revoked_reason='application_revoked' WHERE application_id=$1 AND status='active'`, [app.rows[0].id]);
  return { revoked: 1, keys: keys.rowCount };
}

const findActiveByPackage = async (db, packageName) =>
  (await db.query(`SELECT * FROM r6_agent_applications WHERE platform='android' AND package_name=$1 AND status='active'`, [String(packageName || '')])).rows[0] || null;
const findActiveById = async (db, id) =>
  id ? (await db.query(`SELECT * FROM r6_agent_applications WHERE id=$1 AND status='active'`, [id])).rows[0] || null : null;

module.exports = { register, revoke, findActiveByPackage, findActiveById, normalizeDigest };
