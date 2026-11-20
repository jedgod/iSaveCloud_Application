'use strict';
/**
 * Cryptographic device proof-of-possession.
 *
 *  - Algorithm: ES256 (ECDSA, NIST P-256, SHA-256): supported by Android Keystore / StrongBox and the iOS Secure Enclave.
 *    Public key = base64 SPKI DER. Signatures: DER (default on Android/iOS) or raw r||s (64 bytes, WebCrypto).
 *  - The server issues a short-lived (60 s), single-use challenge bound to user + session + device + action.
 *  - The device signs a message that binds the challenge to the EXACT request being authorised:
 *
 *      isavecloud-pop-v1\n<challengeId>\n<nonce>\n<action>\n<METHOD>\n<canonical path>\n<sha256 hex of canonical JSON body>
 *
 *    canonical path = request path without query string and without the /api or /api/v1 prefix;
 *    canonical JSON = keys sorted recursively, no whitespace (the body is `{}` when there is none).
 *  - Verification never consumes a challenge on a bad signature (so a stolen session cannot burn the owner's challenges);
 *    repeated bad signatures invalidate the challenge; a valid signature consumes it atomically, so a replay or a race
 *    between two identical requests lets exactly one through.
 *
 * Limits: a valid signature proves possession of the enrolled key, not the integrity of the physical device
 * (hardware attestation is evaluated separately). The private key is never uploaded.
 */
const crypto = require('crypto');

const CHALLENGE_TTL_SECONDS = 60;
const MAX_FAILED_ATTEMPTS = 5;
const MAX_OPEN_CHALLENGES_PER_SESSION = 10;
const MESSAGE_PREFIX = 'isavecloud-pop-v1';

// Actions a challenge may be issued for. Anything else is rejected, so a challenge for a low-risk action can never be
// replayed against a sensitive one (the action is part of the signed message AND checked on the stored row).
const ACTIONS = new Set([
  'enroll_key', 'rotate_key', 'bind_session',
  'lost_mode_start', 'lost_mode_stop', 'recovery_report', 'backup_transfer', 'restore_start', 'backup_download', 'remote_command',
]);

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

const sha256Hex = text => crypto.createHash('sha256').update(text).digest('hex');
const bodyHash = body => sha256Hex(canonicalJson(body && typeof body === 'object' ? body : {}));

function canonicalPath(urlOrPath) {
  const path = String(urlOrPath || '').split('?')[0].replace(/\/+$/, '') || '/';
  return path.replace(/^\/api\/v1(?=\/|$)/, '').replace(/^\/api(?=\/|$)/, '') || '/';
}

function proofMessage({challengeId, nonce, action, method, path, bodyHash: hash}) {
  return [MESSAGE_PREFIX, challengeId, nonce, action, String(method).toUpperCase(), canonicalPath(path), hash].join('\n');
}

/** Parse and validate an enrolled public key. Throws on anything that is not an EC P-256 SPKI public key. */
function parsePublicKey(spkiBase64) {
  const text = String(spkiBase64 || '');
  if (!text || text.length > 400 || !/^[A-Za-z0-9+/_=-]+$/.test(text)) throw new Error('Invalid public key encoding');
  let key;
  try {
    key = crypto.createPublicKey({key: Buffer.from(text, 'base64'), format: 'der', type: 'spki'});
  } catch {
    throw new Error('Invalid public key');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('Only ES256 (EC P-256) keys are supported');
  }
  return key;
}

function verifySignature(spkiBase64, message, signatureBase64) {
  let key;
  try {
    key = parsePublicKey(spkiBase64);
  } catch {
    return false;
  }
  const signature = Buffer.from(String(signatureBase64 || ''), 'base64');
  if (!signature.length || signature.length > 160) return false;
  try {
    return crypto.verify('sha256', Buffer.from(message), {key, dsaEncoding: signature.length === 64 ? 'ieee-p1363' : 'der'}, signature);
  } catch {
    return false;
  }
}

class ProofError extends Error {
  constructor(code, status = 403, message) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

async function activeKey(db, deviceId, userId) {
  const result = await db.query(
    `SELECT id, public_key FROM device_keys WHERE device_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
    [String(deviceId), String(userId)],
  );
  return result.rows[0] || null;
}

async function issueChallenge(db, {userId, sessionId, deviceId, action}) {
  if (!ACTIONS.has(action)) throw new ProofError('UNSUPPORTED_ACTION', 400, 'Unsupported challenge action');
  // The open-challenge cap is check-then-insert, so it must be serialized per session: without the lock, parallel requests
  // all see "9 open" and all insert (the load test saw 13 against a cap of 10). A pool gets its own short transaction;
  // a client passed in is assumed to be inside the caller's transaction.
  const own = typeof db.connect === 'function' ? await db.connect() : null;
  const q = own || db;
  try {
    if (own) await own.query('BEGIN');
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`device_challenge:${String(sessionId)}`]);
    const open = await q.query(
      `SELECT COUNT(*)::int AS n FROM device_challenges WHERE session_id = $1 AND consumed_at IS NULL AND expires_at > NOW()`,
      [String(sessionId)],
    );
    if (open.rows[0].n >= MAX_OPEN_CHALLENGES_PER_SESSION) throw new ProofError('TOO_MANY_CHALLENGES', 429, 'Too many open challenges');
    const id = crypto.randomUUID();
    const nonce = crypto.randomBytes(32).toString('base64url');
    const row = await q.query(
      `INSERT INTO device_challenges (id, user_id, session_id, device_id, action, nonce, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6, NOW() + make_interval(secs => $7::int)) RETURNING expires_at`,
      [id, String(userId), String(sessionId), String(deviceId), action, nonce, CHALLENGE_TTL_SECONDS],
    );
    if (own) await own.query('COMMIT');
    return {challengeId: id, nonce, action, expiresAt: row.rows[0].expires_at, algorithm: 'ES256', messagePrefix: MESSAGE_PREFIX};
  } catch (error) {
    if (own) await own.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    if (own) own.release();
  }
}

/**
 * Verify a signature over a challenge and consume it atomically.
 * `publicKey` is the key to verify against (the enrolled key, or the NEW key during enrollment).
 * Throws ProofError (never consumes the challenge on a bad signature).
 */
async function verifyAndConsume(db, {challengeId, userId, sessionId, deviceId, action, method, path, body, signature, publicKey}) {
  const found = await db.query(
    `SELECT id, nonce, attempts, expires_at, consumed_at FROM device_challenges
      WHERE id = $1 AND user_id = $2 AND session_id = $3 AND device_id = $4 AND action = $5`,
    [String(challengeId), String(userId), String(sessionId), String(deviceId), action],
  );
  const challenge = found.rows[0];
  if (!challenge) throw new ProofError('CHALLENGE_INVALID', 403);
  if (challenge.consumed_at) throw new ProofError('CHALLENGE_REPLAYED', 403);
  if (new Date(challenge.expires_at).getTime() <= Date.now()) throw new ProofError('CHALLENGE_EXPIRED', 403);
  if (challenge.attempts >= MAX_FAILED_ATTEMPTS) throw new ProofError('CHALLENGE_LOCKED', 403);

  const message = proofMessage({challengeId: challenge.id, nonce: challenge.nonce, action, method, path, bodyHash: bodyHash(body)});
  if (!verifySignature(publicKey, message, signature)) {
    await db.query(`UPDATE device_challenges SET attempts = attempts + 1 WHERE id = $1`, [challenge.id]);
    throw new ProofError('PROOF_INVALID', 403);
  }
  const consumed = await db.query(
    `UPDATE device_challenges SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL AND expires_at > NOW() RETURNING id`,
    [challenge.id],
  );
  if (!consumed.rowCount) throw new ProofError('CHALLENGE_REPLAYED', 403); // lost the race to an identical request
  return {challengeId: challenge.id};
}

module.exports = {
  ACTIONS, CHALLENGE_TTL_SECONDS, MAX_FAILED_ATTEMPTS, MAX_OPEN_CHALLENGES_PER_SESSION, MESSAGE_PREFIX, ProofError,
  activeKey, bodyHash, canonicalJson, canonicalPath, issueChallenge, parsePublicKey, proofMessage, verifyAndConsume, verifySignature,
};
