'use strict';
/**
 * First Super Admin bootstrap: a one-time, two-person-approved, single-use operation.
 *
 *   1. An operator with database access runs the CLI (scripts/bootstrap-super-admin.js) to CREATE a request for an
 *      EXISTING account, with a written reason. The request id is shared out of band.
 *   2. Two DISTINCT existing administrators approve it THROUGH THE API (POST /operations/bootstrap/requests/:id/approve):
 *      each must be an ADMIN, must not be the target, and must have verified MFA recently on the session they approve
 *      from. The approval, the approver's role and the MFA time are recorded SERVER-SIDE; the CLI accepts no approval
 *      data as arguments.
 *   3. The operator runs `execute` (dry run by default). Inside one transaction the CLI RE-VALIDATES everything from the
 *      database, grants SUPER_ADMIN, signs the target's sessions out, writes an immutable audit trail, and records the
 *      completion in a singleton row. After that, every further bootstrap attempt is refused (idempotent: a re-run
 *      reports "already bootstrapped" and changes nothing).
 *
 * There are no credentials in this code. Approvals are append-only (database trigger). Nothing here is reachable
 * unless ADMIN_BOOTSTRAP_ENABLED=true in an explicitly authorised administrative environment (checked by the CLI).
 */
const crypto = require('crypto');
const {schemaSql} = require('./operations-schema');

const MIN_APPROVERS = 2;
const REQUEST_TTL_HOURS = 24;
const MFA_FRESH_SECONDS = Number(process.env.BOOTSTRAP_MFA_MAX_AGE_SECONDS || 300);
const MIN_REASON_LENGTH = 20;

class BootstrapError extends Error {
  constructor(code, message, status = 409) {
    super(message || code);
    this.name = 'BootstrapError';
    this.code = code;
    this.status = status;
  }
}

async function superAdminExists(db) {
  return (await db.query(`SELECT 1 FROM users WHERE UPPER(COALESCE(role,'')) = 'SUPER_ADMIN' AND (to_jsonb(users)->>'account_deleted_at') IS NULL LIMIT 1`)).rowCount > 0;
}

async function bootstrapCompleted(db) {
  return (await db.query(`SELECT 1 FROM admin_bootstrap_state LIMIT 1`)).rowCount > 0;
}

async function loadTarget(db, userId) {
  const result = await db.query(
    `SELECT id::text AS id, email, UPPER(COALESCE(role,'USER')) AS role, COALESCE(email_verified,false) AS verified,
            COALESCE((to_jsonb(users)->>'operations_suspended')::boolean,false) AS suspended
       FROM users WHERE id::text = $1 AND (to_jsonb(users)->>'account_deleted_at') IS NULL`,
    [String(userId)],
  );
  return result.rows[0] || null;
}

/** Step 1 (CLI): create a pending request for an existing account. */
async function createBootstrapRequest(pool, {targetEmail, reason, requestedBy}) {
  const why = String(reason || '').trim();
  if (why.length < MIN_REASON_LENGTH || why.length > 1000) throw new BootstrapError('REASON_REQUIRED', `Provide a reason of ${MIN_REASON_LENGTH}-1000 characters.`, 400);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['admin-bootstrap']);
    if (await bootstrapCompleted(client)) throw new BootstrapError('ALREADY_BOOTSTRAPPED', 'Bootstrap has already been completed and is disabled.');
    if (await superAdminExists(client)) throw new BootstrapError('SUPER_ADMIN_EXISTS', 'A Super Admin already exists; bootstrap is not needed.');
    const found = await client.query(`SELECT id::text AS id FROM users WHERE lower(email) = lower($1) AND (to_jsonb(users)->>'account_deleted_at') IS NULL`, [String(targetEmail || '')]);
    if (!found.rowCount) throw new BootstrapError('TARGET_NOT_FOUND', 'The target account does not exist.', 404);
    const target = await loadTarget(client, found.rows[0].id);
    if (!target.verified) throw new BootstrapError('TARGET_NOT_VERIFIED', 'The target account must have a verified email address.');
    if (target.suspended) throw new BootstrapError('TARGET_SUSPENDED', 'The target account is suspended.');
    // One open request at a time: a stale one must expire or be cancelled first.
    await client.query(`UPDATE admin_bootstrap_requests SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at <= NOW()`);
    if ((await client.query(`SELECT 1 FROM admin_bootstrap_requests WHERE status = 'PENDING'`)).rowCount) {
      throw new BootstrapError('REQUEST_PENDING', 'A bootstrap request is already pending.');
    }
    const id = crypto.randomUUID();
    const row = await client.query(
      `INSERT INTO admin_bootstrap_requests (id, target_user_id, reason, requested_by, expires_at)
       VALUES ($1,$2,$3,$4, NOW() + make_interval(hours => $5::int)) RETURNING expires_at`,
      [id, target.id, why, String(requestedBy || 'unknown').slice(0, 200), REQUEST_TTL_HOURS],
    );
    await client.query('COMMIT');
    return {requestId: id, targetUserId: target.id, expiresAt: row.rows[0].expires_at};
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Step 2 (API): record one administrator's approval. `session` is the approver's own auth_sessions row id; the MFA time
 * is read from the database here, never taken from the caller.
 */
async function recordApproval(pool, {requestId, approverId, sessionId}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['admin-bootstrap']);
    if (await bootstrapCompleted(client) || await superAdminExists(client)) throw new BootstrapError('NOT_AVAILABLE', 'Bootstrap is not available.', 403);
    const request = (await client.query(`SELECT * FROM admin_bootstrap_requests WHERE id = $1 FOR UPDATE`, [String(requestId)])).rows[0];
    if (!request || request.status !== 'PENDING' || new Date(request.expires_at).getTime() <= Date.now()) throw new BootstrapError('REQUEST_NOT_OPEN', 'This request is not open for approval.', 404);

    const approver = await loadTarget(client, approverId);
    if (!approver || approver.role !== 'ADMIN' || approver.suspended) throw new BootstrapError('NOT_AN_APPROVER', 'Only an active Administrator may approve.', 403);
    if (approver.id === String(request.target_user_id)) throw new BootstrapError('SELF_APPROVAL', 'The target account cannot approve its own elevation.', 403);

    const mfa = (await client.query(
      `SELECT mfa_verified_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
      [String(sessionId), approver.id],
    )).rows[0];
    const verifiedAt = mfa?.mfa_verified_at ? new Date(mfa.mfa_verified_at).getTime() : 0;
    if (!verifiedAt || Date.now() - verifiedAt > MFA_FRESH_SECONDS * 1000) throw new BootstrapError('MFA_REQUIRED', 'Fresh multi-factor verification is required to approve.', 403);

    const ref = `BSA-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    try {
      await client.query(
        `INSERT INTO admin_bootstrap_approvals (id, request_id, approver_user_id, approver_role, mfa_verified_at, session_id, approval_ref)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [crypto.randomUUID(), request.id, approver.id, approver.role, new Date(verifiedAt), String(sessionId), ref],
      );
    } catch (error) {
      if (error.code === '23505') throw new BootstrapError('ALREADY_APPROVED', 'You have already approved this request.');
      throw error;
    }
    await client.query('COMMIT');
    return {approvalRef: ref};
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Validate a request against the database and return what `execute` would do (no changes). */
async function validateForExecution(client, requestId) {
  const request = (await client.query(`SELECT * FROM admin_bootstrap_requests WHERE id = $1 FOR UPDATE`, [String(requestId)])).rows[0];
  if (!request) throw new BootstrapError('REQUEST_NOT_FOUND', 'Request not found.', 404);
  if (request.status !== 'PENDING') throw new BootstrapError('REQUEST_NOT_OPEN', `Request is ${request.status}.`);
  if (new Date(request.expires_at).getTime() <= Date.now()) throw new BootstrapError('REQUEST_EXPIRED', 'Request has expired.');

  const target = await loadTarget(client, request.target_user_id);
  if (!target) throw new BootstrapError('TARGET_NOT_FOUND', 'The target account no longer exists.');
  if (!target.verified || target.suspended) throw new BootstrapError('TARGET_INELIGIBLE', 'The target account is not eligible.');

  const approvals = (await client.query(`SELECT * FROM admin_bootstrap_approvals WHERE request_id = $1 ORDER BY approved_at`, [request.id])).rows;
  const valid = [];
  for (const approval of approvals) {
    const approver = await loadTarget(client, approval.approver_user_id);
    const approvedAt = new Date(approval.approved_at).getTime();
    const mfaAt = new Date(approval.mfa_verified_at).getTime();
    const ok = approver && approver.role === 'ADMIN' && !approver.suspended && approver.id !== target.id
      && approvedAt - mfaAt <= MFA_FRESH_SECONDS * 1000 && approvedAt >= new Date(request.created_at).getTime();
    if (ok) valid.push({approverId: approver.id, approvalRef: approval.approval_ref});
  }
  const distinct = new Set(valid.map(v => v.approverId));
  if (distinct.size < MIN_APPROVERS) {
    throw new BootstrapError('INSUFFICIENT_APPROVALS', `Need ${MIN_APPROVERS} distinct valid administrator approvals; have ${distinct.size}.`);
  }
  return {request, target, approvers: valid};
}

/** Step 3 (CLI). dryRun validates only. Returns {status: 'executed' | 'already_bootstrapped' | 'dry_run'}. */
async function executeBootstrap(pool, {requestId, dryRun = true, operator = 'unknown'}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['admin-bootstrap']);
    if (await bootstrapCompleted(client)) {
      await client.query('ROLLBACK');
      return {status: 'already_bootstrapped'}; // idempotent: nothing changes
    }
    if (await superAdminExists(client)) throw new BootstrapError('SUPER_ADMIN_EXISTS', 'A Super Admin already exists; refusing to bootstrap.');

    const {request, target, approvers} = await validateForExecution(client, requestId);
    if (dryRun) {
      await client.query('ROLLBACK');
      return {status: 'dry_run', targetUserId: target.id, approvers: approvers.map(a => a.approvalRef)};
    }

    await client.query(`UPDATE users SET role = 'SUPER_ADMIN' WHERE id::text = $1`, [target.id]);
    // The new privilege applies from a fresh, MFA-verified sign-in.
    await client.query(`UPDATE auth_sessions SET revoked_at = NOW() WHERE "userId"::text = $1 AND revoked_at IS NULL`, [target.id]);
    await client.query(`UPDATE admin_bootstrap_requests SET status = 'EXECUTED', executed_at = NOW() WHERE id = $1`, [request.id]);
    await client.query(`INSERT INTO admin_bootstrap_state (completed_at, request_id, target_user_id) VALUES (NOW(), $1, $2)`, [request.id, target.id]);
    await client.query(schemaSql); // operations_audit (append-only) is created lazily elsewhere; idempotent
    await client.query(
      `INSERT INTO operations_audit(id,actor_id,actor_name,action,target,detail) VALUES($1,$2,$3,$4,$5,$6)`,
      [
        crypto.randomUUID(), 'bootstrap-cli', String(operator).slice(0, 200), 'Super Admin bootstrap executed', target.id,
        JSON.stringify({requestId: request.id, reason: request.reason, requestedBy: request.requested_by, approvals: approvers}),
      ],
    );
    await client.query('COMMIT');
    return {status: 'executed', targetUserId: target.id, approvers: approvers.map(a => a.approvalRef)};
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {BootstrapError, MIN_APPROVERS, bootstrapCompleted, createBootstrapRequest, executeBootstrap, recordApproval, superAdminExists};
