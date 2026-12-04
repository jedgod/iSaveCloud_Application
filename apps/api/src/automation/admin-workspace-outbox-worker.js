'use strict';

const crypto = require('crypto');
const {pool: defaultPool} = require('../db');
const {handlers: defaultHandlers} = require('./admin-workspace-actions');

const LEASE_SECONDS = 60;
const MAX_ATTEMPTS = 8;
const POLL_INTERVAL = 1500;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function createWorker({pool = defaultPool, workerId = process.env.ADMIN_WORKSPACE_WORKER_ID || crypto.randomUUID(), handlers = defaultHandlers} = {}) {
  async function claimOutboxEvent() {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`SELECT id,event_id FROM admin_workspace_outbox WHERE ((status='PENDING' AND available_at<=NOW()) OR (status='FAILED' AND attempts<$1 AND available_at<=NOW()) OR (status='PROCESSING' AND lease_until<NOW())) ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [MAX_ATTEMPTS]);
      if (!result.rowCount) { await client.query('COMMIT'); return null; }
      const item = result.rows[0];
      const leaseOwner = `${workerId}:${crypto.randomUUID()}`;
      await client.query(`UPDATE admin_workspace_outbox SET status='PROCESSING',locked_by=$1,locked_at=NOW(),lease_until=NOW()+($2*INTERVAL '1 second'),attempts=attempts+1 WHERE id=$3`, [leaseOwner, LEASE_SECONDS, item.id]);
      await client.query('COMMIT');
      return {...item, leaseOwner};
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async function processDomainEvent(item) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`SELECT id FROM admin_workspace_outbox WHERE id=$1 AND event_id=$2 AND status='PROCESSING' AND locked_by=$3 AND lease_until>NOW() FOR UPDATE`, [item.id, item.event_id, item.leaseOwner]);
      if (!result.rowCount) throw Object.assign(new Error('Outbox lease lost.'), {code: 'LEASE_LOST'});
      // Event matching and run creation happen atomically with the source event.
      // This worker acknowledges the durable outbox record without duplicating runs.
      const marked = await client.query(`UPDATE admin_workspace_outbox SET status='PUBLISHED',published_at=NOW(),locked_by=NULL,locked_at=NULL,lease_until=NULL,last_error=NULL WHERE id=$1 AND locked_by=$2 AND lease_until>NOW()`, [item.id, item.leaseOwner]);
      if (!marked.rowCount) throw Object.assign(new Error('Outbox lease lost before commit.'), {code: 'LEASE_LOST'});
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async function failOutbox(item, error) {
    await pool.query(`UPDATE admin_workspace_outbox SET status=CASE WHEN attempts >= $1 THEN 'FAILED' ELSE 'PENDING' END,available_at=NOW()+(LEAST(3600,POWER(2,LEAST(attempts,10))) * INTERVAL '1 second'),locked_by=NULL,locked_at=NULL,lease_until=NULL,last_error=$2 WHERE id=$3 AND status='PROCESSING' AND locked_by=$4`, [MAX_ATTEMPTS, String(error.message || 'Worker error').slice(0, 1000), item.id, item.leaseOwner]);
  }

  async function claimRun() {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`SELECT q.id AS queue_id,r.id AS run_id,r.workflow_id,w.actions,r.attempts,r.trigger_event_id FROM admin_workflow_queue q JOIN admin_workflow_runs r ON r.id=q.run_id JOIN admin_workflows w ON w.id=r.workflow_id WHERE ((q.status='PENDING' AND q.available_at<=NOW()) OR (q.status='PROCESSING' AND q.lease_until<NOW())) AND r.status IN ('QUEUED','APPROVED','RUNNING') ORDER BY q.available_at FOR UPDATE OF q,r SKIP LOCKED LIMIT 1`);
      if (!result.rowCount) { await client.query('COMMIT'); return null; }
      const run = result.rows[0];
      const leaseOwner = `${workerId}:${crypto.randomUUID()}`;
      await client.query(`UPDATE admin_workflow_queue SET status='PROCESSING',locked_by=$1,lease_until=NOW()+($2*INTERVAL '1 second') WHERE id=$3`, [leaseOwner, LEASE_SECONDS, run.queue_id]);
      await client.query(`UPDATE admin_workflow_runs SET status='RUNNING',lease_owner=$1,lease_until=NOW()+($2*INTERVAL '1 second'),started_at=COALESCE(started_at,NOW()),attempts=attempts+1,updated_at=NOW() WHERE id=$3`, [leaseOwner, LEASE_SECONDS, run.run_id]);
      await client.query('COMMIT');
      return {...run, attempts: Number(run.attempts || 0) + 1, leaseOwner};
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async function executeRun(run) {
    const results = [];
    let error = null;
    try {
      const event = run.trigger_event_id ? (await pool.query('SELECT id,event_type,source_module,actor_id,target_id,payload FROM admin_workspace_events WHERE id=$1', [run.trigger_event_id])).rows[0] || null : null;
      for (const action of run.actions || []) {
        const handler = handlers[action.type];
        if (typeof handler !== 'function') throw Object.assign(new Error(`Action handler is not configured: ${action.type}`), {code: 'ACTION_HANDLER_NOT_CONFIGURED'});
        results.push({type: action.type, result: await handler({action, runId: run.run_id, workflowId: run.workflow_id, workerId, event, idempotencyKey: `workflow-run:${run.run_id}:${action.type}`, pool})});
      }
    } catch (cause) { error = cause; }

    const terminal = Boolean(error) && (['ACTION_HANDLER_NOT_CONFIGURED','ACTION_NO_TARGET'].includes(error.code) || run.attempts >= MAX_ATTEMPTS);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ownership = await client.query(`SELECT id FROM admin_workflow_runs WHERE id=$1 AND status='RUNNING' AND lease_owner=$2 AND lease_until>NOW() FOR UPDATE`, [run.run_id, run.leaseOwner]);
      if (!ownership.rowCount) throw Object.assign(new Error('Run lease lost; stale result fenced.'), {code: 'LEASE_LOST'});
      if (error && !terminal) {
        await client.query(`UPDATE admin_workflow_runs SET status='QUEUED',error_code=$1,error_message=$2,lease_owner=NULL,lease_until=NULL,updated_at=NOW() WHERE id=$3`, [error.code || 'EXECUTION_FAILED', String(error.message).slice(0, 450), run.run_id]);
        await client.query(`UPDATE admin_workflow_queue SET status='PENDING',locked_by=NULL,lease_until=NULL,available_at=NOW()+(LEAST(3600,POWER(2,LEAST($1,10)))*INTERVAL '1 second') WHERE run_id=$2 AND locked_by=$3`, [run.attempts, run.run_id, run.leaseOwner]);
      } else {
        const status = error ? 'FAILED' : 'COMPLETED';
        const updated = await client.query(`UPDATE admin_workflow_runs SET status=$1,execution_result=$2::jsonb,error_code=$3,error_message=$4,completed_at=NOW(),lease_owner=NULL,lease_until=NULL,updated_at=NOW() WHERE id=$5 AND lease_owner=$6 AND lease_until>NOW()`, [status, JSON.stringify(error ? [] : results), error?.code || null, error ? String(error.message).slice(0, 450) : null, run.run_id, run.leaseOwner]);
        if (!updated.rowCount) throw Object.assign(new Error('Run lease lost before completion.'), {code: 'LEASE_LOST'});
        await client.query(`UPDATE admin_workflow_queue SET status=$1,locked_by=NULL,lease_until=NULL WHERE run_id=$2 AND locked_by=$3`, [status, run.run_id, run.leaseOwner]);
      }
      await client.query('COMMIT');
    } catch (cause) { await client.query('ROLLBACK'); throw cause; }
    finally { client.release(); }
  }

  async function processOne() {
    const event = await claimOutboxEvent();
    if (event) { try { await processDomainEvent(event); } catch (error) { if (error.code !== 'LEASE_LOST') await failOutbox(event, error); else throw error; } return true; }
    const run = await claimRun();
    if (run) { await executeRun(run); return true; }
    return false;
  }

  async function start() {
    let stopping = false;
    const stop = () => { stopping = true; };
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
    while (!stopping) {
      try { if (!(await processOne())) await sleep(POLL_INTERVAL); }
      catch (error) { console.error('[admin-workspace-worker]', error.message); await sleep(POLL_INTERVAL); }
    }
  }

  return {claimOutboxEvent, processDomainEvent, claimRun, executeRun, processOne, start};
}

const worker = createWorker();
if (require.main === module) worker.start().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = {...worker, createWorker};
