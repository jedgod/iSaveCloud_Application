'use strict';
/**
 * Receipt scan-and-extract worker (guide: repository section 5 and section 15).
 *
 *   claim     FOR UPDATE SKIP LOCKED + a lease token; a second worker never processes the same job, and a stale lease
 *             (crashed worker) is reclaimed by the reaper after RECEIPT_JOB_LEASE_MS.
 *   scan      ClamAV (lib/malware-scan.js). Fail closed: infected -> REJECTED_MALWARE, file deleted; scanner error -> retry.
 *             With scanning off: outside production the receipt continues as NOT_SCANNED; in production it is held and retried.
 *   extract   PDF text layer, or a registered image OCR provider (ocr.js). Unavailable OCR is a normal outcome, not a failure.
 *   triage    rule-based, schema-validated (analysis.js); identifiers are stored only as keyed hashes plus a masked value.
 *   result    NEEDS_REVIEW: the owner confirms every field. Nothing here links a device or sends a device command.
 *
 * Runs in-process (startReceiptWorker, from index.js) or standalone: `node src/receipts/worker.js`.
 */

const crypto = require('crypto');
const os = require('os');
const storage = require('./storage');
const {appendReceiptAudit} = require('./audit');
const {extractCandidates, findIdentifiers, maskIdentifier} = require('./analysis');
const {extractReceiptText} = require('./ocr');

const MAX_ATTEMPTS = Math.max(1, Number(process.env.RECEIPT_JOB_MAX_ATTEMPTS || 5));
const LEASE_MS = Math.max(30_000, Number(process.env.RECEIPT_JOB_LEASE_MS || 5 * 60_000));
const WORKER_ID = `${os.hostname()}:${process.pid}`;

function backoffMs(attempts) {
  return Math.min(60 * 60_000, 30_000 * 2 ** Math.max(0, attempts - 1));
}

async function inTransaction(db, fn) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Puts RUNNING jobs whose lease expired back in the queue (their attempt still counts). */
async function reapStaleJobs(db, now = new Date()) {
  const result = await db.query(
    `UPDATE receipt_jobs SET status = CASE WHEN attempts >= $2 THEN 'FAILED' ELSE 'RETRY' END,
            locked_at = NULL, locked_by = NULL, lease_token = NULL, last_error = 'LEASE_EXPIRED', available_at = $1, updated_at = now()
      WHERE status = 'RUNNING' AND locked_at < $1::timestamptz - ($3 || ' milliseconds')::interval
      RETURNING id, receipt_id, status`,
    [now, MAX_ATTEMPTS, String(LEASE_MS)],
  );
  for (const job of result.rows.filter((row) => row.status === 'FAILED')) {
    await db.query(`UPDATE receipts SET status = 'FAILED', updated_at = now() WHERE id = $1 AND status IN ('QUARANTINED','SCANNING','PROCESSING')`, [job.receipt_id]);
  }
  return result.rowCount;
}

async function claimJob(db, now = new Date()) {
  return inTransaction(db, async (client) => {
    const job = (await client.query(
      `SELECT j.id, j.receipt_id, j.attempts FROM receipt_jobs j
        WHERE j.status IN ('PENDING','RETRY') AND j.available_at <= $1
        ORDER BY j.available_at, j.id
        FOR UPDATE SKIP LOCKED LIMIT 1`,
      [now],
    )).rows[0];
    if (!job) return null;
    const leaseToken = crypto.randomUUID();
    await client.query(
      `UPDATE receipt_jobs SET status = 'RUNNING', attempts = attempts + 1, locked_at = now(), locked_by = $2, lease_token = $3, updated_at = now() WHERE id = $1`,
      [job.id, WORKER_ID, leaseToken],
    );
    return {...job, attempts: job.attempts + 1, leaseToken};
  });
}

/** Every write after the claim is fenced by the lease token: a reclaimed job's old worker cannot overwrite the new one's result. */
async function finishJob(client, job, {status, error = null, retryAt = null}) {
  const done = await client.query(
    `UPDATE receipt_jobs SET status = $3, last_error = $4, available_at = COALESCE($5, available_at), locked_at = NULL, locked_by = NULL, lease_token = NULL, updated_at = now()
      WHERE id = $1 AND lease_token = $2`,
    [job.id, job.leaseToken, status, error, retryAt],
  );
  if (!done.rowCount) throw Object.assign(new Error('Receipt job lease lost'), {code: 'LEASE_LOST'});
}

async function retryOrFail(db, job, receipt, errorCode, now = new Date()) {
  await inTransaction(db, async (client) => {
    const final = job.attempts >= MAX_ATTEMPTS;
    await finishJob(client, job, {status: final ? 'FAILED' : 'RETRY', error: errorCode, retryAt: final ? null : new Date(now.getTime() + backoffMs(job.attempts))});
    if (final && receipt) {
      await client.query(`UPDATE receipts SET status = 'FAILED', updated_at = now() WHERE id = $1 AND deleted_at IS NULL`, [receipt.id]);
      await appendReceiptAudit(client, {receiptId: receipt.id, userId: receipt.user_id, actorId: 'system:receipt-worker', action: 'RECEIPT_PROCESSING_FAILED', details: {error: errorCode, attempts: job.attempts}});
    }
  });
}

async function scan(buffer) {
  const scanner = require('../lib/malware-scan');
  if (!scanner.isEnabled()) {
    return process.env.NODE_ENV === 'production' ? {verdict: 'error', reason: 'scanner_disabled_in_production'} : {verdict: 'not_scanned'};
  }
  return scanner.scanBuffer(buffer);
}

async function storeIdentifiers(client, receiptId, text) {
  const {keyedIdentifierHash} = require('../lib/device-identifiers');
  const found = findIdentifiers(text);
  let stored = 0;
  // IMEI hashes use the same (empty) scope as device registration, so they can be matched to the owner's devices. Serial
  // numbers are scoped by manufacturer at registration, which a receipt rarely states reliably, so they are kept for display only.
  for (const [type, values] of [['IMEI', found.imeis], ['SERIAL_NUMBER', found.serials]]) {
    for (const value of values) {
      let hash;
      try { hash = keyedIdentifierHash(type, value); } catch { hash = null; }
      if (!hash) continue;
      const inserted = await client.query(
        `INSERT INTO receipt_identifier_matches (receipt_id, identifier_type, identifier_hash, masked_value) VALUES ($1, $2, $3, $4)
         ON CONFLICT (receipt_id, identifier_type, identifier_hash) DO NOTHING`,
        [receiptId, type, hash, maskIdentifier(value)],
      );
      stored += inserted.rowCount;
    }
  }
  return stored;
}

/** Processes one claimed job. Returns the outcome label (for logs and tests). */
async function processJob(db, job) {
  const receipt = (await db.query('SELECT * FROM receipts WHERE id = $1', [job.receipt_id])).rows[0];
  if (!receipt || receipt.deleted_at) {
    await inTransaction(db, (client) => finishJob(client, job, {status: 'COMPLETED', error: 'RECEIPT_DELETED'}));
    return 'skipped_deleted';
  }

  await db.query(`UPDATE receipts SET status = 'SCANNING', updated_at = now() WHERE id = $1 AND status IN ('QUARANTINED','SCANNING','PROCESSING')`, [receipt.id]);
  let buffer;
  try {
    buffer = await storage.getReceipt(receipt.storage_key);
  } catch {
    await retryOrFail(db, job, receipt, 'STORAGE_READ_FAILED');
    return 'retry_storage';
  }
  if (crypto.createHash('sha256').update(buffer).digest('hex') !== receipt.sha256) {
    await retryOrFail(db, job, {...receipt}, 'INTEGRITY_MISMATCH', new Date());
    return 'retry_integrity';
  }

  const verdict = await scan(buffer).catch(() => ({verdict: 'error', reason: 'scanner_threw'}));
  if (verdict.verdict === 'error') {
    await db.query(`UPDATE receipts SET status = 'QUARANTINED', updated_at = now() WHERE id = $1 AND status = 'SCANNING'`, [receipt.id]);
    await retryOrFail(db, job, receipt, `SCAN_${String(verdict.reason || 'error').toUpperCase()}`.slice(0, 60));
    return 'retry_scan';
  }
  if (verdict.verdict === 'infected') {
    await inTransaction(db, async (client) => {
      await finishJob(client, job, {status: 'COMPLETED'});
      await client.query(`UPDATE receipts SET status = 'REJECTED_MALWARE', scan_status = 'INFECTED', updated_at = now() WHERE id = $1`, [receipt.id]);
      await appendReceiptAudit(client, {receiptId: receipt.id, userId: receipt.user_id, actorId: 'system:malware-scan', action: 'RECEIPT_REJECTED_MALWARE', details: {signature: verdict.signature || null}});
    });
    await storage.deleteReceipt(receipt.storage_key).catch(() => {});
    return 'rejected_malware';
  }

  const scanStatus = verdict.verdict === 'clean' ? 'CLEAN' : 'NOT_SCANNED';
  await inTransaction(db, async (client) => {
    await client.query(`UPDATE receipts SET scan_status = $2, status = 'PROCESSING', updated_at = now() WHERE id = $1`, [receipt.id, scanStatus]);
    await appendReceiptAudit(client, {receiptId: receipt.id, userId: receipt.user_id, actorId: 'system:malware-scan', action: 'RECEIPT_SCANNED', details: {scanStatus}});
  });

  let extraction;
  try {
    extraction = await extractReceiptText(buffer, receipt.mime_type);
  } catch {
    extraction = {extractionStatus: 'FAILED', text: '', confidence: null, provider: 'error'};
  }
  const candidates = extraction.text ? extractCandidates(extraction.text) : {};

  await inTransaction(db, async (client) => {
    await finishJob(client, job, {status: 'COMPLETED'});
    const identifierCount = extraction.text ? await storeIdentifiers(client, receipt.id, extraction.text) : 0;
    await client.query(
      `UPDATE receipts SET extraction_status = $2, extracted_metadata = $3::jsonb, extraction_confidence = $4, status = 'NEEDS_REVIEW', updated_at = now()
        WHERE id = $1 AND deleted_at IS NULL`,
      [receipt.id, extraction.extractionStatus, JSON.stringify(candidates), extraction.confidence],
    );
    await appendReceiptAudit(client, {
      receiptId: receipt.id, userId: receipt.user_id, actorId: 'system:receipt-extraction', action: 'RECEIPT_EXTRACTED',
      details: {extractionStatus: extraction.extractionStatus, provider: extraction.provider, fields: Object.keys(candidates).filter((k) => candidates[k] != null).sort(), identifierCount},
    });
    const {recordAnalysis} = require('./service');
    await recordAnalysis(client, {
      receiptId: receipt.id, userId: receipt.user_id,
      input: {fields: candidates, text: extraction.text, extractionStatus: extraction.extractionStatus},
    });
  });
  return 'needs_review';
}

/** Reaps, then processes up to `limit` ready jobs. */
async function runOnce(db, {limit = 10} = {}) {
  await reapStaleJobs(db);
  const outcomes = [];
  for (let i = 0; i < limit; i += 1) {
    const job = await claimJob(db);
    if (!job) break;
    try {
      outcomes.push(await processJob(db, job));
    } catch (error) {
      if (error?.code === 'LEASE_LOST') { outcomes.push('lease_lost'); continue; }
      const receipt = (await db.query('SELECT id, user_id FROM receipts WHERE id = $1', [job.receipt_id]).catch(() => ({rows: []}))).rows[0];
      await retryOrFail(db, job, receipt, 'PROCESSING_ERROR').catch(() => {});
      outcomes.push('retry_error');
    }
  }
  return outcomes;
}

function startReceiptWorker(db, {intervalMs = Number(process.env.RECEIPT_WORKER_INTERVAL_MS || 5000)} = {}) {
  let running = null;
  const timer = setInterval(() => {
    if (running) return;
    running = runOnce(db)
      .catch((error) => { if (error?.code !== '42P01') console.error('Receipt worker pass failed; check the receipt tables and storage configuration.'); })
      .finally(() => { running = null; });
  }, intervalMs);
  timer.unref();
  // stop(): no new passes; resolves when the current one finishes. A job cut off anyway is reclaimed by the stale-lease reaper.
  return {stop: async () => { clearInterval(timer); await running; }};
}

module.exports = {MAX_ATTEMPTS, backoffMs, claimJob, processJob, reapStaleJobs, runOnce, startReceiptWorker};

if (require.main === module) {
  const {pool} = require('../db');
  const handle = startReceiptWorker(pool);
  const keepAlive = setInterval(() => {}, 1 << 30);
  console.log('Receipt worker running.');
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, async () => {
      clearInterval(keepAlive);
      await handle.stop();
      await pool.end().catch(() => {});
    });
  }
}
