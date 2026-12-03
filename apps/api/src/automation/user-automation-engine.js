'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {pool: defaultPool} = require('../db');
const {TRIGGERS, ACTIONS, validateDefinition} = require('./user-workflow-catalog');
const {validateEvent} = require('./user-automation-events');
const {resolve: resolveSettings} = require('./user-automation-settings');
const {handlers: defaultHandlers} = require('./user-automation-handlers');

const MIGRATION = path.join(__dirname, '../../db/migrations/20261203_user_automations.sql');
const LEASE_SECONDS = 60;
const MAX_EVENT_ATTEMPTS = 5;
const SCHEDULE_GRACE_MINUTES = 60;
const APPROVAL_HOURS = 24;
const WEEKDAY = {Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6};

const fail = (status, message, code) => Object.assign(new Error(message), {status, code});

const schemaReady = new WeakMap();
/** Apply the (idempotent) automation schema once per database pool. */
function ensureSchema(database) {
  if (!schemaReady.has(database)) {
    schemaReady.set(database, (async () => {
      const sql = fs.readFileSync(MIGRATION, 'utf8').replace(/^\s*BEGIN;/i, '').replace(/COMMIT;\s*$/i, '');
      const client = await database.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(60421021)');
        await client.query(sql);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); schemaReady.delete(database); throw error; }
      finally { client.release(); }
    })());
  }
  return schemaReady.get(database);
}

function localParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: timeZone || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short'}).formatToParts(date);
  const get = type => parts.find(part => part.type === type)?.value;
  return {date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')), weekday: WEEKDAY[get('weekday')]};
}
const toMinutes = text => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
function inWindow(date, timeZone, {from, to}) {
  const minutes = localParts(new Date(date), timeZone).minutes;
  const start = toMinutes(from); const end = toMinutes(to);
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/**
 * The automation engine: event ingestion, trigger matching, durable executions, approval, workers and retries.
 *  - Events are validated, owner-checked and de-duplicated, then stored (the table is the outbox).
 *  - The evaluator matches each event to the owner's ACTIVE workflows in one transaction and creates at most one execution per workflow per event.
 *  - Executions are rows in user_automation_runs. Workers claim them with FOR UPDATE SKIP LOCKED and a lease; every write is fenced by the lease.
 *  - A step completes only when its registered handler confirms it, and an execution is EXECUTED only when every step is confirmed.
 *  - Every state change is written to user_automation_run_events (append-only).
 */
function createEngine({database = defaultPool, handlers = defaultHandlers, workerId = crypto.randomUUID(), leaseSeconds = LEASE_SECONDS, now = () => new Date()} = {}) {
  const ready = () => ensureSchema(database);

  const audit = (db, entry) => db.query(
    `INSERT INTO user_automation_audit(id,user_id,automation_id,run_id,approval_id,actor_id,actor_role,action,outcome,detail) VALUES($1,$2,$3,$4,$5,$6,'SYSTEM',$7,$8,$9::jsonb)`,
    [crypto.randomUUID(), entry.userId, entry.automationId || null, entry.runId || null, entry.approvalId || null, `engine:${workerId}`.slice(0, 80), entry.action, entry.outcome, JSON.stringify(entry.detail || {})]);
  const transition = (db, runId, from, to, detail = {}) => db.query(
    `INSERT INTO user_automation_run_events(id,run_id,from_status,to_status,actor,detail) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
    [crypto.randomUUID(), runId, from, to, `engine:${workerId}`.slice(0, 80), JSON.stringify(detail)]);
  const settingsOf = async (db, userId) => resolveSettings((await db.query('SELECT settings FROM user_automation_settings WHERE user_id=$1', [userId])).rows[0]?.settings);
  async function tx(fn) {
    const client = await database.connect();
    try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  // ---- 1. Event ingestion -------------------------------------------------------------------------------------------
  /** Validate, ownership-check and store one event. A repeated idempotency key returns the first event and changes nothing. */
  async function publishEvent(db, {userId, type, payload, source, idempotencyKey, occurredAt}) {
    const uid = String(userId || '');
    if (!uid) throw fail(400, 'userId is required.', 'INVALID_EVENT');
    const key = String(idempotencyKey || '');
    if (key.length < 8 || key.length > 200) throw fail(400, 'idempotencyKey must be 8 to 200 characters.', 'INVALID_EVENT');
    const checked = validateEvent(type, payload, {allowEngine: source === 'engine'});
    if (!checked.ok) throw fail(400, checked.error, 'INVALID_EVENT');
    if (source !== 'engine' && checked.payload.deviceId) {
      const owned = (await db.query('SELECT 1 FROM devices WHERE id=$1 AND "userId"=$2', [checked.payload.deviceId, uid])).rowCount;
      if (!owned) throw fail(400, 'The device is not registered to this account.', 'DEVICE_NOT_OWNED');
    }
    let when = now();
    if (occurredAt) {
      const parsed = new Date(occurredAt);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() < now().getTime() - 7 * 86_400_000 || parsed.getTime() > now().getTime() + 5 * 60_000) throw fail(400, 'occurredAt must be within the last 7 days and not in the future.', 'INVALID_EVENT');
      when = parsed;
    }
    const id = crypto.randomUUID();
    const inserted = await db.query(
      `INSERT INTO user_automation_events(id,user_id,event_type,source,idempotency_key,payload,occurred_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7) ON CONFLICT ON CONSTRAINT user_automation_events_dedupe DO NOTHING RETURNING id`,
      [id, uid, type, String(source || 'service').slice(0, 40), key, JSON.stringify(checked.payload), when]);
    if (inserted.rowCount) return {eventId: id, duplicate: false};
    const first = (await db.query('SELECT id FROM user_automation_events WHERE user_id=$1 AND idempotency_key=$2', [uid, key])).rows[0];
    return {eventId: first.id, duplicate: true};
  }

  /** For code that already holds a transaction (for example a backup status update): a failed publish never breaks the caller. */
  async function publishFromTransaction(client, event) {
    try { await ready(); } catch (error) { console.error('[automation] schema not ready, event not published:', error.message); return null; }
    await client.query('SAVEPOINT automation_event');
    try { const out = await publishEvent(client, event); await client.query('RELEASE SAVEPOINT automation_event'); return out; }
    catch (error) { await client.query('ROLLBACK TO SAVEPOINT automation_event'); console.error('[automation] event not published:', error.message); return null; }
  }

  // ---- 2. Trigger matching ------------------------------------------------------------------------------------------
  async function judge(db, workflow, event, settings) {
    const parsed = validateDefinition(workflow.definition);
    if (!parsed.ok) return {ok: false, reason: 'The workflow definition is no longer valid.'};
    const def = parsed.clean;
    const trigger = def.trigger; const payload = event.payload || {};
    const options = trigger.settings || {};
    const tz = settings.general.timeZone;
    if (options.devices && (!payload.deviceId || !options.devices.includes(payload.deviceId))) return {ok: false, reason: 'The event is for a device this workflow does not cover.'};
    const params = trigger.params || {};
    if (trigger.type === 'BATTERY_LOW' && !(payload.level < params.thresholdPercent)) return {ok: false, reason: `Battery is not below ${params.thresholdPercent}%.`};
    if (trigger.type === 'STORAGE_NEAR_FULL' && !(payload.percent >= params.thresholdPercent)) return {ok: false, reason: `Storage is not at ${params.thresholdPercent}%.`};
    if (trigger.type === 'SUBSCRIPTION_EXPIRING' && !(payload.daysLeft <= params.daysBefore)) return {ok: false, reason: `The plan does not end within ${params.daysBefore} days.`};
    if (options.window && !inWindow(event.occurred_at, tz, options.window)) return {ok: false, reason: `Outside the time window ${options.window.from} to ${options.window.to}.`};
    if (options.frequency) {
      const recent = await db.query(
        `SELECT 1 FROM user_automation_runs WHERE workflow_id=$1 AND status NOT IN ('REJECTED','EXPIRED','CANCELLED') AND created_at > NOW() - ($2 * INTERVAL '1 hour') AND ($3::text IS NULL OR device_id=$3) LIMIT 1`,
        [workflow.id, options.frequency.hours, payload.deviceId || null]);
      if (recent.rowCount) return {ok: false, reason: `It already ran within the last ${options.frequency.hours} hours.`};
    }
    const deviceRow = payload.deviceId ? (await db.query(`SELECT to_jsonb(d) AS row FROM devices d WHERE d.id=$1 AND d."userId"=$2`, [payload.deviceId, workflow.user_id])).rows[0]?.row : null;
    for (const condition of def.conditions) {
      if (condition.type === 'OWNERSHIP_VERIFIED' && !deviceRow) return {ok: false, reason: 'Device ownership could not be verified.'};
      if (condition.type === 'PROTECTION_ELIGIBLE' && !(deviceRow && String(deviceRow.remoteLockEnabled) === 'true')) return {ok: false, reason: 'The device is not eligible for protection.'};
      if (condition.type === 'HIGH_RISK' && payload.risk !== 'HIGH') return {ok: false, reason: 'The risk level is not high.'};
      if (condition.type === 'OUTSIDE_QUIET_HOURS' && settings.execution.quietHoursEnabled && inWindow(event.occurred_at, tz, {from: settings.execution.quietFrom, to: settings.execution.quietTo})) return {ok: false, reason: 'It is within your quiet hours.'};
    }
    const today = (await db.query(`SELECT COUNT(*) AS n FROM user_automation_runs WHERE user_id=$1 AND workflow_id IS NOT NULL AND created_at > NOW() - INTERVAL '24 hours' AND status NOT IN ('REJECTED','EXPIRED','CANCELLED')`, [workflow.user_id])).rows[0].n;
    if (Number(today) >= settings.execution.maxRunsPerDay) return {ok: false, reason: `Your daily limit of ${settings.execution.maxRunsPerDay} runs is reached.`};
    return {ok: true, def};
  }

  async function createExecution(client, workflow, event, settings, def) {
    const sensitive = def.actions.some(action => ACTIONS[action.type]?.sensitive);
    const ask = settings.general.defaultBehavior === 'ask';
    const status = ask ? 'AWAITING_APPROVAL' : 'PENDING';
    const runId = crypto.randomUUID();
    const root = `${workflow.id}:${event.id}`;
    const inserted = await client.query(
      `INSERT INTO user_automation_runs(id,automation_id,user_id,status,origin,attempts,workflow_id,workflow_version,workflow_snapshot,event_id,device_id,idempotency_root,next_attempt_at,max_attempts,retry_delay_seconds,sensitive)
       VALUES($1,NULL,$2,$3,'TRIGGER',0,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (workflow_id, event_id) WHERE workflow_id IS NOT NULL AND event_id IS NOT NULL DO NOTHING RETURNING id`,
      [runId, workflow.user_id, status, workflow.id, workflow.version, JSON.stringify({name: workflow.name, definition: def}), event.id, event.payload?.deviceId || null, root, ask ? null : now(),
        sensitive ? 1 : 1 + settings.execution.maxAttempts, settings.execution.retryDelayMinutes * 60, sensitive]);
    if (!inserted.rowCount) return null;
    for (const [position, action] of def.actions.entries()) {
      await client.query(`INSERT INTO user_automation_run_steps(id,run_id,position,action_type,idempotency_key) VALUES($1,$2,$3,$4,$5)`, [crypto.randomUUID(), runId, position, action.type, `${root}:${position}:${action.type}`]);
    }
    await transition(client, runId, null, status, {eventId: event.id, eventType: event.event_type, workflowVersion: workflow.version});
    if (ask) {
      const approvalId = crypto.randomUUID();
      await client.query(
        `INSERT INTO user_authorizations(id,kind,action,owner_id,approver_id,requested_by,title,requesting_workflow,device_id,reason,details,expires_at)
         VALUES($1,'PERSONAL','APPROVE_EXECUTION',$2,$2,$2,$3,$4,$5,$6,$7::jsonb,NOW()+($8 * INTERVAL '1 hour'))`,
        [approvalId, workflow.user_id, `Run "${workflow.name}"`.slice(0, 160), workflow.name.slice(0, 160), event.payload?.deviceId || null,
          `Triggered by ${event.event_type.replace(/_/g, ' ').toLowerCase()}. Approve to let it run.`.slice(0, 300), JSON.stringify({runId, eventId: event.id}), APPROVAL_HOURS]);
      await client.query('UPDATE user_automation_runs SET approval_id=$1 WHERE id=$2', [approvalId, runId]);
      await audit(client, {userId: workflow.user_id, automationId: approvalId, action: 'authorization.requested', outcome: 'PENDING_APPROVAL', detail: {runId}});
    }
    await audit(client, {userId: workflow.user_id, runId, action: 'engine.matched', outcome: ask ? 'PENDING_APPROVAL' : 'SUCCESS', detail: {workflowId: workflow.id, eventId: event.id, eventType: event.event_type}});
    return runId;
  }

  async function evaluateEvent(client, event, {onlyWorkflowId} = {}) {
    const settings = await settingsOf(client, event.user_id);
    const workflows = (await client.query(
      `SELECT * FROM user_automation_workflows WHERE user_id=$1 AND status='ACTIVE' AND definition->'trigger'->>'type'=$2 ORDER BY created_at`, [event.user_id, event.event_type])).rows
      .filter(workflow => !onlyWorkflowId || workflow.id === onlyWorkflowId);
    const matched = []; const skipped = [];
    for (const workflow of workflows) {
      const verdict = await judge(client, workflow, event, settings);
      if (!verdict.ok) {
        skipped.push({workflowId: workflow.id, name: workflow.name, reason: verdict.reason});
        await audit(client, {userId: workflow.user_id, automationId: workflow.id, action: 'engine.not_matched', outcome: 'DENIED', detail: {eventId: event.id, eventType: event.event_type, reason: verdict.reason}});
        continue;
      }
      const runId = await createExecution(client, workflow, event, settings, verdict.def);
      if (runId) matched.push({workflowId: workflow.id, runId});
    }
    return {matched, skipped};
  }

  /** Take the oldest unprocessed event and match it. Claim, matching and the result are one transaction, so a crash leaves the event untouched. */
  async function evaluateNextEvent() {
    await ready();
    let claimedId = null;
    try {
      return await tx(async client => {
        const event = (await client.query(`SELECT * FROM user_automation_events WHERE status='RECEIVED' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
        if (!event) return null;
        claimedId = event.id;
        const result = await evaluateEvent(client, event, event.event_type === 'SCHEDULE' ? {onlyWorkflowId: event.payload?.workflowId} : {});
        await client.query(`UPDATE user_automation_events SET status=$1,matched_count=$2,processed_at=NOW(),attempts=attempts+1 WHERE id=$3`, [result.matched.length ? 'MATCHED' : 'NO_MATCH', result.matched.length, event.id]);
        return {eventId: event.id, ...result};
      });
    } catch (error) {
      if (claimedId) await database.query(`UPDATE user_automation_events SET attempts=attempts+1,last_error=$2,status=CASE WHEN attempts+1>=$3 THEN 'FAILED' ELSE status END WHERE id=$1`, [claimedId, String(error.message).slice(0, 300), MAX_EVENT_ATTEMPTS]);
      throw error;
    }
  }

  /** Test & Simulation: what would happen for this event? Nothing is created, queued or executed. */
  async function simulate(userId, workflowId, input) {
    await ready();
    const workflow = (await database.query(`SELECT * FROM user_automation_workflows WHERE id=$1 AND user_id=$2 AND status<>'ARCHIVED'`, [String(workflowId), String(userId)])).rows[0];
    if (!workflow) throw fail(404, 'Workflow not found.');
    const checked = validateEvent(input?.type, input?.payload, {allowEngine: true});
    if (!checked.ok) throw fail(400, checked.error, 'INVALID_EVENT');
    if (workflow.definition?.trigger?.type !== input.type) return {wouldRun: false, reason: 'This event type is not the workflow trigger.', steps: []};
    if (checked.payload.deviceId && !(await database.query('SELECT 1 FROM devices WHERE id=$1 AND "userId"=$2', [checked.payload.deviceId, String(userId)])).rowCount) throw fail(400, 'The device is not registered to this account.', 'DEVICE_NOT_OWNED');
    const settings = await settingsOf(database, userId);
    const verdict = await judge(database, workflow, {id: 'simulation', event_type: input.type, payload: checked.payload, occurred_at: now()}, settings);
    if (!verdict.ok) return {wouldRun: false, reason: verdict.reason, steps: []};
    return {
      wouldRun: true, needsApproval: settings.general.defaultBehavior === 'ask', executed: false,
      steps: verdict.def.actions.map(action => ({action: ACTIONS[action.type].label, type: action.type, handlerRegistered: typeof handlers[action.type] === 'function', sensitive: Boolean(ACTIONS[action.type].sensitive)})),
    };
  }

  // ---- 3. Execution workers -----------------------------------------------------------------------------------------
  async function claimRun() {
    await ready();
    return tx(async client => {
      const row = (await client.query(
        `SELECT id,status,attempts,max_attempts,user_id FROM user_automation_runs WHERE workflow_id IS NOT NULL AND ((status='PENDING' AND next_attempt_at<=NOW()) OR (status='RUNNING' AND lease_until<NOW()))
          ORDER BY COALESCE(next_attempt_at, created_at) LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
      if (!row) return null;
      if (row.status === 'RUNNING' && row.attempts >= row.max_attempts) {
        await client.query(`UPDATE user_automation_runs SET status='FAILED',error_code='LEASE_EXPIRED',error_message='The worker stopped before finishing and no attempts remain.',completed_at=NOW(),lease_owner=NULL,lease_until=NULL,updated_at=NOW() WHERE id=$1`, [row.id]);
        await transition(client, row.id, 'RUNNING', 'FAILED', {reason: 'lease expired, attempts exhausted'});
        await audit(client, {userId: row.user_id, runId: row.id, action: 'engine.failed', outcome: 'FAILED', detail: {code: 'LEASE_EXPIRED'}});
        return {recovered: 'failed', runId: row.id};
      }
      const leaseOwner = `${workerId}:${crypto.randomUUID()}`;
      await client.query(
        `UPDATE user_automation_runs SET status='RUNNING',lease_owner=$1,lease_until=NOW()+($2 * INTERVAL '1 second'),attempts=attempts+1,accepted_at=COALESCE(accepted_at,NOW()),updated_at=NOW() WHERE id=$3`, [leaseOwner, leaseSeconds, row.id]);
      await transition(client, row.id, row.status, 'RUNNING', {attempt: row.attempts + 1, leaseRecovered: row.status === 'RUNNING'});
      return {runId: row.id, leaseOwner};
    });
  }

  const holdsLease = async (runId, leaseOwner) => (await database.query(`SELECT 1 FROM user_automation_runs WHERE id=$1 AND status='RUNNING' AND lease_owner=$2 AND lease_until>NOW()`, [runId, leaseOwner])).rowCount > 0;

  async function failRun(run, leaseOwner, error) {
    const retryable = error.retryable !== false && !run.sensitive && error.code !== 'ACTION_HANDLER_NOT_CONFIGURED' && run.attempts < run.max_attempts;
    const message = String(error.message || 'The action failed.').slice(0, 450);
    const code = String(error.code || 'EXECUTION_FAILED').slice(0, 60);
    return tx(async client => {
      const locked = (await client.query(`SELECT id FROM user_automation_runs WHERE id=$1 AND status='RUNNING' AND lease_owner=$2 AND lease_until>NOW() FOR UPDATE`, [run.id, leaseOwner])).rowCount;
      if (!locked) return {fenced: true};
      if (retryable) {
        await client.query(`UPDATE user_automation_runs SET status='PENDING',next_attempt_at=NOW()+(retry_delay_seconds * INTERVAL '1 second'),lease_owner=NULL,lease_until=NULL,error_code=$2,error_message=$3,updated_at=NOW() WHERE id=$1`, [run.id, code, message]);
        await transition(client, run.id, 'RUNNING', 'PENDING', {retry: true, attempt: run.attempts, of: run.max_attempts, code});
        return {status: 'RETRY_SCHEDULED', code};
      }
      await client.query(`UPDATE user_automation_runs SET status='FAILED',error_code=$2,error_message=$3,completed_at=NOW(),lease_owner=NULL,lease_until=NULL,updated_at=NOW() WHERE id=$1`, [run.id, code, message]);
      await transition(client, run.id, 'RUNNING', 'FAILED', {code, retryEligible: false, reason: run.sensitive ? 'sensitive actions are never retried automatically' : message});
      await audit(client, {userId: run.user_id, runId: run.id, action: 'engine.failed', outcome: 'FAILED', detail: {code, message}});
      return {status: 'FAILED', code};
    });
  }

  async function executeClaimed({runId, leaseOwner}) {
    const run = (await database.query('SELECT * FROM user_automation_runs WHERE id=$1', [runId])).rows[0];
    const steps = (await database.query('SELECT * FROM user_automation_run_steps WHERE run_id=$1 ORDER BY position', [runId])).rows;
    const event = run.event_id ? (await database.query('SELECT * FROM user_automation_events WHERE id=$1', [run.event_id])).rows[0] || null : null;
    const workflowName = run.workflow_snapshot?.name || 'Workflow';
    for (const step of steps) {
      if (step.status === 'COMPLETED') continue;
      if (!(await holdsLease(runId, leaseOwner))) return {fenced: true};
      const handler = handlers[step.action_type];
      await database.query(`UPDATE user_automation_run_steps SET attempts=attempts+1,started_at=NOW(),status='PENDING' WHERE id=$1`, [step.id]);
      try {
        if (typeof handler !== 'function') throw Object.assign(new Error(`No action handler is registered for ${step.action_type}.`), {code: 'ACTION_HANDLER_NOT_CONFIGURED', retryable: false});
        const result = await handler({db: database, run, step, action: {type: step.action_type}, event, userId: run.user_id, workflowName, idempotencyKey: `${run.idempotency_root}:${step.position}:${step.action_type}`});
        if (!result || result.confirmed !== true) throw Object.assign(new Error('The action handler did not confirm completion.'), {code: 'NOT_CONFIRMED', retryable: true});
        await database.query(`UPDATE user_automation_run_steps SET status='COMPLETED',result=$2::jsonb,finished_at=NOW(),error_code=NULL,error_message=NULL WHERE id=$1`, [step.id, JSON.stringify(result)]);
      } catch (error) {
        await database.query(`UPDATE user_automation_run_steps SET status='FAILED',error_code=$2,error_message=$3,finished_at=NOW() WHERE id=$1`, [step.id, String(error.code || 'EXECUTION_FAILED').slice(0, 60), String(error.message).slice(0, 300)]);
        return failRun({...run, attempts: (await database.query('SELECT attempts FROM user_automation_runs WHERE id=$1', [runId])).rows[0].attempts}, leaseOwner, error);
      }
    }
    const handlerName = steps.length === 1 ? steps[0].action_type : `${steps.length}_ACTIONS`;
    return tx(async client => {
      const done = await client.query(
        `UPDATE user_automation_runs SET status='EXECUTED',handler=$3,confirmed_at=NOW(),completed_at=NOW(),error_code=NULL,error_message=NULL,lease_owner=NULL,lease_until=NULL,updated_at=NOW()
          WHERE id=$1 AND status='RUNNING' AND lease_owner=$2 AND lease_until>NOW() RETURNING id`, [runId, leaseOwner, handlerName.slice(0, 60)]);
      if (!done.rowCount) return {fenced: true};
      await transition(client, runId, 'RUNNING', 'EXECUTED', {steps: steps.length, handler: handlerName});
      await audit(client, {userId: run.user_id, runId, action: 'engine.completed', outcome: 'SUCCESS', detail: {steps: steps.length}});
      return {status: 'EXECUTED'};
    });
  }

  /** Claim one due execution and run it. Returns null when nothing is due. */
  async function runNext() {
    const claim = await claimRun();
    if (!claim) return null;
    if (claim.recovered) return {runId: claim.runId, status: 'FAILED', recovered: true};
    const outcome = await executeClaimed(claim);
    return {runId: claim.runId, ...outcome};
  }

  // ---- 4. Approvals and schedules -----------------------------------------------------------------------------------
  async function sweepApprovals() {
    await ready();
    return tx(async client => {
      const expired = (await client.query(`UPDATE user_authorizations SET status='EXPIRED' WHERE action='APPROVE_EXECUTION' AND status='PENDING' AND expires_at<=NOW() RETURNING id,owner_id,details`)).rows;
      for (const row of expired) {
        const moved = await client.query(`UPDATE user_automation_runs SET status='EXPIRED',completed_at=NOW(),updated_at=NOW() WHERE id=$1 AND status='AWAITING_APPROVAL' RETURNING id`, [row.details.runId]);
        if (moved.rowCount) {
          await transition(client, row.details.runId, 'AWAITING_APPROVAL', 'EXPIRED', {reason: 'approval expired'});
          await audit(client, {userId: row.owner_id, runId: row.details.runId, automationId: row.id, action: 'authorization.expired', outcome: 'DENIED'});
        }
      }
      return expired.length;
    });
  }

  /** Publish SCHEDULE events for workflows whose time has come. The idempotency key makes each day (or week) fire once. */
  async function tickSchedules() {
    await ready();
    const at = now();
    const rows = (await database.query(
      `SELECT w.id,w.user_id,w.definition,w.activated_at,s.settings FROM user_automation_workflows w LEFT JOIN user_automation_settings s ON s.user_id=w.user_id WHERE w.status='ACTIVE' AND w.definition->'trigger'->>'type'='SCHEDULE'`)).rows;
    let published = 0;
    for (const row of rows) {
      const schedule = row.definition.schedule;
      if (!schedule) continue;
      const settings = resolveSettings(row.settings);
      const local = localParts(at, settings.general.timeZone);
      if (schedule.mode === 'weekly' && local.weekday !== schedule.weekday) continue;
      const late = local.minutes - toMinutes(schedule.time);
      if (late < 0 || late > SCHEDULE_GRACE_MINUTES) continue;
      // A workflow switched on after today's time has passed does not fire for that time.
      if (row.activated_at && new Date(row.activated_at).getTime() > at.getTime() - late * 60_000) continue;
      const out = await publishEvent(database, {userId: row.user_id, type: 'SCHEDULE', payload: {workflowId: row.id, slot: local.date}, source: 'engine', idempotencyKey: `schedule:${row.id}:${local.date}`});
      if (!out.duplicate) published += 1;
    }
    return published;
  }

  // ---- 5. People acting on executions -------------------------------------------------------------------------------
  async function cancelExecution(userId, runId) {
    await ready();
    return tx(async client => {
      const run = (await client.query('SELECT * FROM user_automation_runs WHERE id=$1 AND user_id=$2 AND workflow_id IS NOT NULL FOR UPDATE', [String(runId), String(userId)])).rows[0];
      if (!run) throw fail(404, 'Execution not found.');
      if (!['AWAITING_APPROVAL', 'PENDING'].includes(run.status)) throw fail(409, 'Only a queued execution or one awaiting approval can be cancelled. A running execution cannot be stopped safely.');
      await client.query(`UPDATE user_automation_runs SET status='CANCELLED',completed_at=NOW(),lease_owner=NULL,lease_until=NULL,updated_at=NOW() WHERE id=$1`, [run.id]);
      if (run.approval_id) await client.query(`UPDATE user_authorizations SET status='CANCELLED',decided_by=$2,decided_at=NOW() WHERE id=$1 AND status='PENDING'`, [run.approval_id, String(userId)]);
      await transition(client, run.id, run.status, 'CANCELLED', {by: 'owner'});
      await audit(client, {userId, runId: run.id, action: 'execution.cancel', outcome: 'SUCCESS'});
      return {status: 'CANCELLED'};
    });
  }

  /** Retry a failed execution as a new execution that reuses the idempotency keys, so a step that already took effect is not applied twice. */
  async function retryExecution(userId, runId, {sensitiveGate} = {}) {
    await ready();
    return tx(async client => {
      const run = (await client.query('SELECT * FROM user_automation_runs WHERE id=$1 AND user_id=$2 AND workflow_id IS NOT NULL FOR UPDATE', [String(runId), String(userId)])).rows[0];
      if (!run) throw fail(404, 'Execution not found.');
      if (run.status !== 'FAILED') throw fail(409, 'Only a failed execution can be retried.');
      if (run.sensitive && sensitiveGate) await sensitiveGate();
      const existing = (await client.query(`SELECT 1 FROM user_automation_runs WHERE retry_of=$1 AND status IN ('PENDING','RUNNING','AWAITING_APPROVAL')`, [run.id])).rowCount;
      if (existing) throw fail(409, 'A retry is already in progress.');
      const id = crypto.randomUUID();
      await client.query(
        `INSERT INTO user_automation_runs(id,automation_id,user_id,status,origin,attempts,workflow_id,workflow_version,workflow_snapshot,event_id,device_id,retry_of,idempotency_root,next_attempt_at,max_attempts,retry_delay_seconds,sensitive)
         VALUES($1,NULL,$2,'PENDING','RETRY',0,$3,$4,$5::jsonb,NULL,$6,$7,$8,NOW(),$9,$10,$11)`,
        [id, run.user_id, run.workflow_id, run.workflow_version, JSON.stringify(run.workflow_snapshot), run.device_id, run.id, run.idempotency_root, run.max_attempts, run.retry_delay_seconds, run.sensitive]);
      const steps = (await client.query('SELECT * FROM user_automation_run_steps WHERE run_id=$1 ORDER BY position', [run.id])).rows;
      for (const step of steps) {
        await client.query(`INSERT INTO user_automation_run_steps(id,run_id,position,action_type,status,idempotency_key,result) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,
          [crypto.randomUUID(), id, step.position, step.action_type, step.status === 'COMPLETED' ? 'COMPLETED' : 'PENDING', step.idempotency_key, step.status === 'COMPLETED' ? JSON.stringify(step.result) : null]);
      }
      await transition(client, id, null, 'PENDING', {retryOf: run.id});
      await audit(client, {userId, runId: id, action: 'execution.retry', outcome: 'SUCCESS', detail: {retryOf: run.id}});
      return {runId: id};
    });
  }

  async function health() {
    await ready();
    const q = sql => database.query(sql).then(result => result.rows[0]);
    const runs = await q(`SELECT COUNT(*) FILTER (WHERE status='PENDING' AND workflow_id IS NOT NULL)::int AS queued, COUNT(*) FILTER (WHERE status='RUNNING' AND workflow_id IS NOT NULL)::int AS executing,
      COUNT(*) FILTER (WHERE status='RUNNING' AND lease_until<NOW())::int AS "expiredLeases", COUNT(*) FILTER (WHERE status='AWAITING_APPROVAL')::int AS "awaitingApproval",
      COALESCE(EXTRACT(EPOCH FROM (NOW() - MIN(next_attempt_at) FILTER (WHERE status='PENDING' AND workflow_id IS NOT NULL AND next_attempt_at<=NOW())))::int, 0) AS "oldestQueuedSeconds" FROM user_automation_runs`);
    const events = await q(`SELECT COUNT(*) FILTER (WHERE status='RECEIVED')::int AS unprocessed, COUNT(*) FILTER (WHERE status='FAILED')::int AS failed FROM user_automation_events`);
    return {ok: runs.expiredLeases === 0, runs, events, registeredHandlers: Object.keys(handlers)};
  }

  return {ready, publishEvent, publishFromTransaction, evaluateNextEvent, simulate, claimRun, executeClaimed, runNext, sweepApprovals, tickSchedules, cancelExecution, retryExecution, health, workerId};
}

module.exports = {createEngine, ensureSchema, inWindow, localParts};
