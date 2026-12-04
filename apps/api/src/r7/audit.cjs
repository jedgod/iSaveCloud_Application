'use strict';
const { newId, sha256, stable } = require('./util.cjs');

const GENESIS = '0'.repeat(64);
const entryHash = (prev, event) => sha256(`${prev}\n${stable(event)}`);

// Caller supplies an open transaction client. The head row lock serialises every chain writer.
async function appendAudit(client, { ownerId = null, type, objectId = null, details = {} }) {
  const head = await client.query('SELECT last_hash FROM r7.audit_head WHERE singleton=true FOR UPDATE');
  const prev = head.rows[0].last_hash;
  const eventId = newId();
  const event = { eventId, ownerId, type, objectId, details };
  const hash = entryHash(prev, event);
  await client.query('INSERT INTO r7.audit_chain(event_id,owner_id,event_type,object_id,details,prev_hash,entry_hash) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)', [eventId, ownerId, type, objectId, JSON.stringify(details), prev, hash]);
  await client.query('UPDATE r7.audit_head SET last_hash=$1 WHERE singleton=true', [hash]);
  return { eventId, hash };
}

// Recomputes the whole chain. Returns {ok, count, brokenAt?, reason?}. The head must equal the last entry.
async function verifyChain(pool) {
  const rows = (await pool.query('SELECT id,event_id,owner_id,event_type,object_id,details,prev_hash,entry_hash FROM r7.audit_chain ORDER BY id ASC')).rows;
  let prev = GENESIS;
  for (const row of rows) {
    if (row.prev_hash !== prev) return { ok: false, count: rows.length, brokenAt: row.id, reason: 'prev_hash does not link to the previous entry' };
    const expected = entryHash(prev, { eventId: row.event_id, ownerId: row.owner_id, type: row.event_type, objectId: row.object_id, details: row.details });
    if (expected !== row.entry_hash) return { ok: false, count: rows.length, brokenAt: row.id, reason: 'entry content does not match its hash' };
    prev = row.entry_hash;
  }
  const head = (await pool.query('SELECT last_hash FROM r7.audit_head WHERE singleton=true')).rows[0];
  if (!head || head.last_hash !== prev) return { ok: false, count: rows.length, reason: 'head does not match the last entry (entries removed or head altered)' };
  return { ok: true, count: rows.length, head: prev };
}

module.exports = { appendAudit, verifyChain, GENESIS };
