'use strict';
/**
 * Smart Receipt Vault routes (guide: repository section 6). Mounted on /api and /api/v1 after the trial policy, so an
 * expired trial can still read and download its receipts but cannot upload, review, link or delete until it subscribes.
 *
 *   POST   /receipts                       multipart "file" (+ source): stores privately, queues the scan. 202.
 *   GET    /receipts                       the owner's receipts, newest first (?limit, ?before, ?deviceId)
 *   GET    /receipts/quota                 uploads used this month and the plan's monthly limit
 *   GET    /receipts/:id                   details, latest analysis, masked identifiers, suggested devices, timeline
 *   GET    /receipts/:id/file              original file, once the malware scan has passed
 *   PATCH  /receipts/:id/review            owner confirms or corrects the fields
 *   POST   /receipts/:id/dismiss-duplicate owner has looked at a possible-duplicate suggestion
 *   POST   /receipts/:id/link-device       evidence link to an owned device (never changes ownership)
 *   DELETE /receipts/:id/link-device
 *   DELETE /receipts/:id                   recent authentication required; blocked by a legal hold
 */

const {Router} = require('express');
const multer = require('multer');
const service = require('./service');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createReceiptRouter({pool, requireAuth, requireRecentAuthentication}) {
  const router = Router();
  const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: service.MAX_RECEIPT_BYTES, files: 1, fields: 5}});
  const userId = (req) => String(req.user?.id ?? req.auth?.userId);
  const planId = (req) => req.user?.plan_id || req.user?.plan || 'free';

  router.param('receiptId', (req, res, next, value) => (UUID.test(String(value))
    ? next()
    : res.status(404).json({error: 'Receipt not found.', code: 'RECEIPT_NOT_FOUND'})));

  const send = (handler, status = 200) => async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      return res.status(status).json(await handler(req));
    } catch (error) {
      const code = Number(error?.statusCode);
      if (code >= 400 && code < 500) return res.status(code).json({error: error.message, code: error.code || 'RECEIPT_REQUEST_INVALID', ...(error.receiptId ? {receiptId: error.receiptId} : {})});
      if (code === 503) return res.status(503).json({error: error.message, code: error.code});
      if (error?.code === '42P01') return res.status(503).json({error: 'The receipt vault is not available yet.', code: 'RECEIPTS_NOT_MIGRATED'});
      return res.status(500).json({error: 'The receipt request could not be completed.', code: 'RECEIPT_ERROR'});
    }
  };

  const receiveFile = (req, res, next) => upload.single('file')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({error: 'Receipt must be 15 MB or smaller.', code: 'RECEIPT_TOO_LARGE'});
    return res.status(400).json({error: 'Send one receipt file in the "file" field.', code: 'RECEIPT_FILE_REQUIRED'});
  });

  router.post('/receipts', requireAuth, receiveFile, send((req) => service.createReceipt(pool, {
    userId: userId(req), planId: planId(req), file: req.file, source: req.body?.source,
  }).then((row) => ({
    receiptId: row.id, status: row.status, scanStatus: row.scan_status, sha256: row.sha256, createdAt: row.created_at,
    message: 'Receipt stored privately. It is being checked for malware before its details are read.',
  })), 202));

  router.get('/receipts', requireAuth, send((req) => service.listReceipts(pool, userId(req), {
    limit: req.query.limit, before: req.query.before && !Number.isNaN(Date.parse(String(req.query.before))) ? String(req.query.before) : null,
    deviceId: req.query.deviceId ? String(req.query.deviceId) : null,
  })));

  router.get('/receipts/quota', requireAuth, send(async (req) => {
    const limit = require('../billing/plan-limits').limitsFor(planId(req)).receiptUploadsPerMonth;
    const now = new Date();
    return {
      limit, used: await service.quotaUsage(pool, userId(req), now),
      resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(),
    };
  }));

  router.get('/receipts/:receiptId', requireAuth, send((req) => service.getReceipt(pool, userId(req), req.params.receiptId)));

  router.get('/receipts/:receiptId/file', requireAuth, async (req, res) => {
    try {
      const file = await service.readReceiptFile(pool, {userId: userId(req), receiptId: req.params.receiptId});
      res.set({
        'Content-Type': file.mimeType,
        'Content-Disposition': `attachment; filename="${String(file.fileName).replace(/["\\\r\n]/g, '_')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      return res.send(file.buffer);
    } catch (error) {
      const code = Number(error?.statusCode) || 500;
      return res.status(code >= 400 && code < 600 ? code : 500).json({error: code === 500 ? 'The receipt file could not be read.' : error.message, code: error.code || 'RECEIPT_ERROR'});
    }
  });

  router.patch('/receipts/:receiptId/review', requireAuth, send((req) => service.reviewReceipt(pool, {
    userId: userId(req), receiptId: req.params.receiptId, metadata: req.body || {},
  })));

  router.post('/receipts/:receiptId/dismiss-duplicate', requireAuth, send((req) => service.dismissDuplicate(pool, {userId: userId(req), receiptId: req.params.receiptId})));

  router.post('/receipts/:receiptId/link-device', requireAuth, send((req) => {
    const deviceId = req.body?.deviceId;
    if (!deviceId || typeof deviceId !== 'string') throw Object.assign(new Error('deviceId is required.'), {statusCode: 400, code: 'DEVICE_ID_REQUIRED'});
    return service.linkReceiptToDevice(pool, {userId: userId(req), receiptId: req.params.receiptId, deviceId});
  }));

  router.delete('/receipts/:receiptId/link-device', requireAuth, send((req) => service.unlinkReceipt(pool, {userId: userId(req), receiptId: req.params.receiptId})));

  router.delete('/receipts/:receiptId', requireAuth, requireRecentAuthentication, send((req) => service.deleteReceipt(pool, {userId: userId(req), receiptId: req.params.receiptId})));

  return router;
}

module.exports = {createReceiptRouter};
