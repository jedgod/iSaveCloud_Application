'use strict';
/**
 * Upload / download endpoints for the LOCAL backup object store (services/backup-local-storage.js). Only active when OBJECT_STORAGE_DRIVER=local.
 *   PUT /backup-objects/:token   the phone uploads one encrypted object; the token names the object, the exact size and the ciphertext hash
 *   GET /backup-objects/:token   a restore downloads it
 * The signed, expiring token is the credential (like an S3 presigned URL), so there is no session here. Nothing is stored unless the bytes match the declared size and hash.
 */
const { Router } = require('express');
const local = require('../services/backup-local-storage');
const fs = require('fs');

const router = Router();
const off = (res) => res.status(404).json({ code: 'NOT_FOUND', error: 'Not found.' });

router.put('/backup-objects/:token', async (req, res) => {
  if (!local.enabled()) return off(res);
  try {
    const payload = local.verifyToken(req.params.token, 'put');
    if (!payload) return res.status(403).json({ code: 'LINK_INVALID', error: 'This upload link is invalid or has expired.' });
    const declared = req.headers['content-length'];
    if (declared !== undefined && Number(declared) !== payload.size) return res.status(400).json({ code: 'UPLOAD_SIZE_MISMATCH', error: 'The upload size does not match the manifest.' });
    const result = await local.receiveUpload(req, payload);
    if (!result.ok) {
      console.warn(`[backup-objects] upload refused: ${result.code} key=${String(payload.key).split('/').slice(-2).join('/')} expected=${payload.size}B declared=${declared ?? 'none'}`);
      return res.status(result.status).json({ code: result.code, error: 'The upload was refused.' });
    }
    res.status(200).json({ ok: true });
  } catch (error) {
    res.status(error.status || 500).json({ code: error.code || 'UPLOAD_FAILED', error: 'The upload could not be stored.' });
  }
});

router.get('/backup-objects/:token', async (req, res) => {
  if (!local.enabled()) return off(res);
  try {
    const payload = local.verifyToken(req.params.token, 'get');
    if (!payload) return res.status(403).json({ code: 'LINK_INVALID', error: 'This download link is invalid or has expired.' });
    const file = local.pathFor(payload.key);
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat) return res.status(404).json({ code: 'NOT_FOUND', error: 'Not found.' });
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Length': String(stat.size), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    res.status(error.status || 500).json({ code: error.code || 'DOWNLOAD_FAILED', error: 'The download could not be served.' });
  }
});

module.exports = router;
