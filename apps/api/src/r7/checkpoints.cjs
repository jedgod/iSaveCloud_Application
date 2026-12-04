'use strict';
/**
 * Signed audit checkpoints. The hash chain already detects edits to individual entries; a checkpoint additionally commits to
 * "this many entries, ending in this head" with a signature, so rewriting history (even with a fresh, internally consistent chain)
 * is detected by anyone holding the PUBLIC key and an exported checkpoint.
 *
 * Signing key: a software key (R7_CHECKPOINT_PRIVATE_KEY_PEM / _FILE) or, preferably, an AWS KMS key (kms.cjs, R7_CHECKPOINT_KMS_KEY_ID).
 * Honest limits: a software key is not a KMS/HSM key. Someone with BOTH database write access and that key could forge checkpoints. For the guarantee to mean anything,
 * keep the key outside the database host and export checkpoints (and the public key) to storage the API cannot rewrite.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const { verifyChain } = require('./audit.cjs');
const { transaction, httpError } = require('./util.cjs');

const message = ({ count, head }) => `R7-CHECKPOINT-V1\n${count}\n${head}`;

function loadSigningKey(env = process.env) {
  const pem = env.R7_CHECKPOINT_PRIVATE_KEY_PEM || (env.R7_CHECKPOINT_PRIVATE_KEY_FILE ? fs.readFileSync(env.R7_CHECKPOINT_PRIVATE_KEY_FILE, 'utf8') : '');
  if (!pem) return null;
  const privateKey = crypto.createPrivateKey(pem);
  if (!['ed25519', 'ec'].includes(privateKey.asymmetricKeyType)) throw new Error('R7 checkpoint key must be Ed25519 or ECDSA');
  const publicKey = crypto.createPublicKey(privateKey);
  return { privateKey, publicKey, fingerprint: crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex') };
}

const sign = async (key, text) => (key.signAsync ? key.signAsync(text) : signLocal(key, text));
const signLocal = (key, text) => crypto.sign(key.privateKey.asymmetricKeyType === 'ed25519' ? null : 'sha256', Buffer.from(text), key.privateKey).toString('base64url');
const check = (publicKey, text, signature) => {
  try { return crypto.verify(publicKey.asymmetricKeyType === 'ed25519' ? null : 'sha256', Buffer.from(text), publicKey, Buffer.from(signature, 'base64url')); } catch { return false; }
};

/** Verifies the whole chain first (a broken chain is never signed), then records a signed checkpoint of its current end. */
async function createCheckpoint(pool, key) {
  if (!key) throw httpError(503, 'CHECKPOINT_KEY_UNAVAILABLE', 'No checkpoint signing key is configured');
  return transaction(pool, async (c) => {
    // Hold the chain head so no entry is appended between verification and signing.
    await c.query('SELECT last_hash FROM r7.audit_head WHERE singleton=true FOR UPDATE');
    const chain = await verifyChain(c);
    if (!chain.ok) throw httpError(409, 'AUDIT_CHAIN_BROKEN', 'The audit chain does not verify; no checkpoint was signed');
    const text = message({ count: chain.count, head: chain.head || '0'.repeat(64) });
    const head = chain.head || '0'.repeat(64);
    const r = await c.query(
      'INSERT INTO r7.audit_checkpoints(chain_count, head_hash, key_fingerprint, signature) VALUES($1,$2,$3,$4) ON CONFLICT (chain_count, head_hash) DO NOTHING RETURNING id, taken_at',
      [chain.count, head, key.fingerprint, await sign(key, text)]);
    return { created: r.rowCount === 1, count: chain.count, head, checkpointId: r.rows[0]?.id ?? null };
  });
}

/**
 * Re-verifies every checkpoint: the signature, and that the audit entry at that position still has the signed head hash.
 * Entries are counted in id order, so a checkpoint for N entries must end at the N-th entry's hash.
 */
async function verifyCheckpoints(pool, publicKey) {
  if (!publicKey) throw httpError(503, 'CHECKPOINT_KEY_UNAVAILABLE', 'No checkpoint key is configured');
  const fingerprint = crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  const rows = (await pool.query('SELECT id, chain_count, head_hash, key_fingerprint, signature FROM r7.audit_checkpoints ORDER BY id ASC')).rows;
  const entries = (await pool.query('SELECT entry_hash FROM r7.audit_chain ORDER BY id ASC')).rows;
  const problems = [];
  for (const cp of rows) {
    const count = Number(cp.chain_count);
    if (cp.key_fingerprint !== fingerprint) { problems.push({ id: cp.id, reason: 'signed by a different key' }); continue; }
    if (!check(publicKey, message({ count, head: cp.head_hash }), cp.signature)) { problems.push({ id: cp.id, reason: 'signature does not verify' }); continue; }
    const expected = count === 0 ? '0'.repeat(64) : entries[count - 1]?.entry_hash;
    if (expected !== cp.head_hash) problems.push({ id: cp.id, reason: count > entries.length ? 'entries before this checkpoint were removed' : 'audit history changed after this checkpoint' });
  }
  return { ok: problems.length === 0, checkpoints: rows.length, chainEntries: entries.length, problems };
}

/** Exportable proof set for storage the API cannot rewrite (public key + signed checkpoints). */
async function exportCheckpoints(pool, key) {
  const rows = (await pool.query('SELECT id, taken_at, chain_count, head_hash, key_fingerprint, signature FROM r7.audit_checkpoints ORDER BY id ASC')).rows;
  return { publicKeyPem: key.publicKey.export({ type: 'spki', format: 'pem' }), keyFingerprint: key.fingerprint, checkpoints: rows };
}

/**
 * Verifies an exported proof set WITHOUT database access (for an auditor holding only the export): the public key matches its
 * fingerprint, every signature verifies, and counts never decrease. It cannot see whether the live chain still matches; use
 * verifyCheckpoints for that.
 */
function verifyExport(exported) {
  const problems = [];
  let publicKey;
  try { publicKey = crypto.createPublicKey(exported.publicKeyPem); } catch { return { ok: false, checkpoints: 0, problems: [{ reason: 'public key is not readable' }] }; }
  const fingerprint = crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  if (exported.keyFingerprint !== fingerprint) problems.push({ reason: 'key fingerprint does not match the public key' });
  let last = -1;
  for (const cp of exported.checkpoints || []) {
    const count = Number(cp.chain_count);
    if (cp.key_fingerprint !== fingerprint) problems.push({ id: cp.id, reason: 'signed by a different key' });
    else if (!check(publicKey, message({ count, head: cp.head_hash }), cp.signature)) problems.push({ id: cp.id, reason: 'signature does not verify' });
    if (count < last) problems.push({ id: cp.id, reason: 'checkpoint counts go backwards' });
    last = Math.max(last, count);
  }
  return { ok: problems.length === 0, checkpoints: (exported.checkpoints || []).length, problems };
}

/**
 * Compares an exported proof set with the AUTHORITATIVE live audit chain (read-only queries). Checks, beyond the offline signatures:
 * the live chain verifies end to end; it is at least as long as the newest checkpoint; each checkpoint's head equals the live entry
 * at that position (so nothing before it was removed or rewritten); every exported checkpoint still exists in the database table
 * (a deleted checkpoint row is caught); and reports how many entries lie after the newest checkpoint (not yet covered).
 */
async function compareExportToLive(pool, exported) {
  const offline = verifyExport(exported);
  const problems = [...offline.problems];
  const chain = await verifyChain(pool);
  if (!chain.ok) problems.push({ reason: `live chain does not verify: ${chain.reason}` });
  const entries = (await pool.query('SELECT entry_hash FROM r7.audit_chain ORDER BY id ASC')).rows;
  const stored = new Map((await pool.query('SELECT id, chain_count, head_hash FROM r7.audit_checkpoints')).rows.map((r) => [String(r.id), r]));
  let newest = 0;
  for (const cp of exported.checkpoints || []) {
    const count = Number(cp.chain_count);
    newest = Math.max(newest, count);
    const expected = count === 0 ? '0'.repeat(64) : entries[count - 1]?.entry_hash;
    if (count > entries.length) problems.push({ id: cp.id, reason: 'live chain is shorter than this checkpoint (entries removed)' });
    else if (expected !== cp.head_hash) problems.push({ id: cp.id, reason: 'live entry at this position differs from the signed head (history changed)' });
    const row = stored.get(String(cp.id));
    if (!row) problems.push({ id: cp.id, reason: 'checkpoint is missing from the database table' });
    else if (row.head_hash !== cp.head_hash || Number(row.chain_count) !== count) problems.push({ id: cp.id, reason: 'database checkpoint row differs from the export' });
  }
  return { ok: problems.length === 0, checkpoints: offline.checkpoints, liveEntries: entries.length, uncoveredEntries: Math.max(0, entries.length - newest), problems };
}

/** Creates a checkpoint on a timer; failures are logged, never thrown, and a missing key means no timer. Returns a stop function. */
function startCheckpointSchedule(pool, key, { intervalMinutes = 15, log = console } = {}) {
  if (!key || !(intervalMinutes > 0)) return () => {};
  const run = () => createCheckpoint(pool, key).catch((e) => log.warn(`[r7] scheduled checkpoint failed: ${e.code || e.message}`));
  const timer = setInterval(run, intervalMinutes * 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}

module.exports = { compareExportToLive, verifyExport, startCheckpointSchedule, loadSigningKey, createCheckpoint, verifyCheckpoints, exportCheckpoints, message };
