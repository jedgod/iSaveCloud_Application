'use strict';

const fs = require('fs');
const path = require('path');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {TRIGGERS, TEMPLATES} = require('../automation/user-workflow-catalog');

const MIGRATION = path.join(__dirname, '../../db/migrations/20261203_user_automations.sql');
const CATEGORIES = ['Security & Account', 'Device Protection', 'Cloud Storage & Backup', 'Family & Alerts'];
const KIND_CATEGORY = {theft: 'Device Protection', sim: 'Security & Account', backup: 'Cloud Storage & Backup', recovery: 'Device Protection', login: 'Security & Account'};
const actor = req => String(req.user?.id ?? req.auth?.userId ?? '');

/**
 * The personal Automation Dashboard. Every figure is counted from this user's own records.
 * "Confirmed" means a run whose action handler confirmed it; queued runs are never counted as completed.
 */
function createUserDashboardRouter(database = pool, authenticate = requireAuth) {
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

  router.use('/automation-dashboard', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  router.get('/automation-dashboard', async (req, res) => {
    try {
      await ensure();
      const me = actor(req);
      const q = (sql, params = [me]) => database.query(sql, params).then(result => result.rows);
      const [automations, workflows, runs, approvals, failed, activity, devices] = await Promise.all([
        q(`SELECT a.id,a.kind,a.title,a.state,(SELECT r.status FROM user_automation_runs r WHERE r.automation_id=a.id ORDER BY r.created_at DESC LIMIT 1) AS last_status FROM user_automations a WHERE a.user_id=$1 AND a.state IN ('ACTIVE','PAUSED') ORDER BY a.updated_at DESC LIMIT 200`),
        q(`SELECT id,name,status,definition,updated_at FROM user_automation_workflows WHERE user_id=$1 AND status<>'ARCHIVED' ORDER BY updated_at DESC LIMIT 200`),
        q(`SELECT COUNT(*) FILTER (WHERE status='EXECUTED' AND handler IS NOT NULL AND confirmed_at IS NOT NULL)::int AS confirmed, COUNT(*) FILTER (WHERE status='FAILED')::int AS failed
             FROM user_automation_runs WHERE user_id=$1 AND COALESCE(completed_at, created_at) >= NOW() - INTERVAL '30 days'`),
        q(`SELECT id,title,kind,device_name AS "deviceName",reason,expires_at AS "expiresAt" FROM user_authorizations WHERE approver_id=$1 AND status='PENDING' AND expires_at>NOW() ORDER BY created_at DESC LIMIT 5`),
        q(`SELECT r.id,COALESCE(a.title, r.workflow_snapshot->>'name') AS automation,r.error_message AS "errorMessage",COALESCE(r.completed_at,r.created_at) AS at FROM user_automation_runs r LEFT JOIN user_automations a ON a.id=r.automation_id WHERE r.user_id=$1 AND r.status='FAILED' ORDER BY COALESCE(r.completed_at,r.created_at) DESC LIMIT 5`),
        q(`SELECT l.id,l.action,l.outcome,l.created_at AS at,a.title AS automation FROM user_automation_audit l LEFT JOIN user_automations a ON a.id=l.automation_id WHERE l.user_id=$1 ORDER BY l.created_at DESC LIMIT 8`),
        q(`SELECT COUNT(*)::int AS n FROM devices WHERE "userId"=$1`),
      ]);

      const triggerGroup = definition => TRIGGERS[definition?.trigger?.type]?.group;
      const counts = Object.fromEntries(CATEGORIES.map(name => [name, 0])); counts.Other = 0;
      for (const row of automations) counts[KIND_CATEGORY[row.kind] || 'Other'] += 1;
      for (const row of workflows) counts[triggerGroup(row.definition) || 'Other'] += 1;

      const activeWorkflows = workflows.filter(row => row.status === 'ACTIVE');
      const activeAutomations = automations.filter(row => row.state === 'ACTIVE');
      const triggerTypes = new Set(activeWorkflows.map(row => row.definition?.trigger?.type).filter(Boolean));
      const finished = runs[0].confirmed + runs[0].failed;
      const used = new Set(workflows.map(row => row.definition?.trigger?.type));
      const hasDevices = devices[0].n > 0;
      const recommendations = TEMPLATES.filter(template => !used.has(template.definition.trigger.type))
        .sort((a, b) => Number(hasDevices && TRIGGERS[b.definition.trigger.type]?.deviceScoped) - Number(hasDevices && TRIGGERS[a.definition.trigger.type]?.deviceScoped))
        .slice(0, 4).map(template => ({id: template.id, name: template.name, description: template.description, category: TRIGGERS[template.definition.trigger.type]?.group || 'Other'}));

      res.json({
        stats: {
          activeAutomations: activeWorkflows.length + activeAutomations.length, activeTriggers: triggerTypes.size, confirmedActions30d: runs[0].confirmed,
          pendingApprovals: approvals.length, failed30d: runs[0].failed, successRate: finished ? Math.round((runs[0].confirmed / finished) * 1000) / 10 : null,
        },
        categories: Object.entries(counts).filter(([name, n]) => CATEGORIES.includes(name) || n > 0).map(([label, count]) => ({label, count})),
        active: [
          ...activeWorkflows.map(row => ({source: 'workflow', id: row.id, name: row.name, category: triggerGroup(row.definition) || 'Other'})),
          ...activeAutomations.map(row => ({source: 'automation', id: row.id, name: row.title, category: KIND_CATEGORY[row.kind] || 'Other', lastStatus: row.last_status})),
        ].slice(0, 6),
        upcoming: activeWorkflows.filter(row => row.definition?.trigger?.type === 'SCHEDULE' && row.definition.schedule).map(row => ({id: row.id, name: row.name, schedule: row.definition.schedule})).slice(0, 5),
        pendingApprovals: approvals, failed, activity, recommendations, hasWorkflows: workflows.length > 0,
      });
    } catch (error) {
      if (res.headersSent) return;
      console.error('[user-dashboard]', error.message);
      res.status(503).json({error: 'The request could not be completed. Please retry.'});
    }
  });

  return router;
}

module.exports = {createUserDashboardRouter};
