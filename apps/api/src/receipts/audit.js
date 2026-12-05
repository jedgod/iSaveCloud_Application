'use strict';
/**
 * Receipt evidence audit trail: append-only (database trigger) and hash-chained per account, so a removed or altered event
 * breaks the chain. Must run inside the caller's transaction: the per-user advisory lock serialises the chain.
 */

const crypto = require('crypto');

const GENESIS = '0'.repeat(64);

// jsonb does not keep key order, so details are hashed in a canonical (recursively key-sorted) form.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

function eventHash({previousHash, receiptId, userId, actorId, action, details, createdAt}) {
  return crypto.createHash('sha256')
    .update(JSON.stringify([previousHash, receiptId, userId, actorId, action, canonical(details), createdAt]))
    .digest('hex');
}

async function appendReceiptAudit(client, {receiptId, userId, actorId = userId, action, details = {}}) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`receipt-audit:${userId}`]);
  const last = await client.query('SELECT event_hash FROM receipt_audit_events WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [String(userId)]);
  const previousHash = last.rows[0]?.event_hash || GENESIS;
  const createdAt = new Date().toISOString();
  const hash = eventHash({previousHash, receiptId, userId: String(userId), actorId: String(actorId), action, details, createdAt});
  await client.query(
    `INSERT INTO receipt_audit_events (receipt_id, user_id, actor_id, action, details, previous_hash, event_hash, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
    [receiptId, String(userId), String(actorId), action, JSON.stringify(details), previousHash, hash, createdAt],
  );
  return hash;
}

/** Recomputes one account's chain. @returns {{valid:boolean, events:number, brokenAt:number|null}} */
async function verifyReceiptAuditChain(db, userId) {
  const rows = (await db.query(
    `SELECT id, receipt_id, user_id, actor_id, action, details, previous_hash, event_hash, created_at
       FROM receipt_audit_events WHERE user_id = $1 ORDER BY id`,
    [String(userId)],
  )).rows;
  let previous = GENESIS;
  for (const row of rows) {
    const expected = eventHash({
      previousHash: previous, receiptId: row.receipt_id, userId: row.user_id, actorId: row.actor_id, action: row.action,
      details: row.details, createdAt: new Date(row.created_at).toISOString(),
    });
    if (row.previous_hash !== previous || row.event_hash !== expected) return {valid: false, events: rows.length, brokenAt: Number(row.id)};
    previous = row.event_hash;
  }
  return {valid: true, events: rows.length, brokenAt: null};
}

module.exports = {GENESIS, appendReceiptAudit, verifyReceiptAuditChain};
