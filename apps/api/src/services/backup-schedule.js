const crypto = require('crypto');
const {pool} = require('../db');
const quota = require('./backup-quota');

/**
 * Scheduled backups. A per-device policy (backup_policies) holds a small cron subset, the owner's time zone and the phone-side conditions. Once a minute the scheduler claims every
 * policy that is due, advances its next run FIRST (so a slow or crashed tick never queues the same run twice, and several API instances never double-queue), then queues the same
 * signed BACKUP_NOW command the desktop's Create Backup button queues. The phone runs it when iSaveCloud is open and its conditions (Wi-Fi, charging, battery) are met; a scheduled
 * command stays claimable for CATCH_UP_HOURS so a phone that was off or closed at the scheduled time catches up when it next opens, instead of the run being lost.
 *
 * Supported schedules (anything else is rejected, never guessed):
 *   "M H * * *"      daily at H:M
 *   "M H * * D[,D]"  on weekdays D (0 = Sunday .. 6 = Saturday) at H:M
 *   "0 *\/N * * *"    every N hours (1, 2, 3, 4, 6, 8 or 12), on the hour
 */
const CATCH_UP_HOURS = 12;
const TICK_MS = 60 * 1000;
const EVERY_HOURS = [1, 2, 3, 4, 6, 8, 12];
const LOST_STATES = ['MISSING', 'STOLEN', 'WIPED', 'PENDING_WIPE', 'REMOVED', 'SUSPENDED'];

function parseSchedule(schedule) {
  const parts = String(schedule || '').trim().split(/\s+/);
  if (parts.length !== 5 || parts[2] !== '*' || parts[3] !== '*') return null;
  const [minute, hour, , , days] = parts;
  const interval = /^\*\/(\d{1,2})$/.exec(hour);
  if (interval) {
    const every = Number(interval[1]);
    if (minute !== '0' || days !== '*' || !EVERY_HOURS.includes(every)) return null;
    return {kind: 'every', every};
  }
  if (!/^\d{1,2}$/.test(minute) || !/^\d{1,2}$/.test(hour)) return null;
  const m = Number(minute);
  const h = Number(hour);
  if (m > 59 || h > 23) return null;
  if (days === '*') return {kind: 'daily', hour: h, minute: m};
  if (!/^[0-6](,[0-6])*$/.test(days)) return null;
  return {kind: 'weekly', hour: h, minute: m, days: [...new Set(days.split(',').map(Number))].sort()};
}

function validTimezone(timezone) {
  try { new Intl.DateTimeFormat('en-US', {timeZone: timezone}); return true; } catch { return false; }
}

/** The wall-clock parts of an instant in a time zone. */
function zoned(formatter, date) {
  const parts = {};
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
  const weekdays = {Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6};
  return {hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: weekdays[parts.weekday]};
}

/** The first run strictly after `from`, in the given time zone; null if the schedule is invalid. Searches minute by minute (at most 8 days), which also handles DST gaps correctly. */
function nextRun(schedule, from = new Date(), timezone = 'UTC') {
  const spec = parseSchedule(schedule);
  if (!spec) return null;
  const zone = validTimezone(timezone) ? timezone : 'UTC';
  const formatter = new Intl.DateTimeFormat('en-US', {timeZone: zone, hour12: false, hour: '2-digit', minute: '2-digit', weekday: 'short'});
  const start = new Date(Math.floor(from.getTime() / 60000) * 60000 + 60000);
  for (let i = 0; i < 8 * 24 * 60; i += 1) {
    const at = new Date(start.getTime() + i * 60000);
    const local = zoned(formatter, at);
    if (spec.kind === 'every') {
      if (local.minute === 0 && local.hour % spec.every === 0) return at;
    } else if (local.hour === spec.hour && local.minute === spec.minute && (spec.kind === 'daily' || spec.days.includes(local.weekday))) {
      return at;
    }
  }
  return null;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function describeSchedule(schedule) {
  const spec = parseSchedule(schedule);
  if (!spec) return 'Custom schedule';
  if (spec.kind === 'every') return spec.every === 1 ? 'Every hour' : `Every ${spec.every} hours`;
  const time = `${String(spec.hour).padStart(2, '0')}:${String(spec.minute).padStart(2, '0')}`;
  return spec.kind === 'daily' ? `Daily at ${time}` : `${spec.days.map(day => DAY_NAMES[day]).join(', ')} at ${time}`;
}

/** Queues a signed BACKUP_NOW for a due policy. Returns {result, backupId?} where result says what happened; it never throws for an expected skip. */
async function queueScheduledBackup(policy, runAt, {signedCommand, ensureCommandSchema}) {
  const user = (await pool.query('SELECT * FROM users WHERE id::text=$1', [policy.user_id])).rows[0];
  if (!user) return {result: 'SKIPPED_NO_ACCOUNT'};
  const device = (await pool.query(`SELECT * FROM devices WHERE id=$1 AND "userId"=$2`, [policy.device_id, policy.user_id])).rows[0];
  if (!device) return {result: 'SKIPPED_DEVICE_MISSING'};
  if (String(device.trust_status || '').toLowerCase() !== 'verified') return {result: 'SKIPPED_DEVICE_NOT_VERIFIED'};
  if (LOST_STATES.includes(String(device.status || '').toUpperCase())) return {result: 'SKIPPED_DEVICE_STATE'};
  const usage = await quota.getUsage(policy.user_id, user);
  if (usage.entitlementStatus !== 'ACTIVE') return {result: 'SKIPPED_NO_SUBSCRIPTION'};
  if (usage.overQuota || usage.availableBytes <= 0n) return {result: 'SKIPPED_NO_STORAGE'};
  const open = await pool.query(`SELECT 1 FROM device_backups WHERE "deviceId"=$1 AND "userId"=$2 AND status IN ('QUEUED'::"BackupStatus",'RUNNING'::"BackupStatus") AND "createdAt" > NOW() - INTERVAL '${CATCH_UP_HOURS} hours' LIMIT 1`, [device.id, policy.user_id]);
  if (open.rows[0]) return {result: 'SKIPPED_ALREADY_PENDING'};

  await ensureCommandSchema();
  const backupId = crypto.randomUUID(), jobId = crypto.randomUUID(), commandId = crypto.randomUUID(), nonce = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + CATCH_UP_HOURS * 60 * 60 * 1000);
  const idempotencyKey = `schedule:${policy.device_id}:${runAt.toISOString()}`;
  const conditions = {source: 'SCHEDULE', wifiOnly: policy.wifi_only === true, chargingOnly: policy.charging_only === true, minimumBatteryPercent: Number(policy.minimum_battery_percent ?? 20)};
  const reason = `Scheduled backup (${describeSchedule(policy.schedule)})`;
  const signed = signedCommand({commandId, deviceId: device.id, type: 'BACKUP_NOW', nonce, expiresAt, parameters: {backupId, jobId, backupType: 'INCREMENTAL', encrypted: true, categories: [], retentionDays: Number(policy.retention_days || 30), networkPolicy: policy.wifi_only ? 'WIFI_ONLY' : 'ANY', ...conditions}, idempotencyKey});
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO device_backups(id,"userId","deviceId","backupType",status,encrypted,metadata,"sizeBytes","createdAt","updatedAt") VALUES($1,$2,$3,'INCREMENTAL'::"BackupType",'QUEUED'::"BackupStatus",TRUE,$4::jsonb,0,NOW(),NOW())`,
      [backupId, policy.user_id, device.id, JSON.stringify({idempotencyKey, reason, label: 'Scheduled backup', scheduled: true, scheduledFor: runAt.toISOString(), networkPolicy: conditions.wifiOnly ? 'WIFI_ONLY' : 'ANY', retentionDays: Number(policy.retention_days || 30), retentionUntil: new Date(Date.now() + Number(policy.retention_days || 30) * 86400000).toISOString()})]);
    await client.query(`INSERT INTO backup_jobs(id,"userId","deviceId","backupId","backupType",status,progress,"commandId","requestedBy","createdAt") VALUES($1,$2,$3,$4,'INCREMENTAL'::"BackupType",'QUEUED'::"BackupStatus",0,$5,'SCHEDULE',NOW())`, [jobId, policy.user_id, device.id, backupId, commandId]);
    await client.query(`INSERT INTO device_commands(id,"userId","deviceId",command,status,reason,payload,"issuedAt","expiresAt",nonce,server_signature,updated_at) VALUES($1,$2,$3,'BACKUP_NOW','QUEUED',$4,$5::jsonb,NOW(),$6,$7,$8,NOW())`,
      [commandId, policy.user_id, device.id, reason, JSON.stringify(signed.payload), expiresAt, nonce, signed.signature]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { client.release(); }
  void require('./push-fcm').wakeDevice(policy.user_id, device.id, 'SCHEDULE'); // a scheduled run should not wait for the app to be opened
  return {result: 'QUEUED', backupId};
}

/** One scheduler pass: claims every due policy and queues its backup. Exported for tests. */
async function runDuePolicies(helpers, now = new Date()) {
  await quota.ensureBackupStorageSchema();
  // A policy with no next run yet (created before the scheduler, or just enabled) is given one; it does not fire immediately.
  const fresh = await pool.query(`SELECT user_id, device_id, schedule, timezone FROM backup_policies WHERE enabled=TRUE AND next_run_at IS NULL`);
  for (const row of fresh.rows) {
    const next = nextRun(row.schedule, now, row.timezone);
    await pool.query('UPDATE backup_policies SET next_run_at=$3 WHERE user_id=$1 AND device_id=$2 AND next_run_at IS NULL', [row.user_id, row.device_id, next]);
  }
  const due = await pool.query(`SELECT * FROM backup_policies WHERE enabled=TRUE AND next_run_at IS NOT NULL AND next_run_at <= $1`, [now]);
  const outcomes = [];
  for (const policy of due.rows) {
    const scheduledFor = new Date(policy.next_run_at);
    const next = nextRun(policy.schedule, now, policy.timezone);
    // The claim: only the tick that moves next_run_at off the value it read may queue this run.
    const claimed = await pool.query('UPDATE backup_policies SET next_run_at=$3, last_run_at=$4 WHERE user_id=$1 AND device_id=$2 AND date_trunc(\'milliseconds\', next_run_at)=$5 RETURNING 1', [policy.user_id, policy.device_id, next, now, policy.next_run_at]);
    if (!claimed.rowCount) continue;
    let outcome;
    try { outcome = await queueScheduledBackup(policy, scheduledFor, helpers); }
    catch (error) { outcome = {result: 'ERROR', message: error.message}; }
    await pool.query('UPDATE backup_policies SET last_result=$3, last_backup_id=$4 WHERE user_id=$1 AND device_id=$2', [policy.user_id, policy.device_id, outcome.result, outcome.backupId || null]);
    if (outcome.result !== 'QUEUED') {
      await pool.query(`INSERT INTO device_audit_logs(id,"userId","deviceId",action,severity,metadata,"createdAt") VALUES($1,$2,$3,'SCHEDULED_BACKUP_SKIPPED','INFO',$4::jsonb,NOW())`,
        [crypto.randomUUID(), policy.user_id, policy.device_id, JSON.stringify({result: outcome.result, scheduledFor: scheduledFor.toISOString(), message: outcome.message})]).catch(() => undefined);
    }
    outcomes.push({deviceId: policy.device_id, ...outcome});
  }
  return outcomes;
}

let timer;
function startScheduler(helpers) {
  if (timer || process.env.BACKUP_SCHEDULER === 'off') return;
  const tick = () => runDuePolicies(helpers).then(done => { if (done.length) console.log(`[backup-schedule] ${done.map(item => `${item.deviceId}:${item.result}`).join(', ')}`); }).catch(error => console.warn(`[backup-schedule] ${error.message}`));
  timer = setInterval(tick, TICK_MS);
  timer.unref();
  setTimeout(tick, 20_000).unref();
}

module.exports = {parseSchedule, validTimezone, nextRun, describeSchedule, runDuePolicies, startScheduler, CATCH_UP_HOURS};
