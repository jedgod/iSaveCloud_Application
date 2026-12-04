'use strict';
/**
 * ARPE phase 4: durable owner notifications and the backup hold.
 *
 * NOTIFICATIONS. A notice is written as jobs (IN_APP and EMAIL) in the same transaction as the event, so it cannot be lost with the request. A worker delivers them with
 * exponential backoff; after max_attempts a job stays FAILED, visible to the owner and to operators. SENT means the provider accepted the message (e-mail: the provider returned
 * an id). That is not proof the owner read it, and no delivery webhook is wired, so the API never says "delivered to the inbox". With no e-mail provider configured the e-mail job
 * fails honestly with EMAIL_PROVIDER_NOT_CONFIGURED; it is never marked sent.
 *
 * BACKUP HOLD. Setting `metadata.securityHold` on the device's backups makes every delete path (lib/legal-hold.js) refuse them. It is separate from the staff `legalHold`;
 * releasing one never clears the other. The worker verifies a COMPLETED, encrypted backup with a checksum exists (it is the evidence that matters if the device is gone) and
 * records which one. Release is explicit: owner, fresh step-up, recovery finished, a new device key enrolled after the quarantine, and a verified backup on record.
 */
const crypto = require('crypto');
const {fail, inTransaction, appendEngineAudit} = require('./shared');

const BACKOFF_SECONDS = [30, 120, 600, 3600, 21600, 86400];
const HOLD_FLAG = 'securityHold';
const RECOVERED = new Set(['OWNER_VERIFIED', 'REENROLLMENT_PENDING', 'MANAGED_ACTIVE']);

const dedupe = (parts) => crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32);

/** Writes the jobs inside the caller's transaction. Calling it twice for the same event is harmless (unique dedupe key). */
async function enqueueNotice(client, {tenantId, deviceId, kind, subject, body, eventKey}) {
  const key = dedupe([kind, eventKey || new Date().toISOString().slice(0, 13)]);
  for (const channel of ['IN_APP', 'EMAIL']) {
    await client.query(
      'INSERT INTO arpe_notification_jobs (tenant_id, device_id, kind, channel, dedupe_key, subject, body) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
      [String(tenantId), deviceId, kind, channel, key, subject, body]);
  }
}

function emailSettings(env = process.env) {
  if (!env.RESEND_API_KEY || !env.PASSWORD_RESET_FROM) return null;
  return {apiKey: env.RESEND_API_KEY, from: env.PASSWORD_RESET_FROM};
}

async function deliver(client, job, send, settings) {
  if (job.channel === 'IN_APP') {
    // The Activity Log table is created lazily by the mobile module. If it is missing the job FAILS and retries; it is never silently skipped.
    const r = await client.query(
      'INSERT INTO mobile_activity_logs (user_id, type, title, description, severity) VALUES ($1,\'warning\',$2,$3,\'warning\') RETURNING id', [job.tenant_id, job.subject, job.body]);
    return String(r.rows[0].id);
  }
  if (!settings) throw new Error('EMAIL_PROVIDER_NOT_CONFIGURED');
  const owner = (await client.query('SELECT email FROM users WHERE id::text = $1', [job.tenant_id])).rows[0];
  if (!owner?.email) { const e = new Error('OWNER_EMAIL_MISSING'); e.permanent = true; throw e; }
  const response = await send('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey}`, 'Idempotency-Key': `arpe-notice/${job.id}`},
    body: JSON.stringify({from: settings.from, to: [owner.email], subject: job.subject, text: job.body}),
  });
  if (!response.ok) throw new Error(`EMAIL_PROVIDER_REJECTED_${response.status}`);
  let id = null; try { id = (await response.json())?.id || null; } catch { /* no body */ }
  if (!id) throw new Error('EMAIL_PROVIDER_NO_ID'); // acceptance is only proven by an id
  return String(id);
}

/** Delivers due jobs, one transaction each, with row locks. Returns how many were attempted. */
async function processNotificationJobs(pool, {send = fetch, config = emailSettings, limit = 20} = {}) {
  let attempted = 0; const settings = config();
  for (let i = 0; i < limit; i += 1) {
    const did = await inTransaction(pool, async (client) => {
      const job = (await client.query(
        'SELECT * FROM arpe_notification_jobs WHERE status IN (\'PENDING\',\'FAILED\') AND attempts < max_attempts AND next_attempt_at <= now() ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT 1')).rows[0];
      if (!job) return false;
      await client.query('SAVEPOINT attempt');
      try {
        const ref = await deliver(client, job, send, settings);
        await client.query('RELEASE SAVEPOINT attempt');
        await client.query('UPDATE arpe_notification_jobs SET status=\'SENT\', attempts=attempts+1, delivered_at=now(), delivery_ref=$2, last_error=NULL, updated_at=now() WHERE id=$1', [job.id, ref]);
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT attempt');
        const attempts = job.attempts + 1; const code = String(error.message || 'DELIVERY_FAILED').slice(0, 120);
        const exhausted = Boolean(error.permanent) || attempts >= job.max_attempts;
        await client.query(
          'UPDATE arpe_notification_jobs SET status=\'FAILED\', attempts=$2, last_error=$3, next_attempt_at = now() + ($4 || \' seconds\')::interval, max_attempts = CASE WHEN $5::boolean THEN $2 ELSE max_attempts END, updated_at=now() WHERE id=$1',
          [job.id, attempts, code, String(BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)]), exhausted]);
      }
      return true;
    });
    if (!did) break;
    attempted += 1;
  }
  return attempted;
}

/** Sets the security hold on every backup of the device and records it. Idempotent. */
async function applyBackupHold(client, tenantId, deviceId, reason) {
  const flagged = await client.query(
    `UPDATE device_backups SET metadata = COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('${HOLD_FLAG}', true, 'securityHoldAt', to_jsonb(now())) WHERE "userId" = $1 AND "deviceId" = $2`, [String(tenantId), deviceId]);
  await client.query(
    `INSERT INTO arpe_backup_holds (tenant_id, device_id, reason) VALUES ($1,$2,$3)
     ON CONFLICT (tenant_id, device_id) DO UPDATE SET held_at = now(), released_at = NULL, released_by = NULL, release_note = NULL, reason = EXCLUDED.reason`, [String(tenantId), deviceId, reason]);
  return flagged.rowCount;
}

/** Backups created after the quarantine must be held too, and a completed encrypted backup must be proven to exist. Run by the worker. */
async function verifyHolds(pool) {
  return inTransaction(pool, async (client) => {
    const holds = (await client.query('SELECT tenant_id, device_id FROM arpe_backup_holds WHERE released_at IS NULL FOR UPDATE')).rows;
    let verified = 0;
    for (const h of holds) {
      await client.query(`UPDATE device_backups SET metadata = COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('${HOLD_FLAG}', true) WHERE "userId" = $1 AND "deviceId" = $2 AND COALESCE(metadata->>'${HOLD_FLAG}','false') <> 'true'`, [h.tenant_id, h.device_id]);
      const good = (await client.query(
        `SELECT id FROM device_backups WHERE "userId" = $1 AND "deviceId" = $2 AND status = 'COMPLETED'::"BackupStatus" AND encrypted IS TRUE AND checksum IS NOT NULL AND "sizeBytes" > 0 AND COALESCE(metadata->>'${HOLD_FLAG}','false') = 'true' ORDER BY "completedAt" DESC NULLS LAST LIMIT 1`, [h.tenant_id, h.device_id])).rows[0];
      await client.query('UPDATE arpe_backup_holds SET last_checked_at = now(), verified_backup_id = $3::text, verified_at = CASE WHEN $3::text IS NULL THEN NULL ELSE COALESCE(verified_at, now()) END WHERE tenant_id=$1 AND device_id=$2', [h.tenant_id, h.device_id, good?.id || null]);
      if (good) verified += 1;
    }
    return {holds: holds.length, verified};
  });
}

/** Releases the hold only when every condition is true. Staff legal holds are untouched. */
async function releaseBackupHold(client, {tenantId, deviceId, actorId, stepUpFresh, note}) {
  if (!stepUpFresh) throw fail(403, 'FRESH_STEP_UP_REQUIRED', 'Verify using MFA or a registered passkey before releasing the hold.');
  const hold = (await client.query('SELECT * FROM arpe_backup_holds WHERE tenant_id=$1 AND device_id=$2 FOR UPDATE', [String(tenantId), deviceId])).rows[0];
  if (!hold || hold.released_at) throw fail(409, 'NO_ACTIVE_HOLD', 'This device has no active backup hold.');
  const state = (await client.query('SELECT new_state AS state FROM arpe_trust_history WHERE tenant_id=$1 AND device_id=$2 ORDER BY created_at DESC, id DESC LIMIT 1', [String(tenantId), deviceId])).rows[0]?.state;
  if (!RECOVERED.has(state)) throw fail(409, 'RECOVERY_NOT_COMPLETE', 'Finish recovering the device before releasing its backup hold.');
  const quarantinedAt = (await client.query('SELECT created_at FROM arpe_trust_history WHERE tenant_id=$1 AND device_id=$2 AND new_state=\'QUARANTINED\' ORDER BY created_at DESC, id DESC LIMIT 1', [String(tenantId), deviceId])).rows[0]?.created_at;
  const key = (await client.query('SELECT 1 FROM r6_device_keys WHERE device_id=$1 AND user_id=$2 AND status=\'active\' AND created_at > $3', [deviceId, String(tenantId), quarantinedAt || new Date(0)])).rows[0];
  if (!key) throw fail(409, 'NEW_DEVICE_KEY_REQUIRED', 'The recovered device must enroll a new key first.');
  if (!hold.verified_backup_id) throw fail(409, 'BACKUP_NOT_VERIFIED', 'No completed, encrypted backup has been verified for this device yet. The hold stays.');
  const stillGood = (await client.query('SELECT 1 FROM device_backups WHERE id=$1 AND status=\'COMPLETED\'::"BackupStatus" AND encrypted IS TRUE AND checksum IS NOT NULL', [hold.verified_backup_id])).rows[0];
  if (!stillGood) throw fail(409, 'BACKUP_NOT_VERIFIED', 'The verified backup is no longer valid. The hold stays.');
  await client.query(`UPDATE device_backups SET metadata = COALESCE(metadata,'{}'::jsonb) - '${HOLD_FLAG}' - 'securityHoldAt' WHERE "userId"=$1 AND "deviceId"=$2`, [String(tenantId), deviceId]);
  await client.query('UPDATE arpe_backup_holds SET released_at = now(), released_by = $3, release_note = $4 WHERE tenant_id=$1 AND device_id=$2', [String(tenantId), deviceId, String(actorId), String(note || '').slice(0, 300) || null]);
  await appendEngineAudit(client, {tenantId: String(tenantId), actorId: String(actorId), deviceId, action: 'ARPE_BACKUP_HOLD_RELEASED', outcome: 'RELEASED', reason: `verified backup ${hold.verified_backup_id}`, payloadHash: crypto.createHash('sha256').update(`${deviceId}:${hold.verified_backup_id}`).digest('hex')});
  return {released: true, verifiedBackupId: hold.verified_backup_id};
}

function startPhase4Worker(pool, intervalMs = 15000) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return; busy = true;
    try { await verifyHolds(pool); await processNotificationJobs(pool); } catch { console.error('ARPE phase 4 worker failed; check database health.'); } finally { busy = false; }
  }, intervalMs);
  timer.unref();
  return timer;
}

module.exports = {enqueueNotice, processNotificationJobs, applyBackupHold, verifyHolds, releaseBackupHold, startPhase4Worker, emailSettings, BACKOFF_SECONDS};
