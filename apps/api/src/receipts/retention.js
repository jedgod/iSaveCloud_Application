'use strict';
/**
 * Receipt retention (guide section 16 and repository section 8).
 *
 *  - A receipt whose retention_until has passed is soft-deleted and its stored file removed, unless it is under a legal hold.
 *    retention_until is unset by default: receipts are kept until the owner deletes them. Set it per receipt (for example from
 *    an account-closure or data-retention policy) once the retention periods are approved.
 *  - Files of receipts deleted earlier (by the owner, or REJECTED_MALWARE) whose removal failed are removed again.
 *  - Rows and the audit trail are kept; only file bytes are removed.
 *
 * Run: `node src/receipts/retention.js` (daily, from the scheduler), or runRetention(pool) in a test.
 */

const storage = require('./storage');
const {appendReceiptAudit} = require('./audit');

async function runRetention(db, {now = new Date(), batch = 200} = {}) {
  const expired = (await db.query(
    `SELECT id, user_id, storage_key FROM receipts
      WHERE retention_until IS NOT NULL AND retention_until <= $1 AND deleted_at IS NULL AND legal_hold = false
      ORDER BY retention_until LIMIT $2`,
    [now, batch],
  )).rows;
  let expiredCount = 0;
  for (const row of expired) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE receipts SET status = 'DELETED', deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL AND legal_hold = false`,
        [row.id],
      );
      if (updated.rowCount) await appendReceiptAudit(client, {receiptId: row.id, userId: row.user_id, actorId: 'system:retention', action: 'RECEIPT_RETENTION_EXPIRED', details: {}});
      await client.query('COMMIT');
      if (updated.rowCount) expiredCount += 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    await storage.deleteReceipt(row.storage_key).catch(() => {});
  }

  // Idempotent sweep: deleting an object that is already gone succeeds.
  const removed = (await db.query(
    `SELECT storage_key FROM receipts WHERE (deleted_at IS NOT NULL OR status = 'REJECTED_MALWARE') AND legal_hold = false
      ORDER BY updated_at DESC LIMIT $1`,
    [batch],
  )).rows;
  let purged = 0;
  for (const row of removed) {
    try { await storage.deleteReceipt(row.storage_key); purged += 1; } catch { /* retried on the next run */ }
  }
  return {expired: expiredCount, filesPurged: purged};
}

module.exports = {runRetention};

if (require.main === module) {
  const {pool} = require('../db');
  runRetention(pool)
    .then((result) => { console.log(`Receipt retention: ${result.expired} expired, ${result.filesPurged} files checked.`); return pool.end(); })
    .catch(() => { console.error('Receipt retention failed.'); process.exitCode = 1; return pool.end(); });
}
