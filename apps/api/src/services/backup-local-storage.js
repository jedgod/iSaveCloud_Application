'use strict';
/**
 * Local-disk object storage for encrypted backups: the same four operations as the S3 module (createUploadUrl, createDownloadUrl, verifyObject, deleteObject), for development and
 * small self-hosted setups where no S3 bucket exists. It is OFF unless OBJECT_STORAGE_DRIVER=local, and it refuses to start in production unless OBJECT_STORAGE_ALLOW_LOCAL=true.
 *
 *   - Upload and download links are short-lived and signed with HMAC-SHA256 (key: BACKUP_LOCAL_SIGNING_KEY, or derived from JWT_SECRET). The link IS the credential, so it names the one
 *     object key, the operation, the exact size and the expected ciphertext hash, and expires (default 15 minutes).
 *   - What is stored is ciphertext only (the phone encrypts before upload). The server measures the size and SHA-256 itself while streaming; a mismatch with what the manifest declared
 *     is refused and nothing is kept. verifyObject re-checks size and hash from what is on disk, not from anything the client sent.
 *   - Keys are confined to the storage root (no path traversal) and written atomically (temp file then rename).
 * Env: BACKUP_LOCAL_ROOT (default <cwd>/storage/backup-objects), BACKUP_LOCAL_PUBLIC_URL (the API base the DEVICE can reach, e.g. http://127.0.0.1:4111/api/v1 over adb reverse;
 * default PUBLIC_API_URL with /v1), BACKUP_UPLOAD_URL_TTL_SECONDS, RESTORE_DOWNLOAD_URL_TTL_SECONDS.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const enabled = () => String(process.env.OBJECT_STORAGE_DRIVER || '').toLowerCase() === 'local';

function root() {
  if (process.env.NODE_ENV === 'production' && process.env.OBJECT_STORAGE_ALLOW_LOCAL !== 'true') {
    throw Object.assign(new Error('Local backup storage is disabled in production.'), { code: 'BACKUP_STORAGE_NOT_CONFIGURED' });
  }
  return path.resolve(process.env.BACKUP_LOCAL_ROOT || path.join(process.cwd(), 'storage', 'backup-objects'));
}

function signingKey() {
  const key = process.env.BACKUP_LOCAL_SIGNING_KEY || (process.env.JWT_SECRET ? `backup-local|${process.env.JWT_SECRET}` : '');
  if (!key) throw Object.assign(new Error('Backup link signing key is not configured.'), { code: 'BACKUP_STORAGE_NOT_CONFIGURED' });
  return key;
}

function publicBase() {
  const explicit = process.env.BACKUP_LOCAL_PUBLIC_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  const api = String(process.env.PUBLIC_API_URL || 'http://localhost:4111/api').replace(/\/$/, '');
  return /\/v1$/.test(api) ? api : `${api}/v1`;
}

/** Resolves an object key to a path inside the storage root, or throws. */
function pathFor(objectKey) {
  const key = String(objectKey || '');
  if (!/^[A-Za-z0-9_\-./]{1,512}$/.test(key) || key.includes('..') || key.startsWith('/')) throw Object.assign(new Error('Invalid object key.'), { status: 400, code: 'INVALID_OBJECT_KEY' });
  const base = root();
  const resolved = path.resolve(base, key);
  if (!resolved.startsWith(base + path.sep)) throw Object.assign(new Error('Invalid object key.'), { status: 400, code: 'INVALID_OBJECT_KEY' });
  return resolved;
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

/** Returns the payload, or null when the token is malformed, tampered with or expired. */
function verifyToken(token, op, now = Date.now()) {
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac) return null;
  const expected = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  const a = Buffer.from(mac); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload; try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!payload || payload.op !== op || typeof payload.key !== 'string' || !Number.isFinite(payload.exp) || payload.exp < now) return null;
  return payload;
}

const ttl = (name, fallback) => Math.max(60, Math.min(3600, Number(process.env[name] || fallback)));

async function createUploadUrl({ objectKey, sizeBytes, ciphertextHash }) {
  pathFor(objectKey);
  const expiresIn = ttl('BACKUP_UPLOAD_URL_TTL_SECONDS', 900);
  const token = sign({ op: 'put', key: objectKey, size: Number(sizeBytes), hash: String(ciphertextHash), exp: Date.now() + expiresIn * 1000 });
  return { url: `${publicBase()}/backup-objects/${token}`, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() };
}

async function createDownloadUrl(objectKey) {
  pathFor(objectKey);
  const expiresIn = ttl('RESTORE_DOWNLOAD_URL_TTL_SECONDS', 600);
  const token = sign({ op: 'get', key: objectKey, exp: Date.now() + expiresIn * 1000 });
  return { url: `${publicBase()}/backup-objects/${token}`, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() };
}

const metaPath = (file) => `${file}.meta.json`;

async function verifyObject({ objectKey, sizeBytes, ciphertextHash }) {
  const file = pathFor(objectKey);
  let meta; try { meta = JSON.parse(await fs.promises.readFile(metaPath(file), 'utf8')); } catch { return false; }
  const stat = await fs.promises.stat(file).catch(() => null);
  return Boolean(stat) && stat.size === Number(sizeBytes) && Number(meta.size) === Number(sizeBytes) && meta.sha256 === String(ciphertextHash).toLowerCase();
}

async function deleteObject(objectKey) {
  const file = pathFor(objectKey);
  await fs.promises.rm(file, { force: true });
  await fs.promises.rm(metaPath(file), { force: true });
}

/**
 * Streams an upload to disk. Resolves {ok:true} when exactly `size` bytes arrived and their SHA-256 equals the declared hash; otherwise removes the partial file and resolves
 * {ok:false, status, code}. Never keeps more than `size` bytes.
 */
function receiveUpload(req, payload) {
  return new Promise((resolve) => {
    const file = pathFor(payload.key);
    const temp = `${file}.${crypto.randomBytes(6).toString('hex')}.part`;
    const hash = crypto.createHash('sha256');
    let received = 0; let failed = false;
    const fail = (status, code) => { if (failed) return; failed = true; out.destroy(); fs.promises.rm(temp, { force: true }).finally(() => resolve({ ok: false, status, code })); };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const out = fs.createWriteStream(temp, { flags: 'wx' });
    out.on('error', () => fail(500, 'WRITE_FAILED'));
    req.on('aborted', () => fail(400, 'UPLOAD_ABORTED'));
    req.on('error', () => fail(400, 'UPLOAD_ABORTED'));
    req.on('data', (chunk) => {
      received += chunk.length;
      if (received > payload.size) return fail(413, 'UPLOAD_TOO_LARGE');
      hash.update(chunk);
      if (!out.write(chunk)) { req.pause(); out.once('drain', () => req.resume()); }
    });
    req.on('end', () => {
      if (failed) return;
      if (received !== payload.size) return fail(400, 'UPLOAD_SIZE_MISMATCH');
      const digest = hash.digest('hex');
      if (digest !== String(payload.hash).toLowerCase()) return fail(400, 'UPLOAD_HASH_MISMATCH');
      out.end(async () => {
        try {
          await fs.promises.rename(temp, file);
          await fs.promises.writeFile(metaPath(file), JSON.stringify({ size: received, sha256: digest, storedAt: new Date().toISOString() }));
          resolve({ ok: true });
        } catch { fail(500, 'WRITE_FAILED'); }
      });
    });
  });
}

module.exports = { enabled, createUploadUrl, createDownloadUrl, verifyObject, deleteObject, verifyToken, receiveUpload, pathFor, metaPath };
