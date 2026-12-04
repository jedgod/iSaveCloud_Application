'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {DEFAULTS, resolve, validatePatch, SENSITIVE} = require('../automation/user-automation-settings');
const {WORKFLOW_LIMITS, ACTIVE_WORKFLOW_LIMITS, loadPlan} = require('../automation/user-automation-plan');

const MIGRATION = path.join(__dirname, '../../db/migrations/20261203_user_automations.sql');
const fail = (status, message, code) => Object.assign(new Error(message), {status, code});
const role = req => String(req.user?.role || '').toUpperCase();
const actor = req => String(req.user?.id ?? req.auth?.userId ?? '');

/** Preferences and account usage for personal automations. Every value is validated by the server and stored per user. */
function createUserSettingsRouter(database = pool, authenticate = requireAuth) {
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
      if (error.status) return res.status(error.status).json({error: error.message, code: error.code});
      console.error('[user-settings]', error.message);
      res.status(503).json({error: 'The request could not be completed. Please retry.'});
    }
  };
  async function tx(fn) {
    const client = await database.connect();
    try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  const audit = (db, req, action, outcome, detail = {}) => db.query(
    `INSERT INTO user_automation_audit(id,user_id,automation_id,actor_id,actor_role,action,outcome,detail) VALUES($1,$2,NULL,$2,$3,$4,$5,$6::jsonb)`,
    [crypto.randomUUID(), actor(req), role(req) || null, action, outcome, JSON.stringify(detail)]);

  async function account(userId) {
    const plan = await loadPlan(database, userId);
    const one = async (sql, params = [userId]) => Number((await database.query(sql, params)).rows[0].n);
    const [workflows, active, drafts, runs, devices] = await Promise.all([
      one(`SELECT COUNT(*) AS n FROM user_automation_workflows WHERE user_id=$1 AND status<>'ARCHIVED'`),
      one(`SELECT COUNT(*) AS n FROM user_automation_workflows WHERE user_id=$1 AND status='ACTIVE'`),
      one(`SELECT COUNT(*) AS n FROM user_automation_workflows WHERE user_id=$1 AND status='DRAFT' AND activated_at IS NULL`),
      one(`SELECT COUNT(*) AS n FROM user_automation_runs WHERE user_id=$1 AND created_at >= NOW() - INTERVAL '30 days'`),
      one(`SELECT COUNT(*) AS n FROM devices WHERE "userId"=$1`),
    ]);
    return {
      planId: plan.planId, subscriptionStatus: plan.status, subscriptionActive: !plan.inactive,
      limits: {workflows: WORKFLOW_LIMITS[plan.planId], activeWorkflows: ACTIVE_WORKFLOW_LIMITS[plan.planId]},
      limitsAreProposed: true, usage: {workflows, activeWorkflows: active, draftWorkflows: drafts, runsLast30Days: runs, devices},
    };
  }

  router.use('/automation-settings', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  router.get('/automation-settings', wrap(async (req, res) => {
    const row = (await database.query('SELECT settings, updated_at FROM user_automation_settings WHERE user_id=$1', [actor(req)])).rows[0];
    res.json({settings: resolve(row?.settings), defaults: DEFAULTS, updatedAt: row?.updated_at || null, account: await account(actor(req))});
  }));

  router.patch('/automation-settings', wrap(async (req, res) => {
    const {clean, error} = validatePatch(req.body);
    if (error) throw fail(400, error, 'INVALID_SETTINGS');
    const saved = await tx(async db => {
      // A default device list may only name devices registered to this account.
      const ids = clean.general?.defaultDevices;
      if (Array.isArray(ids)) {
        const found = (await db.query('SELECT id FROM devices WHERE "userId"=$1 AND id = ANY($2::text[])', [actor(req), ids])).rowCount;
        if (found !== new Set(ids).size) throw fail(400, 'One of the selected devices is not registered to your account.', 'DEVICE_NOT_OWNED');
      }
      const current = (await db.query('SELECT settings FROM user_automation_settings WHERE user_id=$1 FOR UPDATE', [actor(req)])).rows[0];
      const before = resolve(current?.settings);
      const merged = resolve({...before, ...Object.fromEntries(Object.entries(clean).map(([section, values]) => [section, {...before[section], ...values}]))});
      await db.query(
        `INSERT INTO user_automation_settings(user_id,settings,updated_at) VALUES($1,$2::jsonb,NOW()) ON CONFLICT (user_id) DO UPDATE SET settings=EXCLUDED.settings, updated_at=NOW()`,
        [actor(req), JSON.stringify(merged)]);
      const changed = Object.entries(clean).flatMap(([section, values]) => Object.keys(values).filter(key => JSON.stringify(before[section][key]) !== JSON.stringify(merged[section][key])).map(key => `${section}.${key}`));
      await audit(db, req, 'settings.update', 'SUCCESS', {changed, sensitive: changed.filter(item => SENSITIVE.has(item))});
      return merged;
    });
    res.json({settings: saved, message: 'Settings saved.'});
  }));

  // Stops every active workflow from running. History and audit records are kept, and each workflow can be enabled again.
  router.post('/automation-settings/account/pause-all', wrap(async (req, res) => {
    if (req.body?.confirm !== true) throw fail(400, 'Confirm to pause all active workflows.');
    const count = await tx(async db => {
      const result = await db.query(`UPDATE user_automation_workflows SET status='PAUSED',updated_at=NOW() WHERE user_id=$1 AND status='ACTIVE' RETURNING id`, [actor(req)]);
      await audit(db, req, 'workflow.pause_all', 'SUCCESS', {count: result.rowCount});
      return result.rowCount;
    });
    res.json({count, message: count ? `Paused ${count} workflow${count === 1 ? '' : 's'}.` : 'No workflows were active.'});
  }));

  // Only drafts that were never switched on can be deleted. Anything that was active is archived instead, so its history stays.
  router.post('/automation-settings/account/delete-drafts', wrap(async (req, res) => {
    if (req.body?.confirm !== true) throw fail(400, 'Confirm to delete your unused draft workflows.');
    const count = await tx(async db => {
      const result = await db.query(`DELETE FROM user_automation_workflows WHERE user_id=$1 AND status='DRAFT' AND activated_at IS NULL RETURNING id`, [actor(req)]);
      await audit(db, req, 'workflow.delete_drafts', 'SUCCESS', {count: result.rowCount});
      return result.rowCount;
    });
    res.json({count, message: count ? `Deleted ${count} draft workflow${count === 1 ? '' : 's'}.` : 'There were no unused drafts to delete.'});
  }));

  return router;
}

module.exports = {createUserSettingsRouter};
