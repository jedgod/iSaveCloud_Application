'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');

const MIGRATION = path.join(__dirname, '../../db/migrations/20261203_user_automations.sql');
const KINDS = {
  theft: ['Stolen Device Response', 'Lock device, track location, notify family'],
  sim: ['SIM Change Detected', 'Verify ownership, alert user, step-up auth'],
  backup: ['Backup Failure Alert', 'Retry backup and notify user'],
  login: ['Unusual Login Activity', 'Require MFA and record audit'],
  recovery: ['Recovery Completed', 'Generate recovery report and update status'],
};
/** Actions that need a different person to approve them before anything changes. */
const APPROVAL_ACTIONS = ['edit', 'revoke-sessions'];
/** Actions the person must explicitly confirm in the request. */
const CONFIRM_ACTIONS = ['pause', 'archive', 'delete', 'cancel', 'escalate'];
const DIRECT_ACTIONS = ['pause', 'enable', 'archive', 'delete', 'cancel', 'retry', 'escalate', 'duplicate', 'notifications'];
const APPROVER_ROLES = ['SUPER_ADMIN', 'ADMIN'];
const APPROVE_PERMISSION = 'automation.approve';

const fail = (status, message, code) => Object.assign(new Error(message), {status, code});
const role = req => String(req.user?.role || '').toUpperCase();
const actor = req => String(req.user?.id ?? req.auth?.userId ?? '');
const RUN_LABEL = {PENDING: 'Pending', RUNNING: 'Running', EXECUTED: 'Executed', FAILED: 'Failed', CANCELLED: 'Cancelled'};

function createUserAutomationsRouter(database = pool, authenticate = requireAuth) {
  const router = Router();
  let schema;
  const ensure = () => schema || (schema = (async () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8').replace(/^\s*BEGIN;/i, '').replace(/COMMIT;\s*$/i, '');
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(60421021)');
      await client.query(sql);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  })().catch(error => { schema = null; throw error; }));

  async function tx(fn) {
    const client = await database.connect();
    try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  const audit = (db, req, entry) => db.query(
    `INSERT INTO user_automation_audit(id,user_id,automation_id,run_id,approval_id,actor_id,actor_role,action,outcome,detail) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
    [crypto.randomUUID(), entry.userId, entry.automationId || null, entry.runId || null, entry.approvalId || null, actor(req), role(req) || null, entry.action, entry.outcome, JSON.stringify(entry.detail || {})],
  );
  /** Failed and refused attempts are recorded outside the failed transaction so they are never rolled back with it. */
  async function auditFailure(req, error, entry) {
    try { await audit(database, req, {...entry, outcome: error.code === 'UNAVAILABLE' ? 'UNAVAILABLE' : error.status === 403 || error.status === 409 || error.status === 400 ? 'DENIED' : 'FAILED', detail: {...(entry.detail || {}), reason: String(error.message).slice(0, 200)}}); }
    catch { /* the response below still tells the caller what happened */ }
  }
  const wrap = fn => async (req, res) => {
    try { await ensure(); await fn(req, res); }
    catch (error) {
      if (res.headersSent) return;
      if (error.status) return res.status(error.status).json({error: error.message, code: error.code});
      console.error('[user-automations]', error.message);
      res.status(503).json({error: 'The request could not be completed. Please retry.'});
    }
  };
  const view = (row) => ({
    id: row.id, kind: row.kind, title: row.title, detail: row.detail, state: row.state, settings: row.settings,
    escalated: Boolean(row.escalated_at), version: row.version, updatedAt: row.updated_at, createdAt: row.created_at,
    status: row.state === 'PAUSED' ? 'Disabled' : row.run_status ? RUN_LABEL[row.run_status] : 'Active',
    lastRunAt: row.run_at || null, lastRunId: row.run_id || null, lastError: row.run_error || null, pendingApproval: Number(row.pending_approvals || 0) > 0,
  });
  const LIST_SQL = `
    SELECT a.*, r.id AS run_id, r.status AS run_status, r.created_at AS run_at, r.error_message AS run_error,
      (SELECT COUNT(*) FROM user_automation_approvals p WHERE p.automation_id=a.id AND p.status='PENDING') AS pending_approvals
    FROM user_automations a
    LEFT JOIN LATERAL (SELECT * FROM user_automation_runs x WHERE x.automation_id=a.id ORDER BY x.created_at DESC LIMIT 1) r ON TRUE`;
  async function owned(db, req, id, lock = false) {
    const found = (await db.query(`SELECT * FROM user_automations WHERE id=$1 AND user_id=$2 AND state<>'DELETED'${lock ? ' FOR UPDATE' : ''}`, [String(id), actor(req)])).rows[0];
    if (!found) throw fail(404, 'Automation not found.');
    return found;
  }
  async function latestRun(db, id) {
    return (await db.query('SELECT * FROM user_automation_runs WHERE automation_id=$1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [id])).rows[0];
  }
  async function canApprove(req) {
    if (APPROVER_ROLES.includes(role(req))) return true;
    if (role(req) !== 'STAFF') return false;
    const row = (await database.query(`SELECT to_jsonb(u)->'operations_permissions' AS permissions FROM users u WHERE id::text=$1`, [actor(req)])).rows[0];
    return Array.isArray(row?.permissions) && row.permissions.includes(APPROVE_PERMISSION);
  }

  router.use('/automations', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.use('/automation-trends', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.use('/automation-approvals', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  router.get('/automations', wrap(async (req, res) => {
    const archived = req.query.include === 'archived';
    const rows = (await database.query(`${LIST_SQL} WHERE a.user_id=$1 AND a.state ${archived ? "IN ('ACTIVE','PAUSED','ARCHIVED')" : "IN ('ACTIVE','PAUSED')"} ORDER BY a.updated_at DESC LIMIT 100`, [actor(req)])).rows;
    res.json({automations: rows.map(view), kinds: Object.entries(KINDS).map(([kind, [title, detail]]) => ({kind, title, detail}))});
  }));

  // Execution trends come only from real run records. A run counts as executed only when its action handler confirmed it
  // (status EXECUTED with a handler and confirmed_at); queued, running or merely "EXECUTED" without confirmation never count.
  router.get('/automation-trends', wrap(async (req, res) => {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
    const rows = (await database.query(`
      SELECT to_char(d, 'YYYY-MM-DD') AS day,
        COUNT(r.id) FILTER (WHERE r.status='EXECUTED' AND r.handler IS NOT NULL AND r.confirmed_at IS NOT NULL)::int AS confirmed,
        COUNT(r.id) FILTER (WHERE r.status='FAILED')::int AS failed,
        COUNT(r.id) FILTER (WHERE r.status='CANCELLED')::int AS cancelled,
        COUNT(r.id) FILTER (WHERE r.status IN ('PENDING','RUNNING'))::int AS "inFlight",
        COUNT(r.id) FILTER (WHERE r.status='EXECUTED' AND (r.handler IS NULL OR r.confirmed_at IS NULL))::int AS unverified
      FROM generate_series(CURRENT_DATE - ($2::int - 1), CURRENT_DATE, INTERVAL '1 day') AS d
      LEFT JOIN user_automation_runs r ON r.user_id=$1 AND COALESCE(r.completed_at, r.created_at)::date = d::date
      GROUP BY d ORDER BY d`, [actor(req), days])).rows;
    const totals = rows.reduce((sum, row) => ({
      confirmed: sum.confirmed + row.confirmed, failed: sum.failed + row.failed, cancelled: sum.cancelled + row.cancelled,
      inFlight: sum.inFlight + row.inFlight, unverified: sum.unverified + row.unverified,
    }), {confirmed: 0, failed: 0, cancelled: 0, inFlight: 0, unverified: 0});
    const finished = totals.confirmed + totals.failed;
    res.json({days, series: rows, totals, successRate: finished ? Math.round((totals.confirmed / finished) * 1000) / 10 : null,
      basis: 'Counts runs only. A run is a success only after its action handler confirms completion.'});
  }));

  router.post('/automations', wrap(async (req, res) => {
    const kind = String(req.body?.kind || '');
    if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) throw fail(400, 'Choose a supported automation.');
    const id = crypto.randomUUID();
    await tx(async db => {
      const existing = (await db.query(`SELECT 1 FROM user_automations WHERE user_id=$1 AND kind=$2 AND state IN ('ACTIVE','PAUSED') LIMIT 1`, [actor(req), kind])).rowCount;
      if (existing) throw fail(409, 'You already have this automation.');
      await db.query('INSERT INTO user_automations(id,user_id,kind,title,detail) VALUES($1,$2,$3,$4,$5)', [id, actor(req), kind, KINDS[kind][0], KINDS[kind][1]]);
      await audit(db, req, {userId: actor(req), automationId: id, action: 'create', outcome: 'SUCCESS', detail: {kind}});
    });
    res.status(201).json({id, message: `${KINDS[kind][0]} added.`});
  }));

  router.get('/automations/:id', wrap(async (req, res) => {
    const automation = (await database.query(`${LIST_SQL} WHERE a.id=$1 AND a.user_id=$2 AND a.state<>'DELETED'`, [String(req.params.id), actor(req)])).rows[0];
    if (!automation) throw fail(404, 'Automation not found.');
    const [runs, trail, approvals] = await Promise.all([
      database.query('SELECT id,status,origin,attempts,error_message AS "errorMessage",created_at AS "createdAt",completed_at AS "completedAt" FROM user_automation_runs WHERE automation_id=$1 ORDER BY created_at DESC LIMIT 50', [automation.id]),
      database.query('SELECT id,actor_id AS "actorId",actor_role AS "actorRole",action,outcome,approval_id AS "approvalId",detail,created_at AS "createdAt" FROM user_automation_audit WHERE automation_id=$1 ORDER BY created_at DESC LIMIT 100', [automation.id]),
      database.query('SELECT id,action,status,requested_by AS "requestedBy",decided_by AS "decidedBy",decision_note AS "decisionNote",created_at AS "createdAt",decided_at AS "decidedAt" FROM user_automation_approvals WHERE automation_id=$1 ORDER BY created_at DESC LIMIT 20', [automation.id]),
    ]);
    res.json({automation: view(automation), runs: runs.rows, audit: trail.rows, approvals: approvals.rows});
  }));

  router.post('/automations/:id/actions', wrap(async (req, res) => {
    const action = String(req.body?.action || '');
    const base = {userId: actor(req), automationId: String(req.params.id), action};
    try {
      if (![...DIRECT_ACTIONS, ...APPROVAL_ACTIONS].includes(action)) throw Object.assign(fail(501, 'This action is not available yet.', 'UNAVAILABLE'), {});
      if (CONFIRM_ACTIONS.includes(action) && req.body?.confirm !== true) throw fail(400, 'Confirm this action to continue.', 'CONFIRMATION_REQUIRED');
      const result = await tx(async db => {
        const automation = await owned(db, req, req.params.id, true);
        const done = (message, extra = {}) => ({message, outcome: 'SUCCESS', ...extra});
        const log = (outcome, detail = {}, extra = {}) => audit(db, req, {...base, outcome, detail, ...extra});

        if (APPROVAL_ACTIONS.includes(action)) {
          let payload = {};
          if (action === 'edit') {
            const title = String(req.body?.title ?? '').trim(); const detail = String(req.body?.detail ?? '').trim();
            if (title.length < 3 || title.length > 120 || detail.length > 300) throw fail(400, 'Enter a title (3-120 characters) and a description up to 300 characters.');
            payload = {title, detail};
          }
          if (automation.state !== 'ACTIVE' && automation.state !== 'PAUSED') throw fail(409, 'Archived automations cannot be changed.');
          const approvalId = crypto.randomUUID();
          try {
            await db.query('SAVEPOINT approval');
            await db.query(`INSERT INTO user_automation_approvals(id,automation_id,user_id,action,payload,requested_by) VALUES($1,$2,$3,$4,$5::jsonb,$6)`, [approvalId, automation.id, automation.user_id, action, JSON.stringify(payload), actor(req)]);
          } catch (error) {
            if (error.code === '23505') { await db.query('ROLLBACK TO SAVEPOINT approval'); throw fail(409, 'This change is already waiting for approval.'); }
            throw error;
          }
          await log('PENDING_APPROVAL', payload, {approvalId});
          return {message: 'Sent for approval. Nothing changes until a second person approves it.', outcome: 'PENDING_APPROVAL', approvalId};
        }

        if (action === 'pause' || action === 'enable') {
          const from = action === 'pause' ? 'ACTIVE' : 'PAUSED';
          if (automation.state !== from) throw fail(409, action === 'pause' ? 'Only an active automation can be paused.' : 'Only a paused automation can be enabled.');
          await db.query('UPDATE user_automations SET state=$1,version=version+1,updated_at=NOW() WHERE id=$2', [action === 'pause' ? 'PAUSED' : 'ACTIVE', automation.id]);
          await log('SUCCESS'); return done(action === 'pause' ? 'Automation paused. It will not run until you enable it.' : 'Automation enabled.');
        }
        if (action === 'archive') {
          if (!['ACTIVE', 'PAUSED'].includes(automation.state)) throw fail(409, 'This automation is already archived.');
          await db.query(`UPDATE user_automations SET state='ARCHIVED',version=version+1,updated_at=NOW() WHERE id=$1`, [automation.id]);
          await log('SUCCESS'); return done('Automation archived. Its run records and audit trail are kept.');
        }
        if (action === 'delete') {
          await db.query(`UPDATE user_automations SET state='DELETED',version=version+1,updated_at=NOW() WHERE id=$1`, [automation.id]);
          await log('SUCCESS'); return done('Automation deleted. Its run records and audit trail are kept.');
        }
        if (action === 'cancel') {
          const run = await latestRun(db, automation.id);
          if (!run || !['PENDING', 'RUNNING'].includes(run.status)) throw fail(409, 'There is no pending or running execution to cancel.');
          await db.query(`UPDATE user_automation_runs SET status='CANCELLED',completed_at=NOW(),updated_at=NOW() WHERE id=$1`, [run.id]);
          await log('SUCCESS', {}, {runId: run.id}); return done('Execution cancelled.');
        }
        if (action === 'retry') {
          if (automation.state !== 'ACTIVE') throw fail(409, 'Enable the automation before retrying it.');
          const run = await latestRun(db, automation.id);
          if (run && ['PENDING', 'RUNNING'].includes(run.status)) throw fail(409, 'An execution is already pending or running.');
          if (!run || !['FAILED', 'CANCELLED'].includes(run.status)) throw fail(409, 'Only a failed or cancelled execution can be retried.');
          const runId = crypto.randomUUID();
          await db.query(`INSERT INTO user_automation_runs(id,automation_id,user_id,status,origin,attempts) VALUES($1,$2,$3,'PENDING','RETRY',$4)`, [runId, automation.id, automation.user_id, Number(run.attempts) + 1]);
          await log('SUCCESS', {previousRunId: run.id}, {runId}); return done('Retry queued. It is waiting to run.', {runId});
        }
        if (action === 'escalate') {
          if (automation.escalated_at) throw fail(409, 'This automation has already been escalated.');
          await db.query('UPDATE user_automations SET escalated_at=NOW(),updated_at=NOW() WHERE id=$1', [automation.id]);
          await log('SUCCESS'); return done('Escalated. An administrator can see it in the approvals queue.');
        }
        if (action === 'duplicate') {
          if (automation.state === 'ARCHIVED') throw fail(409, 'Unarchive is not available; create a new automation instead.');
          const dup = (await db.query(`SELECT 1 FROM user_automations WHERE user_id=$1 AND kind=$2 AND state IN ('ACTIVE','PAUSED') AND title=$3`, [automation.user_id, automation.kind, `${automation.title} (copy)`.slice(0, 120)])).rowCount;
          if (dup) throw fail(409, 'A copy already exists.');
          const id = crypto.randomUUID();
          await db.query('INSERT INTO user_automations(id,user_id,kind,title,detail,settings) VALUES($1,$2,$3,$4,$5,$6::jsonb)', [id, automation.user_id, automation.kind, `${automation.title} (copy)`.slice(0, 120), automation.detail, JSON.stringify(automation.settings || {})]);
          await log('SUCCESS', {copyId: id}); return done('A copy was created.', {id});
        }
        if (action === 'notifications') {
          const settings = {notifyEmail: req.body?.notifyEmail, notifyPush: req.body?.notifyPush};
          if (typeof settings.notifyEmail !== 'boolean' || typeof settings.notifyPush !== 'boolean') throw fail(400, 'Choose email and push notification settings.');
          await db.query(`UPDATE user_automations SET settings=settings||$1::jsonb,version=version+1,updated_at=NOW() WHERE id=$2`, [JSON.stringify(settings), automation.id]);
          await log('SUCCESS', settings); return done('Notification settings saved.');
        }
        throw fail(501, 'This action is not available yet.', 'UNAVAILABLE');
      });
      const row = (await database.query(`${LIST_SQL} WHERE a.id=$1`, [String(req.params.id)])).rows[0];
      res.json({ok: true, ...result, automation: row ? view(row) : null});
    } catch (error) {
      await auditFailure(req, error, base);
      throw error;
    }
  }));

  // ---- second-person approval (administrators, or staff holding the approval permission) ----
  router.get('/automation-approvals', wrap(async (req, res) => {
    if (!(await canApprove(req))) { await auditFailure(req, fail(403, 'Approval permission is required.'), {userId: actor(req), action: 'list-approvals'}); throw fail(403, 'Approval permission is required.'); }
    const rows = (await database.query(`SELECT p.id,p.action,p.status,p.payload,p.requested_by AS "requestedBy",p.decided_by AS "decidedBy",p.decision_note AS "decisionNote",p.created_at AS "createdAt",p.decided_at AS "decidedAt",a.title AS "automationTitle",a.id AS "automationId" FROM user_automation_approvals p JOIN user_automations a ON a.id=p.automation_id ORDER BY (p.status='PENDING') DESC,p.created_at DESC LIMIT 100`)).rows;
    const escalated = (await database.query(`SELECT id,title,user_id AS "userId",escalated_at AS "escalatedAt" FROM user_automations WHERE escalated_at IS NOT NULL AND state<>'DELETED' ORDER BY escalated_at DESC LIMIT 50`)).rows;
    res.json({approvals: rows, escalated});
  }));

  router.post('/automation-approvals/:id/decision', wrap(async (req, res) => {
    const base = {userId: actor(req), approvalId: String(req.params.id), action: 'approval-decision'};
    try {
      if (!(await canApprove(req))) throw fail(403, 'Approval permission is required.');
      const decision = req.body?.decision;
      if (!['APPROVE', 'REJECT'].includes(decision)) throw fail(400, 'Choose approve or reject.');
      const note = String(req.body?.note || '').trim().slice(0, 300);
      const result = await tx(async db => {
        const approval = (await db.query('SELECT * FROM user_automation_approvals WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!approval) throw fail(404, 'Approval request not found.');
        if (approval.status !== 'PENDING') throw fail(409, 'This request has already been decided.');
        if (String(approval.requested_by) === actor(req) || String(approval.user_id) === actor(req)) throw fail(403, 'A different person must approve this change.', 'SELF_APPROVAL');
        const automation = (await db.query('SELECT * FROM user_automations WHERE id=$1 FOR UPDATE', [approval.automation_id])).rows[0];
        const entry = {userId: approval.user_id, automationId: approval.automation_id, approvalId: approval.id};
        if (decision === 'REJECT') {
          await db.query(`UPDATE user_automation_approvals SET status='REJECTED',decided_by=$1,decision_note=$2,decided_at=NOW() WHERE id=$3`, [actor(req), note || null, approval.id]);
          await audit(db, req, {...entry, action: `${approval.action}-rejected`, outcome: 'SUCCESS', detail: {note}});
          return {message: 'Change rejected. Nothing was changed.', status: 'REJECTED'};
        }
        if (!automation || !['ACTIVE', 'PAUSED'].includes(automation.state)) throw fail(409, 'The automation is no longer active, so this change cannot be applied.');
        let applied;
        if (approval.action === 'edit') {
          await db.query('UPDATE user_automations SET title=$1,detail=$2,version=version+1,updated_at=NOW() WHERE id=$3', [approval.payload.title, approval.payload.detail, automation.id]);
          applied = {title: approval.payload.title};
        } else if (approval.action === 'revoke-sessions') {
          const revoked = await db.query('UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"::text=$1 AND revoked_at IS NULL', [String(approval.user_id)]);
          applied = {revokedSessions: revoked.rowCount};
        } else throw fail(501, 'This change type is not available yet.', 'UNAVAILABLE');
        await db.query(`UPDATE user_automation_approvals SET status='APPROVED',decided_by=$1,decision_note=$2,decided_at=NOW(),result=$3::jsonb WHERE id=$4`, [actor(req), note || null, JSON.stringify(applied), approval.id]);
        await audit(db, req, {...entry, action: `${approval.action}-approved`, outcome: 'SUCCESS', detail: applied});
        return {message: 'Change approved and applied.', status: 'APPROVED', applied};
      });
      res.json({ok: true, ...result});
    } catch (error) {
      await auditFailure(req, error, base);
      throw error;
    }
  }));

  return router;
}

module.exports = {createUserAutomationsRouter, KINDS, APPROVAL_ACTIONS, DIRECT_ACTIONS};
