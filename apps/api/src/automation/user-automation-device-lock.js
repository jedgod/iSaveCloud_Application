'use strict';

const crypto = require('crypto');

/**
 * Automation lock execution is intentionally disabled until the worker can present its
 * single-use owner grant to Tenant MDM Command Center through a signed delegated request.
 * It must never fall back to an independent R7 command queue.
 */
const fail = (message, code, retryable = false) => Object.assign(new Error(message), {code, retryable});
const requestKeyFor = (runId, position) => crypto.createHash('sha256').update(`automation-lock:${runId}:${position}`).digest('hex');

const ACTION_META = {
  REQUEST_DEVICE_LOCK: {requiresGrant: true, async: true, grantAction: 'LOCK_DEVICE'},
};

/** Retained compatibility shape; automation must never enqueue device locks through R7. */
function createR7LockPort() {
  return {
    async enqueueLock() {
      throw fail('Automated locks are paused until a delegated authorization can be submitted to Tenant MDM Command Center.', 'MDM_DELEGATION_REQUIRED');
    },
    async getCommand() {
      return null;
    },
    async findByRequestKey() {
      return null;
    },
  };
}

/** Where is the R7 command now, as the automation sees it. A pending command past its expiry was never delivered. */
function commandState(command, now = Date.now()) {
  if (!command) return {state: 'FAILED', resultCode: 'COMMAND_NOT_FOUND'};
  const expired = new Date(command.expires_at).getTime() <= now;
  if (command.state === 'acknowledged') return {state: 'ACKNOWLEDGED', acknowledgedAt: command.acknowledged_at, deliveredAt: command.leased_at};
  if (command.state === 'failed') return {state: 'FAILED', resultCode: command.result_code || 'DEVICE_COMMAND_FAILED', deliveredAt: command.leased_at};
  if (command.state === 'expired' || command.state === 'cancelled' || expired) return {state: 'EXPIRED', resultCode: 'DEVICE_COMMAND_EXPIRED', deliveredAt: command.leased_at};
  if (command.state === 'leased') return {state: 'DELIVERED', deliveredAt: command.leased_at};
  return {state: 'QUEUED'};
}

function createDeviceLockHandler({port}) {
  /** One reservation per step. The unique row is the serialization point; the grant is consumed in the same transaction. */
  async function reserve(db, run, step) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO user_automation_device_commands(id,run_id,step_position,owner_id,device_id,action,request_key) VALUES($1,$2,$3,$4,$5,'LOCK_DEVICE',$6)
         ON CONFLICT ON CONSTRAINT user_automation_device_commands_step DO NOTHING RETURNING *`,
        [crypto.randomUUID(), run.id, step.position, run.user_id, run.device_id, requestKeyFor(run.id, step.position)]);
      if (!inserted.rowCount) {
        const link = (await client.query('SELECT * FROM user_automation_device_commands WHERE run_id=$1 AND step_position=$2', [run.id, step.position])).rows[0];
        const grant = link.grant_id ? (await client.query('SELECT * FROM user_automation_grants WHERE id=$1', [link.grant_id])).rows[0] : null;
        await client.query('COMMIT');
        return {link, grant};
      }
      const grant = (await client.query(
        `UPDATE user_automation_grants SET consumed_at=NOW() WHERE run_id=$1 AND action='LOCK_DEVICE' AND owner_id=$2 AND device_id=$3 AND consumed_at IS NULL AND expires_at>NOW() RETURNING *`,
        [run.id, run.user_id, run.device_id])).rows[0];
      if (!grant) { await client.query('ROLLBACK'); throw fail('There is no valid, unused approval for this lock. Approve the execution again with multi-factor verification.', 'APPROVAL_GRANT_INVALID'); }
      const link = (await client.query('UPDATE user_automation_device_commands SET grant_id=$1 WHERE id=$2 RETURNING *', [grant.id, inserted.rows[0].id])).rows[0];
      await client.query('COMMIT');
      return {link, grant};
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  }

  async function execute({db, run, step}) {
    if (!run.device_id) throw fail('This lock is not tied to a device.', 'DEVICE_REQUIRED');
    const {link, grant} = await reserve(db, run, step);
    if (link.command_id) return {confirmed: false, pending: true, commandId: link.command_id, state: link.state};
    // A refused request is final for this step: the single-use approval is already spent.
    if (link.state === 'FAILED') throw fail(`The device command service refused the lock (${link.result_code || 'denied'}).`, String(link.result_code || 'COMMAND_DENIED').slice(0, 60));
    if (!grant) throw fail('The approval for this lock is missing.', 'APPROVAL_GRANT_INVALID');
    let command;
    try {
      command = await port.enqueueLock({ownerId: run.user_id, deviceId: run.device_id, requestKey: link.request_key, stepUp: {verifiedAt: grant.verified_at, method: grant.verification_method}, currentDeviceId: grant.current_device_id});
    } catch (error) {
      const refused = Number.isInteger(error.status) && error.status < 500;
      await db.query(`UPDATE user_automation_device_commands SET state='FAILED',result_code=$2,failed_at=NOW() WHERE id=$1`, [link.id, String(error.code || 'COMMAND_DENIED').slice(0, 64)]);
      throw fail(refused ? `The device command service refused the lock (${error.code || 'denied'}).` : 'The device command service is unavailable.', String(error.code || 'COMMAND_UNAVAILABLE').slice(0, 60), false);
    }
    await db.query(`UPDATE user_automation_device_commands SET command_id=$2,state='QUEUED',queued_at=NOW() WHERE id=$1 AND command_id IS NULL`, [link.id, String(command.id)]);
    return {confirmed: false, pending: true, commandId: String(command.id), state: 'QUEUED'};
  }

  execute.meta = ACTION_META.REQUEST_DEVICE_LOCK;
  execute.poll = async ({link}) => commandState(await port.getCommand({ownerId: link.owner_id, commandId: link.command_id}));
  // After a crash between "R7 queued it" and "we recorded it": find the command by its idempotency key instead of guessing.
  execute.reconcile = async ({link}) => {
    const command = await port.findByRequestKey({ownerId: link.owner_id, requestKey: link.request_key});
    return command ? String(command.id) : null;
  };
  return execute;
}

module.exports = {createDeviceLockHandler, createR7LockPort, commandState, requestKeyFor, ACTION_META};
