'use strict';

const crypto = require('crypto');

/**
 * REQUEST_DEVICE_LOCK for personal workflows.
 *
 * The worker never locks a device itself and never decides whether a lock is allowed. It asks the existing R7 command pipeline
 * (r7/commands.cjs enqueue) exactly as the owner's own request would, and R7 applies, unchanged: owner match, attestation and freshness,
 * ownership-dispute freeze, the same-device rule, the risk gate and the MFA step-up window.
 *
 * The worker has no interactive session, so it carries the owner's approval instead:
 *   - the owner approves ONE execution with fresh MFA; that creates a single-use grant (user_automation_grants) bound to the owner,
 *     the device, the run, the action and the MFA freshness window;
 *   - the worker consumes the grant, then presents the MFA time recorded in it to R7. It can never supply a newer time, so R7's own
 *     5-minute freshness rule still applies and a late worker is refused;
 *   - one step can request one command (unique link row plus an idempotency key derived from the run), so crashes and concurrent workers
 *     cannot issue a second lock.
 *
 * "Command accepted" is not "device locked": the lifecycle is authorized, queued, delivered (agent pulled it), acknowledged (signed agent
 * receipt) and verified (a trusted execution result). R7 has no OS-level verification result yet, so a lock normally stops at
 * acknowledged and the execution is reported as acknowledged but unverified, never as completed.
 */
const fail = (message, code, retryable = false) => Object.assign(new Error(message), {code, retryable});
const requestKeyFor = (runId, position) => crypto.createHash('sha256').update(`automation-lock:${runId}:${position}`).digest('hex');

const ACTION_META = {
  REQUEST_DEVICE_LOCK: {requiresGrant: true, async: true, grantAction: 'LOCK_DEVICE'},
};

/** The production port: thin wrappers over R7. Policy lives in R7; nothing is re-implemented here. */
function createR7LockPort({pool, r7 = require('../r7/commands.cjs')}) {
  return {
    async enqueueLock({ownerId, deviceId, requestKey, stepUp, currentDeviceId}) {
      const flags = (await pool.query(
        `SELECT COALESCE((to_jsonb(u)->>'operations_suspended')::boolean, false) AS suspended, (to_jsonb(u)->>'account_deleted_at') IS NOT NULL AS deleted FROM users u WHERE u.id::text=$1`, [ownerId])).rows[0] || {suspended: false, deleted: false};
      return r7.enqueue({pool, actor: {id: ownerId, suspended: flags.suspended, deleted: flags.deleted, currentDeviceId: currentDeviceId || ''}, deviceId, action: 'LOCK_DEVICE', requestKey, stepUp, payload: {}});
    },
    async getCommand({ownerId, commandId}) {
      return (await pool.query('SELECT * FROM r7.commands WHERE id=$1 AND owner_id=$2', [commandId, ownerId])).rows[0] || null;
    },
    async findByRequestKey({ownerId, requestKey}) {
      return (await pool.query('SELECT * FROM r7.commands WHERE owner_id=$1 AND request_key=$2', [ownerId, requestKey])).rows[0] || null;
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
