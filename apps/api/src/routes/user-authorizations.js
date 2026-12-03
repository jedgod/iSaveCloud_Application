'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {requireRecentAuthentication} = require('../lib/recent-auth');
const {validateDefinition} = require('../automation/user-workflow-catalog');
const {resolve: resolveSettings} = require('../automation/user-automation-settings');
const {assertCanActivateWorkflow} = require('../automation/user-automation-plan');

const MIGRATION = path.join(__dirname, '../../db/migrations/20261203_user_automations.sql');
const EXPIRY_HOURS = 24;
const MFA_WINDOW_MS = 5 * 60 * 1000; // the same window R7's policy enforces for sensitive commands
const {getCurrentDeviceId} = require('../lib/same-device');

const fail = (status, message, code) => Object.assign(new Error(message), {status, code});
const role = req => String(req.user?.role || '').toUpperCase();
const actor = req => String(req.user?.id ?? req.auth?.userId ?? '');
const STATUS_SQL = `CASE WHEN a.status='PENDING' AND a.expires_at<=NOW() THEN 'EXPIRED' ELSE a.status END`;

/**
 * Authorizations: actions that need an explicit "yes" from the right person.
 *  - Approving needs fresh verification (recent sign-in, or MFA on accounts that have it). The server decides that, not the browser.
 *  - A notification is never an approval: nothing here is decided by opening, reading or tapping a message.
 *  - Decided requests are immutable; they are the approval history.
 */
function createUserAuthorizationsRouter(database = pool, authenticate = requireAuth, verify = requireRecentAuthentication) {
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

  const audit = (db, req, entry) => db.query(
    `INSERT INTO user_automation_audit(id,user_id,automation_id,actor_id,actor_role,action,outcome,detail) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
    [crypto.randomUUID(), entry.ownerId || actor(req), entry.id || null, actor(req), role(req) || null, entry.action, entry.outcome, JSON.stringify(entry.detail || {})],
  );
  const wrap = fn => async (req, res) => {
    try { await ensure(); await fn(req, res); }
    catch (error) {
      if (res.headersSent) return;
      if (error.status) return res.status(error.status).json({error: error.message, code: error.code});
      console.error('[user-authorizations]', error.message);
      res.status(503).json({error: 'The request could not be completed. Please retry.'});
    }
  };
  async function tx(fn) {
    const client = await database.connect();
    try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  const view = (row, me) => ({
    id: row.id, kind: row.kind, action: row.action, title: row.title, requestingWorkflow: row.requesting_workflow, deviceName: row.device_name,
    reason: row.reason, status: row.status, verification: row.verification, createdAt: row.created_at, expiresAt: row.expires_at, decidedAt: row.decided_at,
    decisionNote: row.decision_note, mine: row.owner_id === me, canDecide: row.approver_id === me && row.status === 'PENDING',
    canCancel: row.owner_id === me && row.status === 'PENDING', requesterName: row.owner_name || null, approverName: row.approver_name || null,
    details: row.details,
  });
  const SELECT = `SELECT a.*, ${STATUS_SQL} AS status, uo.name AS owner_name, ua.name AS approver_name FROM user_authorizations a
    LEFT JOIN users uo ON uo.id::text=a.owner_id LEFT JOIN users ua ON ua.id::text=a.approver_id`;
  async function involved(db, req, lock = false) {
    const row = (await db.query(`${SELECT} WHERE a.id=$1 AND (a.owner_id=$2 OR a.approver_id=$2)${lock ? ' FOR UPDATE OF a' : ''}`, [String(req.params.id), actor(req)])).rows[0];
    if (!row) throw fail(404, 'Request not found.');
    return row;
  }

  const settingsOf = async (db, userId) => resolveSettings((await db.query('SELECT settings FROM user_automation_settings WHERE user_id=$1', [userId])).rows[0]?.settings);

  const runEvent = (db, runId, from, to, detail, who) => db.query(
    `INSERT INTO user_automation_run_events(id,run_id,from_status,to_status,actor,detail) VALUES($1,$2,$3,$4,$5,$6::jsonb)`, [crypto.randomUUID(), runId, from, to, `user:${who}`.slice(0, 80), JSON.stringify(detail)]);

  router.use('/automation-authorizations', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  router.get('/automation-authorizations', wrap(async (req, res) => {
    const rows = (await database.query(`${SELECT} WHERE a.owner_id=$1 OR a.approver_id=$1 ORDER BY (a.status='PENDING' AND a.expires_at>NOW()) DESC, a.created_at DESC LIMIT 100`, [actor(req)])).rows;
    res.json({authorizations: rows.map(row => view(row, actor(req)))});
  }));

  // Trusted contacts of the signed-in user, and whether each has a verified account that can approve.
  router.get('/automation-authorizations/contacts', wrap(async (req, res) => {
    const rows = (await database.query(
      `SELECT c.id, c.name, c.relationship, EXISTS (SELECT 1 FROM users u WHERE lower(u.email)=lower(c.email) AND u.id::text<>c."userId" AND COALESCE(u.email_verified,FALSE)=TRUE) AS "hasAccount"
         FROM trusted_contacts c WHERE c."userId"=$1 ORDER BY c.name LIMIT 50`, [actor(req)])).rows;
    res.json({contacts: rows});
  }));

  router.get('/automation-authorizations/:id', wrap(async (req, res) => {
    const row = await involved(database, req);
    const history = (await database.query(`SELECT id,action,outcome,actor_role AS "actorRole",created_at AS "createdAt" FROM user_automation_audit WHERE automation_id=$1 ORDER BY created_at`, [row.id])).rows;
    res.json({authorization: view(row, actor(req)), history});
  }));

  // The owner asks a trusted contact (who must hold a verified iSaveCloud account) to confirm their part of a recovery process.
  // Approving records the confirmation for that process. It does not unlock, locate or change anything by itself.
  router.post('/automation-authorizations/contact-requests', wrap(async (req, res) => {
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 5 || reason.length > 300) throw fail(400, 'Explain the reason in 5 to 300 characters.');
    const out = await tx(async db => {
      const contact = (await db.query('SELECT id,name,email FROM trusted_contacts WHERE id=$1 AND "userId"=$2', [String(req.body?.trustedContactId ?? ''), actor(req)])).rows[0];
      if (!contact) throw fail(404, 'Trusted contact not found.');
      const approver = contact.email ? (await db.query(`SELECT id::text AS id FROM users WHERE lower(email)=lower($1) AND id::text<>$2 AND COALESCE(email_verified,FALSE)=TRUE`, [contact.email, actor(req)])).rows[0] : null;
      if (!approver) throw fail(409, 'This contact does not have a verified iSaveCloud account yet, so they cannot approve. Ask them to sign up and verify their email first.', 'CONTACT_HAS_NO_ACCOUNT');
      if (!(await settingsOf(db, approver.id)).security.acceptContactRequests) throw fail(409, 'This contact is not accepting confirmation requests right now.', 'CONTACT_NOT_ACCEPTING');
      const device = (await db.query('SELECT id,name FROM devices WHERE id=$1 AND "userId"=$2', [String(req.body?.deviceId ?? ''), actor(req)])).rows[0];
      if (!device) throw fail(400, 'Choose one of your registered devices.', 'DEVICE_NOT_OWNED');
      const dup = (await db.query(`SELECT 1 FROM user_authorizations WHERE owner_id=$1 AND approver_id=$2 AND device_id=$3 AND action='CONTACT_RECOVERY_CONFIRMATION' AND status='PENDING' AND expires_at>NOW()`, [actor(req), approver.id, device.id])).rowCount;
      if (dup) throw fail(409, 'A request for this contact and device is already waiting.');
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO user_authorizations(id,kind,action,owner_id,approver_id,requested_by,title,device_id,device_name,reason,details,expires_at)
         VALUES($1,'TRUSTED_CONTACT','CONTACT_RECOVERY_CONFIRMATION',$2,$3,$2,$4,$5,$6,$7,$8::jsonb,NOW()+($9 * INTERVAL '1 hour'))`,
        [id, actor(req), approver.id, `Recovery confirmation for ${device.name}`.slice(0, 160), device.id, String(device.name).slice(0, 120), reason, JSON.stringify({contactName: contact.name}), EXPIRY_HOURS]);
      await audit(db, req, {id, action: 'authorization.requested', outcome: 'PENDING_APPROVAL', detail: {kind: 'TRUSTED_CONTACT', deviceId: device.id}});
      return id;
    });
    res.status(201).json({id: out, message: 'Request sent. Your contact must approve it with their own verification. It expires in 24 hours.'});
  }));

  // Approving needs fresh verification, enforced by the server before this handler runs. Rejecting is always allowed.
  router.post('/automation-authorizations/:id/decision', (req, res, next) => (req.body?.decision === 'approve' ? verify(req, res, next) : next()), wrap(async (req, res) => {
    const decision = req.body?.decision;
    if (!['approve', 'reject'].includes(decision)) throw fail(400, 'Choose approve or reject.');
    const note = String(req.body?.note ?? '').trim().slice(0, 300) || null;
    const result = await tx(async db => {
      const row = await involved(db, req, true);
      if (row.approver_id !== actor(req)) throw fail(403, 'Only the person asked to approve can decide this request.');
      if (row.status === 'EXPIRED' && new Date(row.expires_at) <= new Date()) {
        await db.query(`UPDATE user_authorizations SET status='EXPIRED' WHERE id=$1 AND status='PENDING'`, [row.id]);
        return {expired: true};
      }
      if (row.status !== 'PENDING') throw fail(409, 'This request has already been decided.');
      const finish = async (status, text) => {
        await db.query(`UPDATE user_authorizations SET status=$1,decided_by=$2,decided_at=NOW(),decision_note=$3 WHERE id=$4`, [status, actor(req), text, row.id]);
        await audit(db, req, {id: row.id, ownerId: row.owner_id, action: `authorization.${status.toLowerCase()}`, outcome: status === 'APPROVED' ? 'SUCCESS' : 'DENIED', detail: {kind: row.kind}});
      };
      if (decision === 'reject') {
        if (row.action === 'APPROVE_EXECUTION') {
          const stopped = await db.query(`UPDATE user_automation_runs SET status='REJECTED',completed_at=NOW(),updated_at=NOW() WHERE id=$1 AND status='AWAITING_APPROVAL' RETURNING id`, [row.details.runId]);
          if (stopped.rowCount) await runEvent(db, row.details.runId, 'AWAITING_APPROVAL', 'REJECTED', {note}, actor(req));
        }
        await finish('REJECTED', note);
        return {status: 'REJECTED', message: 'Request rejected. Nothing was changed.'};
      }
      // Someone who asked for MFA on high-impact changes cannot approve until MFA is set up (their verification step then requires it).
      if ((await settingsOf(db, actor(req))).security.requireMfaForHighImpact) {
        const mfa = (await db.query('SELECT enabled FROM user_mfa_settings WHERE user_id::text=$1', [actor(req)])).rows[0];
        if (!(mfa && (mfa.enabled === true || mfa.enabled === 't'))) throw fail(409, 'Your settings require MFA for high-impact changes, but MFA is not set up. Set it up first.', 'MFA_SETUP_REQUIRED');
      }

      if (row.action === 'APPROVE_EXECUTION') {
        // A device lock needs the owner's fresh MFA, recorded in a single-use grant. The worker later presents that recorded time to R7,
        // which applies its own freshness rule; nothing here can stand in for a newer verification.
        if (row.details?.grantRequired) {
          const target = (await db.query(`SELECT id,device_id,status FROM user_automation_runs WHERE id=$1 AND user_id=$2 FOR UPDATE`, [row.details.runId, row.owner_id])).rows[0];
          if (!target || target.status !== 'AWAITING_APPROVAL' || !target.device_id) { await finish('CANCELLED', 'The execution is no longer waiting for approval.'); return {status: 'CANCELLED', gone: true}; }
          const session = req.auth?.sessionId ? (await db.query(`SELECT last_step_up_at, mfa_verified_at FROM auth_sessions WHERE id=$1 AND "userId"=$2 AND revoked_at IS NULL`, [req.auth.sessionId, actor(req)])).rows[0] : null;
          const mfaAt = session?.mfa_verified_at && session.last_step_up_at && new Date(session.mfa_verified_at).getTime() >= new Date(session.last_step_up_at).getTime() - 1000 ? new Date(session.mfa_verified_at) : null;
          if (!mfaAt) throw fail(409, 'Locking a device needs a fresh multi-factor verification. Verify with your authenticator app, then approve again.', 'MFA_REQUIRED');
          if (Date.now() - mfaAt.getTime() > MFA_WINDOW_MS || mfaAt.getTime() > Date.now() + 1000) throw fail(409, 'Your multi-factor verification is more than 5 minutes old. Verify again, then approve.', 'MFA_STALE');
          const here = getCurrentDeviceId(req);
          if (here && here === target.device_id) throw fail(409, 'You cannot lock the device you are using to approve this. Approve from another device or the web.', 'SAME_DEVICE_RESTRICTED');
          await db.query(
            `INSERT INTO user_automation_grants(id,owner_id,run_id,device_id,action,verification_method,verified_at,current_device_id,approval_id,expires_at) VALUES($1,$2,$3,$4,'LOCK_DEVICE','mfa',$5,$6,$7,$8)`,
            [crypto.randomUUID(), row.owner_id, target.id, target.device_id, mfaAt, here || null, row.id, new Date(mfaAt.getTime() + MFA_WINDOW_MS)]);
        }
        const queued = await db.query(`UPDATE user_automation_runs SET status='PENDING',next_attempt_at=NOW(),approval_id=$2,updated_at=NOW() WHERE id=$1 AND user_id=$3 AND status='AWAITING_APPROVAL' RETURNING id`, [row.details.runId, row.id, row.owner_id]);
        if (!queued.rowCount) { await finish('CANCELLED', 'The execution is no longer waiting for approval.'); return {status: 'CANCELLED', gone: true}; }
        await runEvent(db, row.details.runId, 'AWAITING_APPROVAL', 'PENDING', {approvalId: row.id}, actor(req));
        await finish('APPROVED', note);
        return {status: 'APPROVED', message: 'Approved. The execution is queued and will run when a worker picks it up. It is not complete until its action is confirmed.'};
      }
      if (row.action === 'ENABLE_WORKFLOW') {
        await assertCanActivateWorkflow(db, row.owner_id);
        const workflow = (await db.query(`SELECT * FROM user_automation_workflows WHERE id=$1 AND user_id=$2 AND status<>'ARCHIVED' FOR UPDATE`, [row.workflow_id, row.owner_id])).rows[0];
        const result = workflow ? validateDefinition(workflow.definition) : null;
        const stale = !workflow || !result?.ok || workflow.version !== row.details.version || workflow.tested_version !== workflow.version || workflow.status === 'ACTIVE'
          || String(result.permissions) !== String([...(row.details.acknowledged || [])].sort());
        if (stale) {
          await finish('CANCELLED', 'The workflow changed after this request was made.');
          return {status: 'CANCELLED', stale: true};
        }
        await db.query(`UPDATE user_automation_workflows SET status='ACTIVE',activated_at=NOW(),acknowledged_permissions=$1::jsonb,updated_at=NOW() WHERE id=$2`, [JSON.stringify(row.details.acknowledged), workflow.id]);
        await audit(db, req, {id: workflow.id, ownerId: row.owner_id, action: 'workflow.activate', outcome: 'SUCCESS', detail: {authorizationId: row.id, version: workflow.version}});
        await finish('APPROVED', note);
        return {status: 'APPROVED', message: 'Approved. The workflow is now active. It will run when its trigger events are delivered; it has not run yet.'};
      }
      await finish('APPROVED', note);
      return {status: 'APPROVED', message: 'Approved. Your confirmation is recorded for the recovery process. It does not unlock or change anything by itself.'};
    });
    if (result.expired) throw fail(409, 'This request has expired. Ask for a new one.', 'EXPIRED');
    if (result.stale) throw fail(409, 'The workflow changed after this request was made, so it was cancelled. Request activation again.', 'STALE');
    if (result.gone) throw fail(409, 'This execution is no longer waiting for approval, so the request was cancelled.', 'GONE');
    res.json(result);
  }));

  router.post('/automation-authorizations/:id/cancel', wrap(async (req, res) => {
    if (req.body?.confirm !== true) throw fail(400, 'Confirm to cancel this request.');
    await tx(async db => {
      const row = await involved(db, req, true);
      if (row.owner_id !== actor(req)) throw fail(403, 'Only the person who made the request can cancel it.');
      if (row.status !== 'PENDING') throw fail(409, 'Only a waiting request can be cancelled.');
      await db.query(`UPDATE user_authorizations SET status='CANCELLED',decided_by=$1,decided_at=NOW() WHERE id=$2`, [actor(req), row.id]);
      if (row.action === 'APPROVE_EXECUTION') {
        const stopped = await db.query(`UPDATE user_automation_runs SET status='CANCELLED',completed_at=NOW(),updated_at=NOW() WHERE id=$1 AND status='AWAITING_APPROVAL' RETURNING id`, [row.details.runId]);
        if (stopped.rowCount) await runEvent(db, row.details.runId, 'AWAITING_APPROVAL', 'CANCELLED', {by: 'owner'}, actor(req));
      }
      await audit(db, req, {id: row.id, action: 'authorization.cancelled', outcome: 'SUCCESS'});
    });
    res.json({message: 'Request cancelled.'});
  }));

  return router;
}

module.exports = {createUserAuthorizationsRouter};
