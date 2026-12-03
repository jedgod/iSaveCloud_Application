'use strict';

const crypto = require('crypto');
const {Router} = require('express');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {requireRecentAuthentication} = require('../lib/recent-auth');
const {createEngine} = require('../automation/user-automation-engine');

const fail = (status, message, code) => Object.assign(new Error(message), {status, code});
const actor = req => String(req.user?.id ?? req.auth?.userId ?? '');
const digest = value => crypto.createHash('sha256').update(String(value)).digest();

/**
 * Engine endpoints.
 *  - POST /automation-events and GET /automation-worker/health are for iSaveCloud services only. They need the service token
 *    (AUTOMATION_SERVICE_TOKEN); with no token configured they refuse every request. An end user's session can never publish an event.
 *  - Simulation, retry and cancel belong to the signed-in owner of the workflow or execution.
 */
function createUserAutomationEngineRouter(database = pool, authenticate = requireAuth, verify = requireRecentAuthentication, engine = createEngine({database}),
  serviceToken = () => process.env.AUTOMATION_SERVICE_TOKEN) {
  const router = Router();

  const service = (req, res, next) => {
    const expected = serviceToken();
    if (!expected) return res.status(503).json({error: 'The automation service token is not configured.', code: 'SERVICE_AUTH_NOT_CONFIGURED'});
    const given = req.get('x-service-token');
    if (!given || !crypto.timingSafeEqual(digest(given), digest(expected))) return res.status(401).json({error: 'Service authentication is required.', code: 'SERVICE_AUTH_REQUIRED'});
    return next();
  };
  const wrap = fn => async (req, res) => {
    try { await engine.ready(); await fn(req, res); }
    catch (error) {
      if (res.headersSent) return;
      if (error.status) return res.status(error.status).json({error: error.message, code: error.code});
      console.error('[automation-engine]', error.message);
      res.status(503).json({error: 'The request could not be completed. Please retry.'});
    }
  };
  const passes = (req, res) => new Promise(resolve => {
    let allowed = false;
    verify(req, res, () => { allowed = true; resolve(true); });
    res.once('finish', () => { if (!allowed) resolve(false); });
  });

  router.post('/automation-events', service, wrap(async (req, res) => {
    const body = req.body || {};
    const out = await engine.publishEvent(database, {userId: body.userId, type: body.type, payload: body.payload, idempotencyKey: body.idempotencyKey, occurredAt: body.occurredAt, source: 'service'});
    res.status(202).json(out);
  }));

  router.get('/automation-worker/health', service, wrap(async (_req, res) => { res.json(await engine.health()); }));

  router.use('/automation-executions', authenticate, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  // Test & Simulation: what would this event do? Nothing is queued or executed.
  router.post('/automation-workflows/:id/simulate', authenticate, wrap(async (req, res) => {
    const out = await engine.simulate(actor(req), req.params.id, {type: req.body?.type, payload: req.body?.payload});
    res.json(out);
  }));

  router.post('/automation-executions/:id/cancel', wrap(async (req, res) => {
    if (req.body?.confirm !== true) throw fail(400, 'Confirm to cancel this execution.');
    res.json({...(await engine.cancelExecution(actor(req), req.params.id)), message: 'Execution cancelled.'});
  }));

  router.post('/automation-executions/:id/retry', wrap(async (req, res) => {
    const meta = (await database.query('SELECT sensitive FROM user_automation_runs WHERE id=$1 AND user_id=$2 AND workflow_id IS NOT NULL', [String(req.params.id), actor(req)])).rows[0];
    if (!meta) throw fail(404, 'Execution not found.');
    // Sensitive actions are never retried automatically. A person may retry one, but only with fresh verification.
    if (meta.sensitive && !(await passes(req, res))) return;
    res.status(202).json({...(await engine.retryExecution(actor(req), req.params.id)), message: 'Retry queued. It is waiting for a worker.'});
  }));

  return router;
}

module.exports = {createUserAutomationEngineRouter};
