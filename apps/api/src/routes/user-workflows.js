'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {catalog, validateDefinition, describePlan, PERMISSIONS, ACTIONS} = require('../automation/user-workflow-catalog');
const {assertCanAddWorkflow, assertCanActivateWorkflow} = require('../automation/user-automation-plan');

const MIGRATION = path.join(__dirname, '../../db/migrations/20261203_user_automations.sql');
const MAX_WORKFLOWS = 25;

const fail = (status, message, code, extra) => Object.assign(new Error(message), {status, code, extra});
const role = req => String(req.user?.role || '').toUpperCase();
const actor = req => String(req.user?.id ?? req.auth?.userId ?? '');

/**
 * Personal workflows for the signed-in customer: save a draft, test it, review its permissions and activate it.
 * Everything is stored per user in PostgreSQL and every step is written to the append-only audit trail.
 * Activating records the person's consent; it does not run anything by itself.
 */
function createUserWorkflowsRouter(database = pool, authenticate = requireAuth) {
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
    [crypto.randomUUID(), actor(req), entry.workflowId || null, actor(req), role(req) || null, entry.action, entry.outcome, JSON.stringify(entry.detail || {})],
  );
  const wrap = (action, fn) => async (req, res) => {
    try { await ensure(); await fn(req, res); }
    catch (error) {
      if (res.headersSent) return;
      if (error.status) {
        try { await audit(database, req, {action, workflowId: req.params?.id, outcome: 'DENIED', detail: {reason: String(error.message).slice(0, 200)}}); } catch { /* the response still explains */ }
        return res.status(error.status).json({error: error.message, code: error.code, ...(error.extra || {})});
      }
      console.error('[user-workflows]', error.message);
      res.status(503).json({error: 'The request could not be completed. Please retry.'});
    }
  };
  const view = row => ({
    id: row.id, name: row.name, description: row.description, definition: row.definition, status: row.status, version: row.version,
    tested: row.tested_version === row.version, testedAt: row.tested_at, activatedAt: row.activated_at, updatedAt: row.updated_at,
    permissions: validateDefinition(row.definition).permissions,
  });
  const text = (value, max, label, required) => {
    const out = String(value ?? '').trim();
    if (required && !out) throw fail(400, `${label} is required.`);
    if (out.length > max) throw fail(400, `${label} must be ${max} characters or fewer.`);
    return out;
  };
  async function owned(db, req, lock = false) {
    const row = (await db.query(`SELECT * FROM user_automation_workflows WHERE id=$1 AND user_id=$2 AND status<>'ARCHIVED'${lock ? ' FOR UPDATE' : ''}`, [String(req.params.id), actor(req)])).rows[0];
    if (!row) throw fail(404, 'Workflow not found.');
    return row;
  }
  async function tx(fn) {
    const client = await database.connect();
    try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  const checked = definition => {
    const result = validateDefinition(definition);
    if (!result.ok) throw fail(400, result.errors[0], 'INVALID_WORKFLOW', {errors: result.errors});
    return result;
  };

  /** A trigger can only be limited to devices registered to this account. Ownership is checked on save and again on activation. */
  async function verifyDevices(db, req, clean) {
    const ids = clean.trigger?.settings?.devices;
    if (!ids) return;
    const found = (await db.query('SELECT id FROM devices WHERE "userId"=$1 AND id = ANY($2::text[])', [actor(req), ids])).rows.length;
    if (found !== ids.length) throw fail(400, 'One of the selected devices is not registered to your account.', 'DEVICE_NOT_OWNED');
  }

  router.use('/automation-workflows', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  router.get('/automation-workflows/catalog', wrap('workflow.catalog', async (_req, res) => { res.json(catalog()); }));

  router.get('/automation-workflows/devices', wrap('workflow.devices', async (req, res) => {
    const rows = (await database.query('SELECT id,name,type FROM devices WHERE "userId"=$1 ORDER BY name LIMIT 100', [actor(req)])).rows;
    res.json({devices: rows});
  }));

  router.get('/automation-workflows', wrap('workflow.list', async (req, res) => {
    const rows = (await database.query(`SELECT * FROM user_automation_workflows WHERE user_id=$1 AND status<>'ARCHIVED' ORDER BY updated_at DESC LIMIT 100`, [actor(req)])).rows;
    // The latest execution of each workflow, from the same run records History and the dashboard read.
    const latest = rows.length ? (await database.query(
      `SELECT DISTINCT ON (workflow_id) workflow_id,status,(status='EXECUTED' AND handler IS NOT NULL AND confirmed_at IS NOT NULL) AS confirmed,error_message,COALESCE(completed_at,created_at) AS at
         FROM user_automation_runs WHERE workflow_id = ANY($1::text[]) ORDER BY workflow_id, created_at DESC`, [rows.map(row => row.id)])).rows : [];
    const byWorkflow = new Map(latest.map(row => [row.workflow_id, {status: row.confirmed || row.status !== 'EXECUTED' ? row.status : 'PENDING', errorMessage: row.error_message, at: row.at}]));
    res.json({workflows: rows.map(row => ({...view(row), lastRun: byWorkflow.get(row.id) || null}))});
  }));

  router.get('/automation-workflows/:id', wrap('workflow.view', async (req, res) => { res.json({workflow: view(await owned(database, req))}); }));

  router.post('/automation-workflows', wrap('workflow.create', async (req, res) => {
    const name = text(req.body?.name, 120, 'Name', true);
    const description = text(req.body?.description, 300, 'Description');
    const {clean} = checked(req.body?.definition);
    await verifyDevices(database, req, clean);
    const id = await tx(async db => {
      await assertCanAddWorkflow(db, actor(req));
      const count = Number((await db.query(`SELECT COUNT(*) AS n FROM user_automation_workflows WHERE user_id=$1 AND status<>'ARCHIVED'`, [actor(req)])).rows[0].n);
      if (count >= MAX_WORKFLOWS) throw fail(409, `You can keep up to ${MAX_WORKFLOWS} workflows. Archive one first.`);
      const newId = crypto.randomUUID();
      await db.query('INSERT INTO user_automation_workflows(id,user_id,name,description,definition) VALUES($1,$2,$3,$4,$5::jsonb)', [newId, actor(req), name, description, JSON.stringify(clean)]);
      await audit(db, req, {action: 'workflow.create', workflowId: newId, outcome: 'SUCCESS', detail: {name, trigger: clean.trigger.type}});
      return newId;
    });
    res.status(201).json({workflow: view(await owned(database, {params: {id}, user: req.user, auth: req.auth}))});
  }));

  // Saving changes bumps the version, so an earlier test or consent no longer applies. An active workflow must be paused first.
  router.put('/automation-workflows/:id', wrap('workflow.update', async (req, res) => {
    const name = text(req.body?.name, 120, 'Name', true);
    const description = text(req.body?.description, 300, 'Description');
    const {clean} = checked(req.body?.definition);
    await verifyDevices(database, req, clean);
    const row = await tx(async db => {
      const current = await owned(db, req, true);
      if (current.status === 'ACTIVE') throw fail(409, 'Pause this workflow before changing it.');
      const updated = (await db.query(`UPDATE user_automation_workflows SET name=$1,description=$2,definition=$3::jsonb,version=version+1,acknowledged_permissions=NULL,status='DRAFT',activated_at=NULL,updated_at=NOW() WHERE id=$4 RETURNING *`, [name, description, JSON.stringify(clean), current.id])).rows[0];
      await audit(db, req, {action: 'workflow.update', workflowId: current.id, outcome: 'SUCCESS', detail: {version: updated.version}});
      return updated;
    });
    res.json({workflow: view(row)});
  }));

  // A test never runs the actions. It checks the saved workflow and describes what it would do.
  router.post('/automation-workflows/:id/test', wrap('workflow.test', async (req, res) => {
    const out = await tx(async db => {
      const current = await owned(db, req, true);
      const result = validateDefinition(current.definition);
      if (!result.ok) throw fail(400, result.errors[0], 'INVALID_WORKFLOW', {errors: result.errors});
      await db.query('UPDATE user_automation_workflows SET tested_version=version,tested_at=NOW() WHERE id=$1', [current.id]);
      await audit(db, req, {action: 'workflow.test', workflowId: current.id, outcome: 'SUCCESS', detail: {version: current.version}});
      return {plan: describePlan(result.clean), permissions: result.permissions};
    });
    res.json({passed: true, executed: false, message: 'The workflow is valid. This test did not run any action.', ...out});
  }));

  router.post('/automation-workflows/:id/activate', wrap('workflow.activate', async (req, res) => {
    const out = await tx(async db => {
      const current = await owned(db, req, true);
      if (current.status === 'ACTIVE') throw fail(409, 'This workflow is already active.');
      await assertCanActivateWorkflow(db, actor(req));
      const result = validateDefinition(current.definition);
      if (!result.ok) throw fail(400, result.errors[0], 'INVALID_WORKFLOW', {errors: result.errors});
      await verifyDevices(db, req, result.clean);
      if (current.tested_version !== current.version) throw fail(409, 'Test this version of the workflow before activating it.', 'TEST_REQUIRED');
      const acknowledged = Array.isArray(req.body?.acknowledgedPermissions) ? [...new Set(req.body.acknowledgedPermissions.map(String))].sort() : [];
      if (acknowledged.length !== result.permissions.length || acknowledged.some((item, i) => item !== result.permissions[i])) {
        throw fail(409, 'Review and accept every permission this workflow needs.', 'PERMISSIONS_REQUIRED', {required: result.permissions.map(id => ({id, label: PERMISSIONS[id]}))});
      }
      // Workflows with sensitive actions are not switched on by this request. They wait for an explicit authorization that the
      // server only accepts after fresh verification (see user-authorizations.js).
      const sensitive = result.clean.actions.filter(action => ACTIONS[action.type].sensitive).map(action => ACTIONS[action.type].label);
      if (sensitive.length) {
        await db.query(`UPDATE user_authorizations SET status='EXPIRED' WHERE workflow_id=$1 AND action='ENABLE_WORKFLOW' AND status='PENDING' AND expires_at<=NOW()`, [current.id]);
        const waiting = (await db.query(`SELECT id FROM user_authorizations WHERE workflow_id=$1 AND action='ENABLE_WORKFLOW' AND status='PENDING'`, [current.id])).rows[0];
        if (waiting) throw fail(409, 'An authorization for this workflow is already waiting in Approvals.', 'AUTHORIZATION_PENDING', {authorizationId: waiting.id});
        const authorizationId = crypto.randomUUID();
        await db.query(
          `INSERT INTO user_authorizations(id,kind,action,owner_id,approver_id,requested_by,title,requesting_workflow,workflow_id,reason,details,expires_at)
           VALUES($1,'PERSONAL','ENABLE_WORKFLOW',$2,$2,$2,$3,$4,$5,$6,$7::jsonb,NOW()+INTERVAL '24 hours')`,
          [authorizationId, actor(req), `Enable "${current.name}"`.slice(0, 160), current.name.slice(0, 160), current.id,
            `This workflow can ${sensitive.join(', ').toLowerCase()}.`.slice(0, 300),
            JSON.stringify({version: current.version, acknowledged, sensitiveActions: sensitive, permissions: result.permissions})]);
        await audit(db, req, {action: 'authorization.requested', workflowId: authorizationId, outcome: 'PENDING_APPROVAL', detail: {authorizationId, workflowId: current.id, sensitive}});
        await audit(db, req, {action: 'workflow.activate', workflowId: current.id, outcome: 'PENDING_APPROVAL', detail: {authorizationId, version: current.version}});
        return {authorizationId};
      }
      const updated = (await db.query(`UPDATE user_automation_workflows SET status='ACTIVE',activated_at=NOW(),acknowledged_permissions=$1::jsonb,updated_at=NOW() WHERE id=$2 RETURNING *`, [JSON.stringify(acknowledged), current.id])).rows[0];
      await audit(db, req, {action: 'workflow.activate', workflowId: current.id, outcome: 'SUCCESS', detail: {version: current.version, permissions: acknowledged}});
      return {row: updated};
    });
    if (out.authorizationId) {
      return res.status(202).json({authorizationRequired: true, authorizationId: out.authorizationId, message: 'This workflow has sensitive actions, so it is not active yet. Approve it in Approvals with fresh verification to switch it on.'});
    }
    res.json({workflow: view(out.row), message: 'Workflow activated. It will run when its trigger events are delivered; it has not run yet.'});
  }));

  router.post('/automation-workflows/:id/pause', wrap('workflow.pause', async (req, res) => {
    if (req.body?.confirm !== true) throw fail(400, 'Confirm to pause this workflow.');
    const row = await tx(async db => {
      const current = await owned(db, req, true);
      if (current.status !== 'ACTIVE') throw fail(409, 'Only an active workflow can be paused.');
      const updated = (await db.query(`UPDATE user_automation_workflows SET status='PAUSED',updated_at=NOW() WHERE id=$1 RETURNING *`, [current.id])).rows[0];
      await audit(db, req, {action: 'workflow.pause', workflowId: current.id, outcome: 'SUCCESS'});
      return updated;
    });
    res.json({workflow: view(row), message: 'Workflow paused.'});
  }));

  // Resuming needs no new consent: any edit resets a workflow to DRAFT, so a paused one is always the version the person already accepted.
  router.post('/automation-workflows/:id/resume', wrap('workflow.resume', async (req, res) => {
    if (req.body?.confirm !== true) throw fail(400, 'Confirm to enable this workflow.');
    const row = await tx(async db => {
      const current = await owned(db, req, true);
      if (current.status !== 'PAUSED') throw fail(409, 'Only a paused workflow can be enabled again.');
      await assertCanActivateWorkflow(db, actor(req));
      const result = validateDefinition(current.definition);
      const accepted = Array.isArray(current.acknowledged_permissions) ? [...current.acknowledged_permissions].sort() : [];
      if (!result.ok || current.tested_version !== current.version || accepted.join() !== result.permissions.join()) throw fail(409, 'Open this workflow, test it and accept its permissions before enabling it.', 'REVIEW_REQUIRED');
      const updated = (await db.query(`UPDATE user_automation_workflows SET status='ACTIVE',updated_at=NOW() WHERE id=$1 RETURNING *`, [current.id])).rows[0];
      await audit(db, req, {action: 'workflow.resume', workflowId: current.id, outcome: 'SUCCESS'});
      return updated;
    });
    res.json({workflow: view(row), message: 'Workflow enabled.'});
  }));

  router.post('/automation-workflows/:id/duplicate', wrap('workflow.duplicate', async (req, res) => {
    const row = await tx(async db => {
      const current = await owned(db, req, true);
      await assertCanAddWorkflow(db, actor(req));
      const count = Number((await db.query(`SELECT COUNT(*) AS n FROM user_automation_workflows WHERE user_id=$1 AND status<>'ARCHIVED'`, [actor(req)])).rows[0].n);
      if (count >= MAX_WORKFLOWS) throw fail(409, `You can keep up to ${MAX_WORKFLOWS} workflows. Archive one first.`);
      const copy = (await db.query('INSERT INTO user_automation_workflows(id,user_id,name,description,definition) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING *', [crypto.randomUUID(), actor(req), `Copy of ${current.name}`.slice(0, 120), current.description, JSON.stringify(current.definition)])).rows[0];
      await audit(db, req, {action: 'workflow.duplicate', workflowId: copy.id, outcome: 'SUCCESS', detail: {from: current.id}});
      return copy;
    });
    res.status(201).json({workflow: view(row), message: 'A draft copy was created. Test it and accept its permissions to activate it.'});
  }));

  router.get('/automation-workflows/:id/history', wrap('workflow.history', async (req, res) => {
    const current = await owned(database, req);
    const rows = (await database.query(`SELECT id,action,outcome,actor_role AS "actorRole",created_at AS "createdAt" FROM user_automation_audit WHERE automation_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 100`, [current.id, actor(req)])).rows;
    res.json({history: rows});
  }));

  router.post('/automation-workflows/:id/archive', wrap('workflow.archive', async (req, res) => {
    if (req.body?.confirm !== true) throw fail(400, 'Confirm to archive this workflow.');
    await tx(async db => {
      const current = await owned(db, req, true);
      await db.query(`UPDATE user_automation_workflows SET status='ARCHIVED',updated_at=NOW() WHERE id=$1`, [current.id]);
      await audit(db, req, {action: 'workflow.archive', workflowId: current.id, outcome: 'SUCCESS'});
    });
    res.json({message: 'Workflow archived. Its audit history is kept.'});
  }));

  return router;
}

module.exports = {createUserWorkflowsRouter};
