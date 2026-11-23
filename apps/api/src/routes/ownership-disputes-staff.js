'use strict';
/**
 * Staff review of device ownership disputes (device_ownership_disputes, opened when a registration collides with an identifier
 * already registered to another account).
 *
 *   GET  /staff/ownership-disputes[?status=OPEN|REVIEW|RESOLVED|REJECTED]   list (accounts masked)
 *   GET  /staff/ownership-disputes/:id                                      one dispute with its audit trail
 *   POST /staff/ownership-disputes/:id/start-review                         OPEN -> REVIEW (assigns the reviewer)
 *   POST /staff/ownership-disputes/:id/resolve  {outcome, resolution}       REVIEW -> RESOLVED | REJECTED, with a written reason
 *
 * While a dispute is OPEN or REVIEW the R7 gateway refuses remote commands on the disputed device; resolving it lifts that freeze.
 * A staff member cannot review a dispute they are a party to. Recording an outcome does NOT move a device between accounts;
 * that remains a separate, manual process.
 */
const crypto = require('crypto');
const { Router, json } = require('express');

const STATUSES = new Set(['OPEN', 'REVIEW', 'RESOLVED', 'REJECTED']);
const OUTCOMES = new Set(['RESOLVED', 'REJECTED']);
const fail = (status, code, message) => Object.assign(new Error(message || code), { status, code });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const maskEmail = (email) => {
  const [local, domain] = String(email || '').split('@');
  return local && domain ? `${local.slice(0, 1)}***@${domain}` : 'Account unavailable';
};

function createOwnershipDisputeStaffRouter({ pool, authenticate, requireStaff, appendAudit }) {
  if (!pool || !authenticate || !requireStaff) throw new Error('Ownership dispute router dependencies required');
  const router = Router();
  const guard = [authenticate, requireStaff];

  const view = (row) => ({
    id: row.id,
    status: String(row.status).toUpperCase(),
    identifierType: row.identifier_type,
    createdAt: row.created_at,
    claimant: maskEmail(row.claimant_email),
    existingDeviceId: row.existingDeviceId,
    existingOwner: maskEmail(row.owner_email),
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    resolution: row.resolution || null,
  });
  const SELECT = `
    SELECT d.*, cu.email AS claimant_email, ou.email AS owner_email, dev."userId" AS owner_id
      FROM device_ownership_disputes d
      LEFT JOIN users cu ON cu.id = d."claimantUserId"
      LEFT JOIN devices dev ON dev.id = d."existingDeviceId"
      LEFT JOIN users ou ON ou.id = dev."userId"`;

  router.get('/staff/ownership-disputes', ...guard, wrap(async (req, res) => {
    const status = req.query.status ? String(req.query.status).toUpperCase() : null;
    if (status && !STATUSES.has(status)) throw fail(400, 'BAD_STATUS');
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const rows = (await pool.query(`${SELECT} WHERE ($1::text IS NULL OR UPPER(d.status) = $1) ORDER BY d.created_at DESC LIMIT $2`, [status, limit])).rows;
    res.set('Cache-Control', 'private, no-store').json({ disputes: rows.map(view) });
  }));

  router.get('/staff/ownership-disputes/:id', ...guard, wrap(async (req, res) => {
    const row = (await pool.query(`${SELECT} WHERE d.id = $1`, [req.params.id])).rows[0];
    if (!row) throw fail(404, 'NOT_FOUND');
    const trail = (await pool.query(
      `SELECT action, severity, "createdAt" FROM device_audit_logs WHERE metadata->>'disputeId' = $1 ORDER BY "createdAt" ASC`, [req.params.id])).rows;
    res.set('Cache-Control', 'private, no-store').json({ ...view(row), trail });
  }));

  // Runs inside one transaction: the status change, the device audit entry and (when R7 is installed) the hash-chained audit entry.
  async function transition(req, { from, to, action, resolution }) {
    const staffId = String(req.auth.userId);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const row = (await client.query(`${SELECT} WHERE d.id = $1 FOR UPDATE OF d`, [req.params.id])).rows[0];
      if (!row) throw fail(404, 'NOT_FOUND');
      if (String(row.claimantUserId) === staffId || String(row.owner_id || '') === staffId) throw fail(403, 'CONFLICT_OF_INTEREST', 'You are a party to this dispute');
      if (!from.includes(String(row.status).toUpperCase())) throw fail(409, 'INVALID_TRANSITION', `A dispute that is ${String(row.status).toLowerCase()} cannot move to ${to.toLowerCase()}`);
      await client.query(
        `UPDATE device_ownership_disputes SET status=$2, reviewed_by=$3, reviewed_at=NOW(), resolution=COALESCE($4, resolution) WHERE id=$1`,
        [row.id, to, staffId, resolution ?? null]);
      await client.query(
        `INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES ($1,$2,$3,$4,'INFO',$5::jsonb)`,
        [crypto.randomUUID(), String(row.claimantUserId), row.existingDeviceId, action, JSON.stringify({ disputeId: row.id, staffId, from: String(row.status).toUpperCase(), to })]);
      if (appendAudit) {
        const hasR7 = (await client.query("SELECT to_regclass('r7.audit_chain') AS t")).rows[0].t;
        if (hasR7) await appendAudit(client, { ownerId: null, type: action, objectId: row.id, details: { staffId, to } });
      }
      await client.query('COMMIT');
      return { id: row.id, status: to };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  router.post('/staff/ownership-disputes/:id/start-review', ...guard, wrap(async (req, res) => {
    res.json(await transition(req, { from: ['OPEN'], to: 'REVIEW', action: 'OWNERSHIP_DISPUTE_REVIEW_STARTED' }));
  }));

  router.post('/staff/ownership-disputes/:id/resolve', ...guard, json({ limit: '8kb' }), wrap(async (req, res) => {
    // Deciding a dispute never moves a device between accounts; a separately approved workflow would be needed for that.
    if (req.body && (req.body.transferOwnership || req.body.newOwnerId)) throw fail(400, 'OWNERSHIP_TRANSFER_NOT_ALLOWED', 'Ownership transfer is not part of a dispute decision');
    const outcome = String(req.body?.outcome || '').toUpperCase();
    const resolution = typeof req.body?.resolution === 'string' ? req.body.resolution.trim() : '';
    if (!OUTCOMES.has(outcome)) throw fail(400, 'BAD_OUTCOME', 'outcome must be RESOLVED or REJECTED');
    if (resolution.length < 3 || resolution.length > 1000) throw fail(400, 'BAD_RESOLUTION', 'A written resolution (3 to 1000 characters) is required');
    res.json(await transition(req, { from: ['REVIEW'], to: outcome, action: 'OWNERSHIP_DISPUTE_RESOLVED', resolution }));
  }));

  router.use((error, _req, res, next) => {
    if (res.headersSent || !error?.status || error.status >= 500) return next(error);
    return res.status(error.status).json({ code: error.code || 'BAD_REQUEST', error: error.message });
  });
  return router;
}

module.exports = { createOwnershipDisputeStaffRouter };
