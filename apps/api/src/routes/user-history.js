'use strict';

const fs = require('fs');
const path = require('path');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {TRIGGERS} = require('../automation/user-workflow-catalog');

const MIGRATION = path.join(__dirname, '../../db/migrations/20261203_user_automations.sql');
const CATEGORY = {theft: 'Device Protection', sim: 'Security & Account', backup: 'Cloud Storage & Backup', recovery: 'Device Protection', login: 'Security & Account'};
const STATUS = {PENDING: 'Pending', RUNNING: 'Pending', AWAITING_APPROVAL: 'Pending', AWAITING_DEVICE: 'Pending', UNVERIFIED: 'Pending', EXECUTED: 'Successful', FAILED: 'Failed', CANCELLED: 'Cancelled', REJECTED: 'Cancelled', EXPIRED: 'Cancelled'};
const STATUS_FILTER = {successful: ['EXECUTED'], failed: ['FAILED'], pending: ['PENDING', 'RUNNING', 'AWAITING_APPROVAL', 'AWAITING_DEVICE', 'UNVERIFIED'], cancelled: ['CANCELLED', 'REJECTED', 'EXPIRED']};
const SECURITY_SQL = `(l.outcome IN ('DENIED','PENDING_APPROVAL','FAILED','UNAVAILABLE') OR l.action LIKE 'authorization.%' OR l.action IN ('revoke-sessions','escalate','workflow.activate','workflow.pause','workflow.resume'))`;
const PAGE = 20;
const TRIGGER_TYPE = "r.workflow_snapshot->'definition'->'trigger'->>'type'";
const TITLE = "COALESCE(a.title, r.workflow_snapshot->>'name')";
const categoryOf = row => CATEGORY[row.kind] || TRIGGERS[row.trigger_type]?.group || 'Other';

const fail = (status, message) => Object.assign(new Error(message), {status});
const actor = req => String(req.user?.id ?? req.auth?.userId ?? '');
const day = value => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null);

/**
 * Stages of one execution. Each stage says whether it is done, still ahead, failed, stopped or simply not recorded.
 * A stage is only "done" when a real record proves it, so a request the service accepted is never presented as a completed action.
 */
/**
 * The five stages of a device command, each from its own record. Accepted by R7 is not delivered, delivered is not acknowledged,
 * and acknowledged is not verified: the lock counts as confirmed only when a trusted execution result arrived.
 */
function deviceStages(run, link, grant) {
  const wait = run.status === 'FAILED' || run.status === 'CANCELLED' || run.status === 'REJECTED' || run.status === 'EXPIRED' ? 'not_recorded' : 'pending';
  const failedWhy = link?.state === 'FAILED' ? `Failed: ${link.result_code || 'the device could not carry it out'}.` : link?.state === 'EXPIRED' ? 'The command expired before the device received it.' : null;
  return [
    {key: 'authorized', label: 'Authorized', ...(grant ? {state: 'done', at: grant.created_at, detail: 'You approved this one execution with multi-factor verification. The approval is single-use.'} : {state: wait, at: null, detail: 'Waiting for your approval with multi-factor verification.'})},
    {key: 'command_queued', label: 'Command queued', ...(link?.queued_at ? {state: 'done', at: link.queued_at, detail: 'The device command service accepted the lock request. Accepted does not mean locked.'}
      : link?.state === 'FAILED' && !link.delivered_at ? {state: 'failed', at: link.failed_at, detail: `The device command service refused the request (${link.result_code || 'denied'}).`} : {state: wait, at: null, detail: 'Not queued yet.'})},
    {key: 'delivered', label: 'Delivered', ...(link?.delivered_at ? {state: 'done', at: link.delivered_at, detail: 'The verified device agent received the command.'}
      : failedWhy && link?.queued_at ? {state: 'failed', at: link.failed_at, detail: failedWhy} : {state: wait, at: null, detail: 'The device has not received the command.'})},
    {key: 'device_ack', label: 'Acknowledged', ...(link?.acknowledged_at ? {state: 'done', at: link.acknowledged_at, detail: 'The device agent returned its signed receipt.'}
      : link?.state === 'FAILED' && link.delivered_at ? {state: 'failed', at: link.failed_at, detail: failedWhy} : {state: wait, at: null, detail: 'No receipt from the device yet.'})},
    {key: 'verified', label: 'Verified', ...(link?.verified_at ? {state: 'done', at: link.verified_at, detail: 'A trusted execution result confirms the lock.'}
      : link?.state === 'ACKNOWLEDGED' && link.result_code === 'LOCK_NOT_CONFIRMED' ? {state: 'pending', at: null, detail: 'The device reported its result, but it could not confirm that Android locked the device (for example, no secure lock credential is set). See the audit records for the reasons.'}
      : link?.state === 'ACKNOWLEDGED' ? {state: 'pending', at: null, detail: 'Not verified. The device acknowledged the command, but nothing has confirmed that the operating system locked.'} : {state: wait, at: null, detail: 'Nothing has verified the lock.'})},
  ];
}

function timeline(run, deviceOwned, auditRows, device = null) {
  const finished = ['EXECUTED', 'FAILED', 'CANCELLED', 'REJECTED', 'EXPIRED'].includes(run.status);
  const ahead = finished ? 'not_recorded' : 'pending';
  const origin = {TRIGGER: 'Started by a trigger event.', RETRY: 'Retried by you.', MANUAL: 'Started manually.'}[run.origin] || 'Started.';
  const stages = [
    {key: 'trigger', label: 'Trigger received', state: 'done', at: run.created_at, detail: origin},
    {key: 'ownership', label: 'Ownership verified', ...(run.device_id
      ? deviceOwned ? {state: 'done', at: null, detail: 'The device is registered to your account.'} : {state: 'not_recorded', at: null, detail: 'The device is no longer on your account, so this cannot be shown.'}
      : {state: 'not_recorded', at: null, detail: 'This run is not tied to a device, so no ownership check is recorded.'})},
    {key: 'requested', label: 'Action requested', state: 'done', at: run.created_at, detail: 'Queued for execution. Queued is not a result.'},
    {key: 'accepted', label: 'Accepted by the service', ...(run.accepted_at ? {state: 'done', at: run.accepted_at, detail: 'The service took the request.'} : {state: ahead, at: null, detail: finished ? 'No acceptance was recorded.' : 'Not accepted yet.'})},
    {key: 'delivered', label: 'Delivered to the device', ...(run.delivered_at ? {state: 'done', at: run.delivered_at, detail: 'The command reached the device service.'} : {state: ahead, at: null, detail: finished ? 'No delivery was recorded.' : 'Not delivered yet.'})},
  ];
  if (run.status === 'EXECUTED' && run.handler && run.confirmed_at) {
    stages.push({key: 'acknowledged', label: 'Execution confirmed', state: 'done', at: run.confirmed_at, detail: `Result acknowledged by the ${run.handler} handler.`});
    stages.push({key: 'completed', label: 'Completed', state: 'done', at: run.completed_at, detail: 'The action finished and its result was confirmed.'});
  } else if (run.status === 'FAILED') {
    stages.push({key: 'acknowledged', label: 'Execution confirmed', state: 'failed', at: null, detail: run.error_message || 'The execution failed.'});
    stages.push({key: 'completed', label: 'Completed', state: 'failed', at: run.completed_at, detail: 'Not completed.'});
  } else if (['CANCELLED', 'REJECTED', 'EXPIRED'].includes(run.status)) {
    const why = {CANCELLED: 'Cancelled', REJECTED: 'Rejected before it ran', EXPIRED: 'The approval expired'}[run.status];
    stages.push({key: 'acknowledged', label: 'Execution confirmed', state: 'stopped', at: null, detail: `${why}. It was not confirmed.`});
    stages.push({key: 'completed', label: 'Completed', state: 'stopped', at: run.completed_at, detail: `${why}. Nothing was completed.`});
  } else {
    stages.push({key: 'acknowledged', label: 'Execution confirmed', state: 'pending', at: null, detail: 'Waiting for the action handler to confirm.'});
    stages.push({key: 'completed', label: 'Completed', state: 'pending', at: null, detail: 'Not completed yet.'});
  }
  if (run.approval_id || ['AWAITING_APPROVAL', 'REJECTED', 'EXPIRED'].includes(run.status)) {
    const approval = run.status === 'AWAITING_APPROVAL' ? {state: 'pending', detail: 'Waiting for your approval. Nothing runs until you approve.'}
      : run.status === 'REJECTED' ? {state: 'stopped', detail: 'You rejected this execution.'}
      : run.status === 'EXPIRED' ? {state: 'stopped', detail: 'The approval expired before you decided.'}
      : {state: 'done', detail: 'You approved this execution.'};
    stages.splice(3, 0, {key: 'approval', label: 'Approval', at: null, ...approval});
  }
  if (device && (device.link || device.grant)) {
    const generic = new Set(['accepted', 'delivered', 'acknowledged', 'completed']);
    const kept = stages.filter(stage => !generic.has(stage.key));
    const done = stages.find(stage => stage.key === 'completed');
    stages.length = 0;
    stages.push(...kept, ...deviceStages(run, device.link, device.grant),
      {...done, ...(run.status === 'UNVERIFIED' ? {state: 'pending', detail: 'Not completed: the device acknowledged the command, but the lock is not verified.'} : run.status === 'AWAITING_DEVICE' ? {state: 'pending', detail: 'Not completed: waiting for the device.'} : {})});
  }
  stages.push({key: 'audit', label: 'Audit record created', ...(auditRows.length
    ? {state: 'done', at: auditRows[0].createdAt, detail: `${auditRows.length} audit record(s) for this execution.`}
    : {state: 'not_recorded', at: null, detail: 'No audit record is linked to this execution.'})});
  return stages;
}

/** What each automation has done, from real records only: executions, security activity and audit records. */
function createUserHistoryRouter(database = pool, authenticate = requireAuth) {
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
  const wrap = fn => async (req, res) => {
    try { await ensure(); await fn(req, res); }
    catch (error) {
      if (res.headersSent) return;
      if (error.status) return res.status(error.status).json({error: error.message});
      console.error('[user-history]', error.message);
      res.status(503).json({error: 'The request could not be completed. Please retry.'});
    }
  };

  router.use('/automation-history', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  // Filters shared by executions: date range, automation name, device, status, category, action type (handler).
  function runFilters(req, skipStatus) {
    const params = [actor(req)]; const where = ['r.user_id=$1'];
    const push = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
    const from = day(req.query.from); const to = day(req.query.to);
    if (from) push('COALESCE(r.completed_at, r.created_at) >= ?::date', from);
    if (to) push(`COALESCE(r.completed_at, r.created_at) < (?::date + INTERVAL '1 day')`, to);
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q) push(`${TITLE} ILIKE ('%' || ? || '%')`, q);
    if (req.query.deviceId) push('r.device_id = ?', String(req.query.deviceId));
    const kinds = Object.keys(CATEGORY).filter(kind => CATEGORY[kind] === req.query.category);
    if (req.query.category) {
      const triggerIds = Object.keys(TRIGGERS).filter(id => TRIGGERS[id].group === req.query.category);
      params.push(kinds.length ? kinds : ['none']); params.push(triggerIds.length ? triggerIds : ['none']);
      where.push(`(a.kind = ANY($${params.length - 1}::text[]) OR ${TRIGGER_TYPE} = ANY($${params.length}::text[]))`);
    }
    if (req.query.handler) push('r.handler = ?', String(req.query.handler));
    const statuses = STATUS_FILTER[String(req.query.status || '')];
    if (!skipStatus && statuses) { params.push(statuses); where.push(`r.status = ANY($${params.length}::text[])`); }
    return {params, where: where.join(' AND ')};
  }
  const RUN_FROM = `FROM user_automation_runs r LEFT JOIN user_automations a ON a.id=r.automation_id LEFT JOIN devices d ON d.id=r.device_id AND d."userId"=r.user_id`;

  router.get('/automation-history', wrap(async (req, res) => {
    const section = ['executions', 'security', 'audit'].includes(req.query.section) ? req.query.section : 'executions';
    const offset = Math.max(0, Math.min(100000, Number.parseInt(req.query.offset, 10) || 0));

    // Counts for the section tabs, from the same filters (status excluded so each tab shows its own total).
    const base = runFilters(req, true);
    const counts = (await database.query(`SELECT r.status, COUNT(*)::int AS n ${RUN_FROM} WHERE ${base.where} GROUP BY r.status`, base.params)).rows;
    const by = Object.fromEntries(counts.map(row => [row.status, row.n]));
    const tally = {
      executions: counts.reduce((sum, row) => sum + row.n, 0), successful: by.EXECUTED || 0, failed: by.FAILED || 0, pending: (by.PENDING || 0) + (by.RUNNING || 0), cancelled: by.CANCELLED || 0,
    };
    const facets = {handlers: (await database.query(`SELECT DISTINCT handler FROM user_automation_runs WHERE user_id=$1 AND handler IS NOT NULL ORDER BY handler`, [actor(req)])).rows.map(row => row.handler)};

    if (section === 'executions') {
      const filters = runFilters(req, false);
      const total = Number((await database.query(`SELECT COUNT(*) AS n ${RUN_FROM} WHERE ${filters.where}`, filters.params)).rows[0].n);
      const rows = (await database.query(
        `SELECT r.id,r.status,r.origin,r.attempts,r.error_message,r.created_at,r.completed_at,r.handler,r.confirmed_at,r.device_id,d.name AS device_name,a.id AS automation_id,r.workflow_id,${TITLE} AS title,a.kind,${TRIGGER_TYPE} AS trigger_type
           ${RUN_FROM} WHERE ${filters.where} ORDER BY COALESCE(r.completed_at, r.created_at) DESC, r.id LIMIT ${PAGE} OFFSET ${offset}`, filters.params)).rows;
      return res.json({section, total, offset, pageSize: PAGE, counts: tally, facets, items: rows.map(row => ({
        id: row.id, automationId: row.automation_id, workflowId: row.workflow_id, automation: row.title, category: categoryOf(row), deviceName: row.device_name || null, origin: row.origin, attempts: row.attempts,
        // Successful only when the handler confirmed it; an EXECUTED row without confirmation is shown as pending.
        status: row.status === 'EXECUTED' && !(row.handler && row.confirmed_at) ? 'Pending' : STATUS[row.status],
        errorMessage: row.error_message, startedAt: row.created_at, completedAt: row.completed_at, handler: row.handler,
        durationMs: row.completed_at ? Math.max(0, new Date(row.completed_at) - new Date(row.created_at)) : null,
      }))});
    }

    // Security activity and audit records come from the append-only audit trail.
    const params = [actor(req)]; const where = ['l.user_id=$1'];
    const from = day(req.query.from); const to = day(req.query.to);
    if (from) { params.push(from); where.push(`l.created_at >= $${params.length}::date`); }
    if (to) { params.push(to); where.push(`l.created_at < ($${params.length}::date + INTERVAL '1 day')`); }
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q) { params.push(q); where.push(`(a.title ILIKE ('%' || $${params.length} || '%') OR l.action ILIKE ('%' || $${params.length} || '%'))`); }
    if (req.query.category) { const kinds = Object.keys(CATEGORY).filter(kind => CATEGORY[kind] === req.query.category); params.push(kinds.length ? kinds : ['none']); where.push(`a.kind = ANY($${params.length}::text[])`); }
    if (section === 'security') where.push(SECURITY_SQL);
    const clause = where.join(' AND ');
    const from_ = 'FROM user_automation_audit l LEFT JOIN user_automations a ON a.id=l.automation_id';
    const total = Number((await database.query(`SELECT COUNT(*) AS n ${from_} WHERE ${clause}`, params)).rows[0].n);
    const rows = (await database.query(`SELECT l.id,l.action,l.outcome,l.actor_id,l.actor_role,l.approval_id,l.run_id,l.created_at,a.title,a.kind ${from_} WHERE ${clause} ORDER BY l.created_at DESC, l.id LIMIT ${PAGE} OFFSET ${offset}`, params)).rows;
    res.json({section, total, offset, pageSize: PAGE, counts: tally, facets, items: rows.map(row => ({
      id: row.id, action: row.action, outcome: row.outcome, automation: row.title || null, category: row.kind ? CATEGORY[row.kind] : null,
      // "Who initiated or authorized": you, or another person acting in a role (for example an approver).
      by: row.actor_id === actor(req) ? 'You' : (row.actor_role || 'Another person'), approvalId: row.approval_id, runId: row.run_id, at: row.created_at,
    }))});
  }));

  // Everything recorded for this user, as one file. The export itself is written to the audit trail.
  router.get('/automation-history/export', wrap(async (req, res) => {
    const me = actor(req);
    const executions = (await database.query(
      `SELECT r.id,${TITLE} AS automation,r.workflow_id AS "workflowId",r.status,r.origin,r.attempts,r.error_message AS "errorMessage",r.handler,r.device_id AS "deviceId",r.created_at AS "startedAt",r.accepted_at AS "acceptedAt",r.delivered_at AS "deliveredAt",r.confirmed_at AS "confirmedAt",r.completed_at AS "completedAt"
         FROM user_automation_runs r LEFT JOIN user_automations a ON a.id=r.automation_id WHERE r.user_id=$1 ORDER BY r.created_at DESC LIMIT 5000`, [me])).rows;
    const auditRecords = (await database.query(
      `SELECT l.id,l.action,l.outcome,l.actor_role AS "actorRole",(l.actor_id=$1) AS "byYou",l.automation_id AS "automationId",l.run_id AS "runId",l.approval_id AS "approvalId",l.created_at AS "at"
         FROM user_automation_audit l WHERE l.user_id=$1 ORDER BY l.created_at DESC LIMIT 5000`, [me])).rows;
    await database.query(
      `INSERT INTO user_automation_audit(id,user_id,automation_id,actor_id,actor_role,action,outcome,detail) VALUES($1,$2,NULL,$2,$3,'history.export','SUCCESS',$4::jsonb)`,
      [require('crypto').randomUUID(), me, String(req.user?.role || '').toUpperCase() || null, JSON.stringify({executions: executions.length, auditRecords: auditRecords.length})]);
    res.set('Content-Disposition', 'attachment; filename="automation-history.json"');
    res.json({exportedAt: new Date().toISOString(), note: 'A run counts as successful only when its status is EXECUTED with a handler and confirmedAt.', executions, auditRecords});
  }));

  router.get('/automation-history/executions/:id', wrap(async (req, res) => {
    const run = (await database.query(
      `SELECT r.*, ${TITLE} AS title, a.kind, ${TRIGGER_TYPE} AS trigger_type, a.id AS automation_id, d.name AS device_name, (d.id IS NOT NULL) AS device_owned ${RUN_FROM} WHERE r.id=$1 AND r.user_id=$2`, [String(req.params.id), actor(req)])).rows[0];
    if (!run) throw fail(404, 'Execution not found.');
    const audit = (await database.query(`SELECT id,action,outcome,actor_id,actor_role,approval_id,created_at AS "createdAt" FROM user_automation_audit WHERE run_id=$1 AND user_id=$2 ORDER BY created_at`, [run.id, actor(req)])).rows;
    const confirmed = run.status === 'EXECUTED' && run.handler && run.confirmed_at;
    const deviceLink = (await database.query('SELECT * FROM user_automation_device_commands WHERE run_id=$1 ORDER BY step_position LIMIT 1', [run.id])).rows[0] || null;
    const deviceGrant = (await database.query('SELECT created_at FROM user_automation_grants WHERE run_id=$1 LIMIT 1', [run.id])).rows[0] || null;
    const stageNote = {AWAITING_DEVICE: 'Waiting for the device to receive and acknowledge the command.', UNVERIFIED: 'The device acknowledged the command. The operating system lock has not been verified, so this is not shown as completed.'}[run.status] || null;
    const steps = (await database.query('SELECT position,action_type AS "actionType",status,error_code AS "errorCode",error_message AS "errorMessage",attempts,started_at AS "startedAt",finished_at AS "finishedAt" FROM user_automation_run_steps WHERE run_id=$1 ORDER BY position', [run.id])).rows;
    const transitions = (await database.query('SELECT from_status AS "from",to_status AS "to",actor,detail,created_at AS "at" FROM user_automation_run_events WHERE run_id=$1 ORDER BY created_at, id', [run.id])).rows;
    res.json({execution: {
      id: run.id, automationId: run.automation_id, workflowId: run.workflow_id, automation: run.title, category: categoryOf(run), deviceName: run.device_name || null, origin: run.origin, attempts: run.attempts,
      status: run.status === 'EXECUTED' && !confirmed ? 'Pending' : STATUS[run.status], stageNote, completed: Boolean(confirmed), errorMessage: run.error_message, startedAt: run.created_at, completedAt: run.completed_at,
    }, timeline: timeline(run, Boolean(run.device_owned), audit, {link: deviceLink, grant: deviceGrant}), steps, transitions, audit: audit.map(row => ({id: row.id, action: row.action, outcome: row.outcome, by: row.actor_id === actor(req) ? 'You' : (row.actor_role || 'Another person'), approvalId: row.approval_id, at: row.createdAt}))});
  }));

  return router;
}

module.exports = {createUserHistoryRouter, timeline};
