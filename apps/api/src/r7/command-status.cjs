'use strict';
/**
 * The owner's view of one R7 command. The state is derived from what the server itself recorded, never from a client:
 *   queued               committed; the wake-up has not gone out yet
 *   delivery_pending     the wake-up push was sent (or there is no push), waiting for the device to collect the command
 *   delivered            the device collected it over the signed API
 *   acknowledged         the device signed a receipt saying it handled it; NOT proof the operating system acted
 *   execution_confirmed  the device's signed evidence passed the server's checks (r7/command-results.cjs)
 *   failed               the device reported failure, or its evidence did not pass the checks (evidenceReasons say why)
 *   expired / cancelled  never carried out
 * Only execution_confirmed may be shown as "Lock confirmed".
 */
function toStatus(command, { outbox = null, result = null, now = Date.now() } = {}) {
  const iso = (v) => (v ? new Date(v).toISOString() : undefined);
  const base = {
    id: command.id, action: command.action, createdAt: iso(command.created_at), expiresAt: iso(command.expires_at),
    deliveredAt: iso(command.leased_at), acknowledgedAt: iso(command.acknowledged_at),
    wakeUp: outbox ? { state: outbox.state, attempts: outbox.attempts, code: outbox.last_error_code || undefined, sentAt: iso(outbox.sent_at) } : undefined,
  };
  let state;
  let failureCode;
  let evidenceReasons;
  if (result) {
    state = result.outcome === 'verified' ? 'execution_confirmed' : 'failed';
    if (result.outcome !== 'verified') { failureCode = 'EVIDENCE_NOT_VERIFIED'; evidenceReasons = result.reasons || []; }
    base.verifiedAt = result.outcome === 'verified' ? iso(result.recorded_at) : undefined;
  } else if (command.state === 'failed') { state = 'failed'; failureCode = command.result_code || 'DEVICE_REPORTED_FAILURE'; }
  else if (command.state === 'cancelled') { state = 'cancelled'; failureCode = command.result_code || undefined; }
  else if (command.state === 'expired' || (command.state === 'pending' && new Date(command.expires_at).getTime() <= now)) {
    state = 'expired'; failureCode = command.leased_at ? 'DEVICE_DID_NOT_REPORT' : 'DEVICE_DID_NOT_COLLECT';
  }
  else if (command.state === 'acknowledged') state = 'acknowledged';
  else if (command.state === 'leased') state = 'delivered';
  else state = outbox && outbox.state !== 'pending' && outbox.state !== 'leased' ? 'delivery_pending' : 'queued';
  return { ...base, state, failureCode, evidenceReasons };
}

async function commandStatus(pool, { ownerId, commandId }) {
  const command = (await pool.query('SELECT * FROM r7.commands WHERE id=$1 AND owner_id=$2', [commandId, ownerId])).rows[0];
  if (!command) return null;
  const optional = async (table, sql) => ((await pool.query('SELECT to_regclass($1) AS t', [table])).rows[0].t ? (await pool.query(sql, [commandId])).rows[0] || null : null);
  const outbox = await optional('r7.command_wake_outbox', 'SELECT state, attempts, last_error_code, sent_at FROM r7.command_wake_outbox WHERE command_id=$1');
  const result = await optional('r7.command_results', 'SELECT outcome, reasons, recorded_at FROM r7.command_results WHERE command_id=$1');
  return toStatus(command, { outbox, result });
}

module.exports = { toStatus, commandStatus };
