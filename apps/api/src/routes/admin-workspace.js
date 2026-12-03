const {Router} = require('express');
const crypto = require('crypto');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {schemaSql} = require('../lib/operations-schema');

const ADMIN = ['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'];
const TRIGGERS = ['USER_INVITED', 'USER_ROLE_CHANGED', 'USER_SUSPENDED', 'USER_ACCESS_RESTORED', 'USER_TEAM_CHANGED', 'STAFF_ASSIGNED'];
const ACTIONS = ['CREATE_SECURITY_CASE', 'CREATE_AUDIT_REPORT', 'REVOKE_SESSION'];
const fail = (message, status = 400) => Object.assign(new Error(message), {status});
const actorId = req => String(req.user?.id || req.auth?.userId || '');

function createAdminWorkspaceRouter(database = pool, authenticate = requireAuth) {
  const router = Router();
  let schema;
  const ensure = () => schema || (schema = (async () => {
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      // Share the same DDL lock as the existing operations schema bootstrap.
      await client.query('SELECT pg_advisory_xact_lock(60421021)');
      await client.query(schemaSql);
      await client.query(`
        CREATE TABLE IF NOT EXISTS admin_workflows (
          id TEXT PRIMARY KEY, name VARCHAR(120) NOT NULL, description VARCHAR(500), trigger_type VARCHAR(80) NOT NULL,
          trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb, conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
          actions JSONB NOT NULL DEFAULT '[]'::jsonb, enabled BOOLEAN NOT NULL DEFAULT FALSE, requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
          version INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL, updated_by TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_admin_workflows_enabled_trigger ON admin_workflows(enabled,trigger_type);
        CREATE TABLE IF NOT EXISTS admin_workflow_runs (
          id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES admin_workflows(id) ON DELETE RESTRICT,
          status VARCHAR(40) NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK(status IN ('PENDING_APPROVAL','APPROVED','QUEUED','RUNNING','COMPLETED','FAILED','CANCELLED')),
          trigger_event_id TEXT, requested_by TEXT NOT NULL, approved_by TEXT, execution_result JSONB, error_code VARCHAR(80), error_message VARCHAR(500),
          started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_admin_workflow_runs_status ON admin_workflow_runs(status,created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_admin_workflow_runs_workflow ON admin_workflow_runs(workflow_id,created_at DESC);
        CREATE TABLE IF NOT EXISTS admin_workspace_events (
          id TEXT PRIMARY KEY,event_type VARCHAR(100) NOT NULL,source_module VARCHAR(80) NOT NULL,actor_id TEXT,target_id TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,correlation_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_workspace_events_type_date ON admin_workspace_events(event_type,created_at DESC);
        CREATE TABLE IF NOT EXISTS admin_workspace_outbox (
          id TEXT PRIMARY KEY,event_id TEXT NOT NULL REFERENCES admin_workspace_events(id) ON DELETE CASCADE,
          status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSING','PUBLISHED','FAILED')),
          attempts INTEGER NOT NULL DEFAULT 0,available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),locked_at TIMESTAMPTZ,locked_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),published_at TIMESTAMPTZ,UNIQUE(event_id)
        );
        CREATE INDEX IF NOT EXISTS idx_workspace_outbox_pending ON admin_workspace_outbox(available_at) WHERE status IN ('PENDING','FAILED');
        ALTER TABLE admin_workspace_outbox ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS last_error TEXT;
        ALTER TABLE admin_workflow_runs ADD COLUMN IF NOT EXISTS idempotency_key TEXT, ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS lease_owner TEXT, ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_workflow_run_idempotency ON admin_workflow_runs(idempotency_key);
        CREATE TABLE IF NOT EXISTS admin_workflow_queue (
          id TEXT PRIMARY KEY, run_id TEXT NOT NULL UNIQUE REFERENCES admin_workflow_runs(id) ON DELETE CASCADE,
          status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PROCESSING','COMPLETED','FAILED')),
          available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), locked_by TEXT, lease_until TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_admin_workflow_queue_ready ON admin_workflow_queue(status,available_at);
      `);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  })().catch(error => { schema = null; throw error; }));

  const admin = (req, res, next) => {
    if (!ADMIN.includes(String(req.user?.role || '').toUpperCase())) return res.status(403).json({error: 'Administrator access is required.'});
    res.set('Cache-Control', 'private, no-store');
    next();
  };
  router.use('/admin/workspace', authenticate, admin, async (_req, _res, next) => { try { await ensure(); next(); } catch { next(Object.assign(new Error('Administrative workspace is unavailable.'), {status: 503})); } });
  router.use('/admin/workspace', (error, _req, res, _next) => res.status(error.status || 503).json({error: error.message || 'The request could not be completed.'}));

  const tx = async work => {
    const client = await database.connect();
    try { await client.query('BEGIN'); const result = await work(client); await client.query('COMMIT'); return result; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  };
  const audit = (db, req, action, resourceType, resourceId, metadata = {}) => db.query(
    'INSERT INTO operations_audit(id,actor_id,actor_name,action,target,detail) VALUES($1,$2,$3,$4,$5,$6)',
    [crypto.randomUUID(), actorId(req), req.user?.full_name || req.user?.name || 'Administrator', action, `${resourceType}:${resourceId || ''}`, JSON.stringify(metadata)],
  );
  const wrap = fn => async (req, res) => {
    try { await ensure(); await fn(req, res); }
    catch (error) { if (!error.status) console.error('[admin-workspace]', error.message); res.status(error.status || (error.code === '23505' ? 409 : 503)).json({error: error.status ? error.message : 'The request could not be completed. Please retry.'}); }
  };

  router.get('/admin/workspace/overview', wrap(async (_req, res) => {
    const [users, staff, workflows, runs, approvals, events] = await Promise.all([
      database.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE NOT COALESCE(operations_suspended,FALSE))::int active FROM users WHERE account_deleted_at IS NULL`),
      database.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE NOT COALESCE(operations_suspended,FALSE))::int active FROM users WHERE UPPER(COALESCE(role,''))='STAFF' AND account_deleted_at IS NULL`),
      database.query('SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE enabled)::int enabled FROM admin_workflows'),
      database.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE status='COMPLETED')::int completed,COUNT(*) FILTER(WHERE status='FAILED')::int failed FROM admin_workflow_runs WHERE created_at >= NOW()-INTERVAL '30 days'`),
      database.query(`SELECT COUNT(*)::int total FROM admin_workflow_runs WHERE status='PENDING_APPROVAL'`),
      database.query(`SELECT COUNT(*)::int total FROM admin_workspace_events WHERE created_at >= NOW()-INTERVAL '24 hours'`),
    ]);
    res.json({users: users.rows[0], staff: staff.rows[0], workflows: workflows.rows[0], executions: runs.rows[0], pendingApprovals: approvals.rows[0].total, eventsLast24Hours: events.rows[0].total});
  }));

  router.get('/admin/workspace/analytics', wrap(async (req, res) => {
    const days = Math.max(1, Math.min(365, Number.parseInt(String(req.query.days || '30'), 10) || 30));
    const [users, staff, workflows, runs, events, recentEvents] = await Promise.all([
      database.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE "createdAt" >= NOW()-($1::text||' days')::interval)::int added FROM users WHERE account_deleted_at IS NULL`, [days]),
      database.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE NOT COALESCE(operations_suspended,FALSE))::int active FROM users WHERE UPPER(COALESCE(role,''))='STAFF' AND account_deleted_at IS NULL`),
      database.query('SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE enabled)::int enabled FROM admin_workflows'),
      database.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE status='PENDING_APPROVAL')::int pending,COUNT(*) FILTER(WHERE status='APPROVED')::int approved,COUNT(*) FILTER(WHERE status='QUEUED')::int queued,COUNT(*) FILTER(WHERE status='COMPLETED')::int completed,COUNT(*) FILTER(WHERE status='FAILED')::int failed FROM admin_workflow_runs WHERE created_at >= NOW()-($1::text||' days')::interval`, [days]),
      database.query(`SELECT event_type AS type,COUNT(*)::int count FROM admin_workspace_events WHERE created_at >= NOW()-($1::text||' days')::interval GROUP BY event_type ORDER BY count DESC`, [days]),
      database.query(`SELECT id,event_type AS type,source_module AS source,actor_id AS "actorId",target_id AS "targetId",payload,created_at AS time FROM admin_workspace_events ORDER BY created_at DESC LIMIT 50`),
    ]);
    res.json({days, users: users.rows[0], staff: staff.rows[0], workflows: workflows.rows[0], runs: runs.rows[0], events: events.rows, recentEvents: recentEvents.rows});
  }));

  router.get('/admin/workspace/reports.csv', wrap(async (req, res) => {
    const days = Math.max(1, Math.min(365, Number.parseInt(String(req.query.days || '30'), 10) || 30));
    const [events, runs, teams] = await Promise.all([
      database.query(`SELECT event_type AS label,COUNT(*)::int AS value FROM admin_workspace_events WHERE created_at >= NOW()-($1::int*INTERVAL '1 day') GROUP BY event_type ORDER BY value DESC`, [days]),
      database.query(`SELECT status AS label,COUNT(*)::int AS value FROM admin_workflow_runs WHERE created_at >= NOW()-($1::int*INTERVAL '1 day') GROUP BY status ORDER BY status`, [days]),
      database.query(`SELECT COALESCE(t.name,'Unassigned') AS label,COUNT(*)::int AS value FROM users u LEFT JOIN operations_user_teams ut ON ut.user_id=u.id::text LEFT JOIN operations_teams t ON t.id=ut.team_id WHERE UPPER(COALESCE(u.role,''))='STAFF' AND u.account_deleted_at IS NULL GROUP BY 1 ORDER BY value DESC`),
    ]);
    const quote = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = [['Category','Name','Count'], ...events.rows.map(row => ['Event',row.label,row.value]), ...runs.rows.map(row => ['Workflow run',row.label,row.value]), ...teams.rows.map(row => ['Staff team',row.label,row.value])];
    res.set('Content-Type','text/csv; charset=utf-8');
    res.set('Content-Disposition',`attachment; filename="isavecloud-admin-report-${days}d.csv"`);
    res.send(rows.map(row => row.map(quote).join(',')).join('\r\n'));
  }));

  router.get('/admin/workspace/reports.pdf', wrap(async (req, res) => {
    const days = Math.max(1, Math.min(365, Number.parseInt(String(req.query.days || '30'), 10) || 30));
    const [users, staff, workflows, runs, events] = await Promise.all([
      database.query('SELECT COUNT(*)::int total FROM users WHERE account_deleted_at IS NULL'),
      database.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE NOT COALESCE(operations_suspended,FALSE))::int active FROM users WHERE UPPER(COALESCE(role,''))='STAFF' AND account_deleted_at IS NULL`),
      database.query('SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE enabled)::int enabled FROM admin_workflows'),
      database.query(`SELECT status AS label,COUNT(*)::int value FROM admin_workflow_runs WHERE created_at>=NOW()-($1::int*INTERVAL '1 day') GROUP BY status ORDER BY status`, [days]),
      database.query(`SELECT event_type AS label,COUNT(*)::int value FROM admin_workspace_events WHERE created_at>=NOW()-($1::int*INTERVAL '1 day') GROUP BY event_type ORDER BY value DESC`, [days]),
    ]);
    const PDFDocument = require('pdfkit');
    res.set('Content-Type','application/pdf');
    res.set('Content-Disposition',`attachment; filename="isavecloud-admin-report-${days}d.pdf"`);
    const pdf = new PDFDocument({margin: 48});
    pdf.pipe(res);
    pdf.fontSize(20).text('iSaveCloud System Analytics');
    pdf.moveDown().fontSize(10).text(`Generated ${new Date().toISOString()} · Reporting period ${days} days`);
    pdf.moveDown().fontSize(14).text('Users and staff');
    pdf.fontSize(10).text(`Users: ${users.rows[0].total}`).text(`Staff: ${staff.rows[0].total} (${staff.rows[0].active} active)`);
    pdf.moveDown().fontSize(14).text('Workflows');
    pdf.fontSize(10).text(`Defined: ${workflows.rows[0].total}; enabled: ${workflows.rows[0].enabled}`);
    pdf.moveDown().fontSize(14).text('Workflow runs');
    pdf.fontSize(10); for (const item of runs.rows) pdf.text(`${item.label}: ${item.value}`);
    pdf.moveDown().fontSize(14).text('Events');
    pdf.fontSize(10); for (const item of events.rows) pdf.text(`${item.label}: ${item.value}`);
    pdf.end();
  }));

  router.get('/admin/workspace/events', wrap(async (req, res) => {
    const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit || '50'), 10) || 50));
    const result = await database.query(`SELECT e.id,e.event_type AS type,e.source_module AS source,e.actor_id AS "actorId",e.target_id AS "targetId",e.payload,e.created_at AS time,o.status AS "outboxStatus" FROM admin_workspace_events e LEFT JOIN admin_workspace_outbox o ON o.event_id=e.id ORDER BY e.created_at DESC LIMIT $1`, [limit]);
    res.json({events: result.rows});
  }));

  router.get('/admin/workspace/workflows', wrap(async (_req, res) => {
    const result = await database.query(`SELECT id,name,description,trigger_type AS "triggerType",trigger_config AS "triggerConfig",conditions,actions,enabled,requires_approval AS "requiresApproval",version,created_at AS "createdAt",updated_at AS "updatedAt" FROM admin_workflows ORDER BY updated_at DESC LIMIT 500`);
    res.json({workflows: result.rows});
  }));
  router.post('/admin/workspace/workflows', wrap(async (req, res) => {
    const input = req.body || {};
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) throw fail('A workflow name is required (up to 120 characters).');
    if (!TRIGGERS.includes(input.triggerType)) throw fail('Unsupported workflow trigger.');
    if (!Array.isArray(input.actions) || input.actions.length < 1 || input.actions.length > 10 || input.actions.some(action => !action || typeof action !== 'object' || Array.isArray(action) || !ACTIONS.includes(action.type) || Object.keys(action).some(key => key !== 'type'))) throw fail('Choose 1 to 10 supported actions.');
    const conditions = input.conditions ?? [];
    const config = input.triggerConfig ?? {};
    const conditionOperators = ['equals', 'not_equals', 'contains', 'in'];
    if (!config || typeof config !== 'object' || Array.isArray(config) || Buffer.byteLength(JSON.stringify(config)) > 4000 || Object.keys(config).length > 0) throw fail('Trigger configuration is not supported yet; use the event type and conditions.');
    if (!Array.isArray(conditions) || conditions.length > 20 || conditions.some(item => !item || typeof item !== 'object' || Array.isArray(item) || typeof item.field !== 'string' || !/^[a-zA-Z0-9_.]{1,80}$/.test(item.field) || !conditionOperators.includes(item.operator) || !Object.prototype.hasOwnProperty.call(item, 'value') || Object.keys(item).some(key => !['field','operator','value'].includes(key)))) throw fail('Workflow conditions are invalid.');
    if (Buffer.byteLength(JSON.stringify({conditions, actions: input.actions})) > 12000) throw fail('Workflow definition is too large.');
    const id = crypto.randomUUID();
    await tx(async db => {
      await db.query(`INSERT INTO admin_workflows(id,name,description,trigger_type,trigger_config,conditions,actions,enabled,requires_approval,created_by,updated_by) VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,FALSE,$8,$9,$9)`, [id, name, String(input.description || '').slice(0, 500), input.triggerType, JSON.stringify(input.triggerConfig || {}), JSON.stringify(conditions), JSON.stringify(input.actions), input.requiresApproval !== false, actorId(req)]);
      await audit(db, req, 'Workflow created', 'WORKFLOW', id, {name, triggerType: input.triggerType});
    });
    res.status(201).json({id, enabled: false});
  }));
  router.patch('/admin/workspace/workflows/:id', wrap(async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') throw fail('Provide an enabled boolean.');
    if (String(req.user?.role || '').toUpperCase() !== 'SUPER_ADMIN') throw fail('Only a Super Admin can activate or deactivate workflows.', 403);
    await tx(async db => {
      const result = await db.query('UPDATE admin_workflows SET enabled=$1,version=version+1,updated_by=$2,updated_at=NOW() WHERE id=$3 RETURNING id', [req.body.enabled, actorId(req), req.params.id]);
      if (!result.rowCount) throw fail('Workflow not found.', 404);
      await audit(db, req, req.body.enabled ? 'Workflow enabled' : 'Workflow disabled', 'WORKFLOW', req.params.id);
    });
    res.json({ok: true, enabled: req.body.enabled});
  }));
  router.post('/admin/workspace/workflows/:id/run', wrap(async (req, res) => {
    const runId = crypto.randomUUID();
    let runStatus = 'PENDING_APPROVAL';
    await tx(async db => {
      const workflow = (await db.query('SELECT id,enabled,requires_approval FROM admin_workflows WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!workflow) throw fail('Workflow not found.', 404);
      if (!workflow.enabled) throw fail('Workflow is disabled.', 409);
      runStatus = workflow.requires_approval ? 'PENDING_APPROVAL' : 'QUEUED';
      await db.query('INSERT INTO admin_workflow_runs(id,workflow_id,status,requested_by,idempotency_key) VALUES($1,$2,$3,$4,$5)', [runId, req.params.id, runStatus, actorId(req), `manual:${runId}`]);
      if (runStatus === 'QUEUED') await db.query('INSERT INTO admin_workflow_queue(id,run_id) VALUES($1,$2) ON CONFLICT(run_id) DO NOTHING', [crypto.randomUUID(), runId]);
      await audit(db, req, 'Workflow run requested', 'WORKFLOW_RUN', runId, {workflowId: req.params.id});
    });
    res.status(202).json({id: runId, status: runStatus});
  }));
  router.get('/admin/workspace/runs', wrap(async (req, res) => {
    const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit || '50'), 10) || 50));
    const result = await database.query(`SELECT r.id,r.workflow_id AS "workflowId",w.name AS "workflowName",r.status,r.requested_by AS "requestedBy",r.approved_by AS "approvedBy",r.created_at AS "createdAt",r.updated_at AS "updatedAt",r.error_code AS "errorCode" FROM admin_workflow_runs r JOIN admin_workflows w ON w.id=r.workflow_id ORDER BY r.created_at DESC LIMIT $1`, [limit]);
    res.json({runs: result.rows});
  }));
  router.post('/admin/workspace/runs/:id/approve', wrap(async (req, res) => {
    await tx(async db => {
      const run = (await db.query('SELECT requested_by,status FROM admin_workflow_runs WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!run) throw fail('Workflow run not found.', 404);
      if (run.status !== 'PENDING_APPROVAL') throw fail('This run is no longer awaiting approval.', 409);
      if (String(run.requested_by) === actorId(req)) throw fail('You cannot approve your own workflow request.', 403);
      await db.query(`UPDATE admin_workflow_runs SET status='APPROVED',approved_by=$1,updated_at=NOW() WHERE id=$2`, [actorId(req), req.params.id]);
      await db.query(`INSERT INTO admin_workflow_queue(id,run_id) VALUES($1,$2) ON CONFLICT(run_id) DO NOTHING`, [crypto.randomUUID(), req.params.id]);
      await audit(db, req, 'Workflow run approved', 'WORKFLOW_RUN', req.params.id);
    });
    res.json({ok: true, status: 'APPROVED', note: 'Approval recorded and queued for the workflow worker.'});
  }));

  router.post('/admin/workspace/runs/:id/decision', wrap(async (req, res) => {
    const decision = req.body?.decision;
    if (!['APPROVE','REJECT'].includes(decision)) throw fail('Choose approve or reject.');
    await tx(async db => {
      const run = (await db.query('SELECT requested_by,status FROM admin_workflow_runs WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!run) throw fail('Workflow run not found.', 404);
      if (run.status !== 'PENDING_APPROVAL') throw fail('This run is no longer awaiting approval.', 409);
      if (String(run.requested_by) === actorId(req)) throw fail('You cannot decide your own workflow request.', 403);
      const status = decision === 'APPROVE' ? 'APPROVED' : 'CANCELLED';
      await db.query('UPDATE admin_workflow_runs SET status=$1,approved_by=$2,updated_at=NOW() WHERE id=$3', [status, actorId(req), req.params.id]);
      if (decision === 'APPROVE') await db.query('INSERT INTO admin_workflow_queue(id,run_id) VALUES($1,$2) ON CONFLICT(run_id) DO NOTHING', [crypto.randomUUID(), req.params.id]);
      await audit(db, req, decision === 'APPROVE' ? 'Workflow run approved' : 'Workflow run rejected', 'WORKFLOW_RUN', req.params.id);
    });
    res.json({ok: true, status: decision === 'APPROVE' ? 'APPROVED' : 'CANCELLED'});
  }));
  return router;
}

module.exports = {createAdminWorkspaceRouter, TRIGGERS, ACTIONS};
