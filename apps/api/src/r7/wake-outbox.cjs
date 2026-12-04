'use strict';
/**
 * Sends the wake-up for each queued R7 command from r7.command_wake_outbox (written in the same transaction as the command).
 *
 * Each due row is leased, the device is sent a data-only "check in" push (services/push-fcm: no command, no user data), and the row ends as:
 *   sent      Firebase accepted at least one push
 *   skipped   nothing to do: pushing is off, the device has no push token (it still checks in every ~15 minutes), or the command is no longer waiting
 *   failed    every token was rejected, or transient failures used up the attempts
 * Transient failures are retried with bounded exponential backoff; a command expires after five minutes anyway, and an expired command is never woken for.
 * A crashed worker's lease runs out and the row is picked up again. The push is only a hint: the device still pulls the command over the signed API.
 */
const MAX_ATTEMPTS = 6;
const LEASE_SECONDS = 60;
const backoffMs = (attempts) => Math.min(5000 * 2 ** Math.max(0, attempts - 1), 120000);

function createWakeOutbox({ pool, push = require('../services/push-fcm'), intervalMs = 5000, maxAttempts = MAX_ATTEMPTS, log = console }) {
  let installed = null; let timer = null; let running = false; let again = false;

  async function present() {
    if (installed === null) installed = (await pool.query("SELECT to_regclass('r7.command_wake_outbox') AS t")).rows[0].t !== null;
    return installed;
  }

  async function finish(row, state, code) {
    await pool.query(`UPDATE r7.command_wake_outbox SET state=$2, last_error_code=$3, lease_until=NULL, sent_at=CASE WHEN $2='sent' THEN now() ELSE sent_at END, updated_at=now() WHERE id=$1`, [row.id, state, code]);
  }

  /** One pass over due rows. Returns how each ended, for tests and metrics. */
  async function runOnce(limit = 20) {
    const counts = { sent: 0, skipped: 0, failed: 0, retry: 0 };
    if (!(await present())) return counts;
    const rows = (await pool.query(
      `UPDATE r7.command_wake_outbox o SET state='leased', lease_until=now()+make_interval(secs => ${LEASE_SECONDS}), attempts=o.attempts+1, updated_at=now()
        WHERE o.id IN (SELECT id FROM r7.command_wake_outbox
                        WHERE (state='pending' AND available_at<=now()) OR (state='leased' AND lease_until<now())
                        ORDER BY available_at LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING o.*`, [limit])).rows;
    for (const row of rows) {
      const command = (await pool.query('SELECT state, expires_at FROM r7.commands WHERE id=$1', [row.command_id])).rows[0];
      if (!command || command.state !== 'pending' || new Date(command.expires_at).getTime() <= Date.now()) {
        await finish(row, 'skipped', command ? 'COMMAND_NOT_WAITING' : 'COMMAND_GONE'); counts.skipped += 1; continue;
      }
      let result;
      try { result = await push.wakeDeviceResult(row.owner_id, row.device_id, 'COMMAND'); } catch { result = { configured: true, tokens: 0, sent: 0, transient: true }; }
      if (!result.configured) { await finish(row, 'skipped', 'PUSH_NOT_CONFIGURED'); counts.skipped += 1; }
      else if (result.sent > 0) { await finish(row, 'sent', null); counts.sent += 1; }
      else if (result.transient && row.attempts < maxAttempts) {
        await pool.query(`UPDATE r7.command_wake_outbox SET state='pending', lease_until=NULL, last_error_code='PUSH_TRANSIENT', available_at=now()+make_interval(secs => $2::double precision), updated_at=now() WHERE id=$1`, [row.id, backoffMs(row.attempts) / 1000]);
        counts.retry += 1;
      } else if (result.tokens === 0 && !result.transient) { await finish(row, 'skipped', 'NO_PUSH_TOKEN'); counts.skipped += 1; }
      else { await finish(row, 'failed', result.transient ? 'PUSH_RETRIES_EXHAUSTED' : 'PUSH_TOKEN_REJECTED'); counts.failed += 1; }
    }
    if (counts.failed) log.warn(`[r7] ${counts.failed} command wake-up(s) could not be delivered`);
    return counts;
  }

  /** Runs a pass soon (right after a command is queued); passes never overlap in this process. */
  function kick() {
    if (running) { again = true; return; }
    running = true;
    setImmediate(async () => {
      try { do { again = false; await runOnce(); } while (again); } catch (error) { log.warn(`[r7] wake-up outbox pass failed: ${error.message}`); } finally { running = false; }
    });
  }

  function start() { if (!timer) { timer = setInterval(kick, intervalMs); if (timer.unref) timer.unref(); } }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  return { runOnce, kick, start, stop };
}

// The outbox of the running API, so other routes that queue R7 commands (routes/secure-commands.js) can ask for a prompt pass.
let current = null;
const setCurrent = (outbox) => { current = outbox; };
const kickCurrent = () => { if (current) current.kick(); };

module.exports = { createWakeOutbox, setCurrent, kickCurrent, MAX_ATTEMPTS, backoffMs };
