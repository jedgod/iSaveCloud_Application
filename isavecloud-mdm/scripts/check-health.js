'use strict';

/**
 * Operational health check with alert delivery. Run it on a schedule (every 5 minutes) from the production scheduler.
 * It alerts on: service unreachable or unhealthy, provider credentials expired or near expiry, and a non-empty dead-letter outbox.
 * It never treats an accepted APNs notification or a queued command as proof that a device executed anything.
 *
 * Environment: MDM_HEALTH_URL (required), MDM_ALERT_WEBHOOK_URL, MDM_HEALTH_AUTHORIZATION, MDM_ALERT_STATE_FILE, MDM_DEAD_OUTBOX_ALERT_LIMIT
 * Exit code: 0 healthy, 1 any alert raised or the check itself failed (so a plain cron wrapper also notices).
 */
const fs = require('node:fs');
const path = require('node:path');

const HEALTH_URL = process.env.MDM_HEALTH_URL;
const WEBHOOK_URL = process.env.MDM_ALERT_WEBHOOK_URL;
const AUTHORIZATION = process.env.MDM_HEALTH_AUTHORIZATION || '';
const STATE_FILE = process.env.MDM_ALERT_STATE_FILE || '/var/lib/isavecloud-mdm/alert-state.json';
const DEAD_OUTBOX_LIMIT = Number(process.env.MDM_DEAD_OUTBOX_ALERT_LIMIT || 0);
const REQUEST_TIMEOUT_MS = 10_000;

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), {recursive: true});
  const temporary = `${STATE_FILE}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2), {mode: 0o600});
  fs.renameSync(temporary, STATE_FILE);
}

async function post(body) {
  const response = await fetch(WEBHOOK_URL, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({service: 'iSaveCloud MDM', timestamp: new Date().toISOString(), ...body}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Alert webhook returned HTTP ${response.status}`);
}

/** Sends once per distinct message: a repeating failure does not page every five minutes, a changed message does. */
async function raise(key, message, state, raised) {
  raised.push(key);
  if (state[key] === message) return;
  if (WEBHOOK_URL) await post({severity: 'critical', alert: key, message});
  else console.error(`[ALERT] ${message}`);
  state[key] = message;
}

async function resolve(key, state) {
  if (!state[key]) return;
  if (WEBHOOK_URL) await post({severity: 'resolved', alert: key, message: `${key} has recovered`});
  delete state[key];
}

async function main() {
  if (!HEALTH_URL) throw new Error('MDM_HEALTH_URL is required');
  const state = readState();
  const raised = [];

  let health = null;
  try {
    const headers = AUTHORIZATION ? {authorization: AUTHORIZATION} : {};
    const response = await fetch(HEALTH_URL, {headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    health = await response.json();
  } catch (error) {
    // The service being down is the most important alert, so it must be delivered, not just thrown.
    await raise('mdm-unreachable', `MDM health endpoint could not be reached (${error.message})`, state, raised);
  }

  if (health) {
    await resolve('mdm-unreachable', state);
    if (health.ok !== true) await raise('mdm-health-failure', 'MDM health endpoint reports unhealthy status', state, raised);
    else await resolve('mdm-health-failure', state);

    if (health.credentialsOk === false) await raise('mdm-provider-credentials', 'One or more MDM provider credentials are expired or approaching expiry', state, raised);
    else await resolve('mdm-provider-credentials', state);

    const deadOutbox = Number(health.deadOutbox ?? 0);
    if (deadOutbox > DEAD_OUTBOX_LIMIT) await raise('mdm-dead-outbox', `MDM dead-letter outbox count is ${deadOutbox}`, state, raised);
    else await resolve('mdm-dead-outbox', state);
  }

  writeState(state);
  console.log(JSON.stringify({checkedAt: new Date().toISOString(), reachable: Boolean(health), ok: health?.ok ?? null, credentialsOk: health?.credentialsOk ?? null, deadOutbox: health ? Number(health.deadOutbox ?? 0) : null, alerts: raised}));
  if (raised.length) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error('[MDM HEALTH CHECK FAILED]', error.message);
    process.exitCode = 1;
  });
}

module.exports = {main};
