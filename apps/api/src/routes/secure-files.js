const express = require('express');
const {PrismaClient} = require('@prisma/client');
const {createHash, randomBytes, randomUUID} = require('crypto');
const fs = require('fs/promises');
const fsConstants = require('fs').constants;
const {execFile} = require('child_process');
const path = require('path');
const os = require('os');
const {promisify} = require('util');
const {pool} = require('../db');
const {resolveUserId: resolveRequestUserId} = require('../lib/request-user');
const {requireAuth} = require('../middleware/auth');
const {
  decryptFileContent,
  encryptFileContent,
  maxFileBytes,
  resolveStoragePath,
  safePreviewInputPath,
} = require('../lib/secure-file-storage');

const {requireRecentAuthentication} = require('../lib/recent-auth');
const {newPasscode, newShareCode} = require('../lib/share-credentials');
const {scanForUpload} = require('../lib/malware-scan');
const {INLINE_SAFE, declaredMimeAgrees, detectFileType, sniffBase64} = require('../lib/file-type-check');
const router = express.Router();
const prisma = new PrismaClient();
const execFileAsync = promisify(execFile);
router.use('/secure-files', requireAuth);
const storageRoots = [
  path.resolve(process.cwd(), 'storage/secure-files'),
  path.resolve(__dirname, '../../storage/secure-files'),
];

function checksumFor(name) {
  return createHash('sha256')
    .update(`${name}-${Date.now()}-${randomBytes(8).toString('hex')}`)
    .digest('hex');
}

function storagePath(storageKey) {
  return resolveStoragePath(storageRoots[0], storageKey);
}

function storagePathInRoot(storageKey, root) {
  return resolveStoragePath(root, storageKey);
}

function normalizeBase64(contentBase64) {
  return String(contentBase64 || '').replace(/^data:[^;]+;base64,/, '');
}

function normalizeMime(name, mime) {
  const ext = String(name || '')
    .split('.')
    .pop()
    ?.toLowerCase();

  if (mime === 'image/jpg') return 'image/jpeg';
  if (!mime && ext === 'jpg') return 'image/jpeg';
  if (!mime && ext === 'jpeg') return 'image/jpeg';
  if (!mime && ext === 'png') return 'image/png';
  if (!mime && ext === 'pdf') return 'application/pdf';

  return mime || 'application/octet-stream';
}

function resolveSoffice() {
  if (process.env.LIBREOFFICE_PATH) {
    return process.env.LIBREOFFICE_PATH.replaceAll('"', '');
  }

  if (process.platform === 'win32') {
    return 'C:\\Program Files\\LibreOffice\\program\\soffice.exe';
  }

  return 'soffice';
}

async function writeSecureFile(storageKey, contentBase64) {
  const filePath = storagePath(storageKey);
  await fs.mkdir(path.dirname(filePath), {recursive: true});
  await fs.writeFile(
    filePath,
    encryptFileContent(Buffer.from(normalizeBase64(contentBase64), 'base64')),
  );
  return filePath;
}

async function readSecureFile(storageKey) {
  for (const root of storageRoots) {
    const filePath = storagePathInRoot(storageKey, root);

    try {
      await fs.access(filePath, fsConstants.R_OK);
      return decryptFileContent(await fs.readFile(filePath));
    } catch {
      continue;
    }
  }

  return decryptFileContent(await fs.readFile(storagePath(storageKey)));
}

function escapeSvgText(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildMissingPreviewSvg(name, mimeType) {
  const title = escapeSvgText(name || 'Preview unavailable');
  const subtitle = escapeSvgText(mimeType || 'Unknown type');

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800" role="img" aria-label="${title}">
      <defs>
        <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stop-color="#0f172a" />
          <stop offset="100%" stop-color="#1e293b" />
        </linearGradient>
      </defs>
      <rect width="1280" height="800" rx="36" fill="url(#bg)" />
      <rect x="80" y="80" width="1120" height="640" rx="28" fill="#0b1220" stroke="#334155" stroke-width="2" />
      <text x="640" y="340" fill="#f8fafc" font-family="Arial, Helvetica, sans-serif" font-size="44" font-weight="700" text-anchor="middle">Preview unavailable</text>
      <text x="640" y="405" fill="#94a3b8" font-family="Arial, Helvetica, sans-serif" font-size="28" text-anchor="middle">${title}</text>
      <text x="640" y="452" fill="#64748b" font-family="Arial, Helvetica, sans-serif" font-size="22" text-anchor="middle">${subtitle}</text>
    </svg>
  `;
}

function resolveActor(req, body = {}) {
  const actorName = String(
    body.actorName ||
      req.headers['x-user-name'] ||
      body.ownerName ||
      'Jerry Coffie',
  );
  const actorEmail = String(
    body.actorEmail || req.headers['x-user-email'] || '',
  );

  return {
    actorName,
    actorEmail,
  };
}

function resolveUserId(req, body = {}) {
  return String(
    req.auth?.userId || req.user?.id || resolveRequestUserId(req, {body}),
  );
}

function activeFileWhere(req, extra = {}) {
  return {userId: resolveUserId(req), status: 'ACTIVE', ...extra};
}

function resolveWebBaseUrl() {
  return String(
    process.env.PUBLIC_WEB_URL ||
      process.env.WEB_URL ||
      'http://localhost:3810',
  ).replace(/\/$/, '');
}

function normalizePlanId(planId) {
  const normalized = String(planId || '').toLowerCase();
  if (normalized === 'enterprise') return 'enterprise';
  if (normalized === 'pro' || normalized === 'professional') return 'pro';
  if (normalized === 'basic' || normalized === 'personal') return 'basic';
  if (normalized === 'trial' || normalized === 'basic_trial') return 'free';
  return 'free';
}

async function loadStorageLimitGb(userId) {
  try {
    const result = await pool.query(
      'SELECT plan_id, storage_limit_gb FROM users WHERE id::text = $1 LIMIT 1',
      [String(userId)],
    );
    const row = result.rows[0] || {};
    const planId = normalizePlanId(row.plan_id);
    const defaultLimit =
      planId === 'enterprise'
        ? 110
        : planId === 'pro'
        ? 20
        : planId === 'basic'
        ? 10
        : 3;
    return Number(row.storage_limit_gb ?? defaultLimit);
  } catch {
    return 3;
  }
}

router.get('/secure-files', async (req, res) => {
  try {
    const q = req.query.q ? String(req.query.q) : undefined;
    const folder = req.query.folder ? String(req.query.folder) : undefined;
    const sensitivity = req.query.sensitivity
      ? String(req.query.sensitivity)
      : undefined;

    const files = await prisma.secureFile.findMany({
      where: {
        AND: [
          q
            ? {
                OR: [
                  {name: {contains: q, mode: 'insensitive'}},
                  {folder: {contains: q, mode: 'insensitive'}},
                  {ownerName: {contains: q, mode: 'insensitive'}},
                ],
              }
            : {},
          folder && folder !== 'All' ? {folder} : {},
          sensitivity && sensitivity !== 'All' ? {sensitivity} : {},
          activeFileWhere(req),
        ],
      },
      orderBy: {updatedAt: 'desc'},
      include: {
        activities: {
          orderBy: {createdAt: 'desc'},
          take: 3,
        },
      },
    });

    res.json(files);
  } catch (error) {
    res.status(500).json({error: error.message || 'Failed to load files'});
  }
});

router.get('/secure-files/activity', async (req, res) => {
  try {
    const activity = await prisma.fileActivityLog.findMany({
      where: {userId: resolveUserId(req)},
      orderBy: {createdAt: 'desc'},
      take: 50,
      include: {file: true},
    });

    res.json(activity);
  } catch (error) {
    res.status(500).json({error: error.message || 'Failed to load activity'});
  }
});

router.get('/secure-files/summary', async (req, res) => {
  try {
    const userId = resolveUserId(req);
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const [files, recentUploads, monthlyUploads, failedScans, storageLimitGb] =
      await Promise.all([
        prisma.secureFile.findMany({
          where: activeFileWhere(req),
          select: {
            sizeBytes: true,
            mimeType: true,
            encrypted: true,
            scanned: true,
            versioned: true,
          },
        }),
        prisma.fileActivityLog.count({
          where: {userId, action: 'FILE_UPLOADED', createdAt: {gte: since}},
        }),
        prisma.fileActivityLog.count({
          where: {
            userId,
            action: 'FILE_UPLOADED',
            createdAt: {gte: monthStart},
          },
        }),
        prisma.fileActivityLog.count({
          where: {
            userId,
            action: 'MALWARE_SCAN_COMPLETED',
            result: 'FAILED',
            createdAt: {gte: since},
          },
        }),
        loadStorageLimitGb(userId),
      ]);
    const total = files.length;
    const encrypted = files.filter(file => file.encrypted).length;
    const storageUsedBytes = files.reduce(
      (sum, file) => sum + Number(file.sizeBytes || 0),
      0,
    );
    const categoryBytes = files.reduce((result, file) => {
      const mime = String(file.mimeType || '');
      const category = mime.startsWith('image/')
        ? 'Images'
        : /zip|rar|7z|tar|gzip/i.test(mime)
        ? 'Archives'
        : /pdf|document|sheet|text|csv|word|excel/i.test(mime)
        ? 'Documents'
        : 'Others';
      result[category] = (result[category] || 0) + Number(file.sizeBytes || 0);
      return result;
    }, {});
    const securityScore =
      total === 0
        ? 100
        : Math.round(
            (encrypted / total) * 50 +
              (files.filter(file => file.scanned).length / total) * 30 +
              (files.filter(file => file.versioned).length / total) * 20,
          );

    res.json({
      total,
      encrypted,
      storageUsedBytes,
      storageLimitBytes: Math.round(storageLimitGb * 1024 * 1024 * 1024),
      recentUploads,
      monthlyUploads,
      failedScans,
      categoryBytes,
      securityScore,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({error: error.message || 'Failed to load summary'});
  }
});

async function recordUploadRefusal(userId, scan, req, details) {
  try {
    await prisma.$executeRaw`INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES (${randomUUID()}, ${String(userId)}, NULL, ${scan.code === 'MALWARE_DETECTED' ? 'UPLOAD_BLOCKED_MALWARE' : 'UPLOAD_REFUSED_SCAN_UNAVAILABLE'}, ${scan.code === 'MALWARE_DETECTED' ? 'CRITICAL' : 'WARNING'}, ${JSON.stringify({signature: scan.signature, reason: scan.reason, mime: details.detectedMime, sizeBytes: details.sizeBytes, ip: String(req.ip || '')})}::jsonb)`;
  } catch {
    // Audit is best-effort here; the refusal itself must not depend on it.
  }
}

router.post('/secure-files/upload', async (req, res) => {
  try {
    const body = req.body || {};
    const userId = resolveUserId(req, body);
    const fileName = String(body.name || 'unnamed-file.bin');
    const checksum = checksumFor(fileName);
    const storageKey = `secure-files/${checksum}`;
    const contentBase64 = body.contentBase64 ? String(body.contentBase64) : '';
    if (!contentBase64) {
      return res.status(400).json({error: 'contentBase64 is required'});
    }
    // Never trust the client-declared size: derive it from the payload that will actually be stored.
    const normalizedBase64 = normalizeBase64(contentBase64);
    const decodedBytes = Math.floor((normalizedBase64.length * 3) / 4) - (normalizedBase64.endsWith('==') ? 2 : normalizedBase64.endsWith('=') ? 1 : 0);
    if (decodedBytes > maxFileBytes()) {
      return res.status(413).json({error: 'Upload exceeds permitted size', code: 'PAYLOAD_TOO_LARGE'});
    }
    const sizeBytes = Math.max(Number(body.sizeBytes || 0), decodedBytes);

    // The stored type comes from the file's bytes, never from the client-declared MIME type or the extension.
    const detected = detectFileType(sniffBase64(normalizedBase64), fileName);
    if (!detected) {
      return res.status(415).json({error: 'This file type is not allowed.', code: 'UNSUPPORTED_FILE_TYPE'});
    }
    if (!declaredMimeAgrees(body.mimeType, detected.mime)) {
      return res.status(415).json({error: 'The file content does not match its declared type.', code: 'MIME_MISMATCH'});
    }

    // Malware scan before anything is stored. Infected -> 422 and nothing is stored; scanner unavailable -> 503 (fail closed).
    const scan = await scanForUpload(Buffer.from(normalizedBase64, 'base64'));
    if (scan.action === 'block') {
      await recordUploadRefusal(userId, scan, req, {fileName, detectedMime: detected.mime, sizeBytes});
      return res.status(scan.status).json({error: scan.error, code: scan.code});
    }

    const storageLimitGb = await loadStorageLimitGb(userId);
    const limitBytes = storageLimitGb * 1024 * 1024 * 1024;
    let storedPath = null;
    let file;
    try {
      // The quota check and the insert run in one transaction under a per-user advisory lock, so concurrent uploads cannot
      // each pass the check and together exceed the limit.
      file = await prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
        const usedAggregate = await tx.secureFile.aggregate({where: {userId, status: 'ACTIVE'}, _sum: {sizeBytes: true}});
        const usedBytes = Number(usedAggregate?._sum?.sizeBytes || 0);
        if (usedBytes + Math.max(sizeBytes, 0) > limitBytes) {
          const quotaError = new Error('Storage limit exceeded');
          quotaError.code = 'QUOTA_EXCEEDED';
          quotaError.usedBytes = usedBytes;
          throw quotaError;
        }

        storedPath = await writeSecureFile(storageKey, contentBase64);

        return tx.secureFile.create({
          data: {
            userId,
            name: fileName,
            folder: String(body.folder || 'Evidence'),
            mimeType: detected.mime,
            sizeBytes,
            ownerName: String(body.ownerName || userId),
            sensitivity: String(body.sensitivity || 'PRIVATE'),
            encrypted: true,
            scanned: scan.scanned,
            versioned: true,
            checksum,
            storageKey,
            activities: {
              create: [
                {
                  userId,
                  actorName: String(body.ownerName || 'Jerry Coffie'),
                  action: 'FILE_UPLOADED',
                  result: 'SUCCESS',
                  ipAddress: String(req.ip || ''),
                  device: String(body.device || 'Web Dashboard'),
                  metadata: {detectedMime: detected.mime, declaredMime: String(body.mimeType || ''), sizeBytes},
                },
                {
                  userId,
                  actorName: 'System',
                  action: 'ENCRYPTION_COMPLETED',
                  result: 'SUCCESS',
                  metadata: {algorithm: 'AES-256-GCM'},
                },
                {
                  userId,
                  actorName: 'System',
                  action: scan.scanned ? 'MALWARE_SCAN_COMPLETED' : 'MALWARE_SCAN_PENDING',
                  result: scan.scanned ? 'CLEAN' : 'PENDING',
                  metadata: scan.scanned ? {engine: 'clamav'} : {reason: 'No malware scanning provider is configured.'},
                },
              ],
            },
          },
          include: {activities: true},
        });
      });
    } catch (txError) {
      // an aborted or failed upload must not leave encrypted bytes behind
      if (storedPath) await fs.unlink(storedPath).catch(() => undefined);
      if (txError?.code === 'QUOTA_EXCEEDED') {
        return res.status(402).json({
          error: 'Storage limit exceeded',
          code: 'QUOTA_EXCEEDED',
          upgradeRequired: true,
          requiredPlan: 'basic',
          currentUsageGb: Number((txError.usedBytes / (1024 * 1024 * 1024)).toFixed(4)),
          limitGb: storageLimitGb,
        });
      }
      throw txError;
    }

    res.status(201).json(file);
  } catch (error) {
    if (error?.code === 'SECURE_FILE_TOO_LARGE') {
      return res.status(413).json({error: 'Upload exceeds permitted size', code: 'PAYLOAD_TOO_LARGE'});
    }
    if (error?.code === 'SECURE_FILE_CONFIG') {
      return res.status(503).json({
        error: 'Secure file storage is unavailable.',
        code: 'SECURE_FILE_STORAGE_UNAVAILABLE',
      });
    }
    res.status(500).json({error: 'Failed to upload file'});
  }
});

router.get('/secure-files/folders', async (req, res) => {
  try {
    const userId = resolveUserId(req);
    const [files, created] = await Promise.all([
      prisma.secureFile.findMany({
        where: activeFileWhere(req),
        distinct: ['folder'],
        select: {folder: true},
        orderBy: {folder: 'asc'},
      }),
      prisma.fileActivityLog.findMany({
        where: {userId, action: 'FOLDER_CREATED'},
        select: {metadata: true},
        orderBy: {createdAt: 'asc'},
      }),
    ]);
    const names = new Set([
      'Ownership Proof',
      'Evidence',
      'Legal',
      'Device',
      'Secrets',
    ]);
    files.forEach(file => names.add(String(file.folder || '').trim()));
    created.forEach(item =>
      names.add(String(item.metadata?.name || '').trim()),
    );
    return res.json([...names].filter(Boolean));
  } catch (error) {
    return res
      .status(500)
      .json({error: error.message || 'Failed to load folders'});
  }
});

router.post('/secure-files/folders', async (req, res) => {
  try {
    const userId = resolveUserId(req, req.body || {});
    const name = String(req.body?.name || '')
      .trim()
      .slice(0, 80);
    if (name.length < 2)
      return res.status(400).json({error: 'Folder name is required'});
    const actor = resolveActor(req, req.body || {});
    await prisma.fileActivityLog.create({
      data: {
        userId,
        actorName: actor.actorName,
        action: 'FOLDER_CREATED',
        result: 'SUCCESS',
        device: 'Web Dashboard',
        metadata: {name, actorEmail: actor.actorEmail},
      },
    });
    return res.status(201).json({name});
  } catch (error) {
    return res
      .status(500)
      .json({error: error.message || 'Failed to create folder'});
  }
});

router.post('/secure-files/requests', async (req, res) => {
  try {
    const userId = resolveUserId(req, req.body || {});
    const recipientEmail = String(req.body?.recipientEmail || '')
      .trim()
      .toLowerCase();
    const message = String(req.body?.message || '')
      .trim()
      .slice(0, 500);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail))
      return res
        .status(400)
        .json({error: 'A valid recipient email is required'});
    const actor = resolveActor(req, req.body || {});
    const requestId = `REQ-${randomBytes(5).toString('hex').toUpperCase()}`;
    await prisma.fileActivityLog.create({
      data: {
        userId,
        actorName: actor.actorName,
        action: 'FILE_REQUEST_CREATED',
        result: 'SUCCESS',
        device: 'Web Dashboard',
        metadata: {
          requestId,
          recipientEmail,
          message,
          actorEmail: actor.actorEmail,
        },
      },
    });
    return res
      .status(201)
      .json({id: requestId, recipientEmail, status: 'PENDING'});
  } catch (error) {
    return res
      .status(500)
      .json({error: error.message || 'Failed to request files'});
  }
});

router.post('/secure-files/scan', async (req, res) => {
  return res.status(503).json({
    error: 'Malware scanning is not configured.',
    code: 'MALWARE_SCAN_UNAVAILABLE',
  });
});

router.post('/secure-files/:id/backfill', async (req, res) => {
  try {
    const {id} = req.params;
    const body = req.body || {};
    const contentBase64 = body.contentBase64 ? String(body.contentBase64) : '';
    const file = await prisma.secureFile.findFirst({
      where: activeFileWhere(req, {id}),
    });

    if (!file || file.status !== 'ACTIVE') {
      return res.status(404).json({error: 'File not found'});
    }

    if (!contentBase64) {
      return res
        .status(400)
        .json({error: 'contentBase64 is required for backfill'});
    }

    await writeSecureFile(file.storageKey, contentBase64);

    return res.json({ok: true, id: file.id, storageKey: file.storageKey});
  } catch (error) {
    return res
      .status(500)
      .json({error: error.message || 'Failed to backfill file content'});
  }
});

router.post('/secure-files/:id/view-log', async (req, res) => {
  try {
    const {id} = req.params;
    const body = req.body || {};
    const file = await prisma.secureFile.findFirst({
      where: activeFileWhere(req, {id}),
    });

    if (!file || file.status !== 'ACTIVE') {
      return res.status(404).json({error: 'File not found'});
    }

    const actor = resolveActor(req, body);

    const log = await prisma.fileActivityLog.create({
      data: {
        userId: resolveUserId(req, body),
        fileId: id,
        actorName: actor.actorName,
        action: 'FILE_PREVIEW_OPENED',
        result: 'SUCCESS',
        ipAddress: body.ipAddress,
        device: String(body.device || 'Web Dashboard'),
        metadata: {
          viewer: body.viewer || 'enterprise-file-viewer',
          actorEmail: actor.actorEmail,
        },
      },
    });

    return res.status(201).json(log);
  } catch (error) {
    return res
      .status(500)
      .json({error: error.message || 'Failed to log file view'});
  }
});

async function serveSecureFileContent(req, res) {
  try {
    const {id} = req.params;
    const file = await prisma.secureFile.findFirst({
      where: activeFileWhere(req, {id}),
    });

    if (!file || file.status !== 'ACTIVE') {
      return res.status(404).json({error: 'File not found'});
    }

    const buffer = await readSecureFile(file.storageKey);
    const contentType = normalizeMime(file.name, file.mimeType);

    // Stored content is untrusted: only a short list of inert types may render inline, everything else downloads, and the
    // response can never be sniffed into something executable or framed with scripts.
    const inlineSafe = INLINE_SAFE.has(String(contentType).toLowerCase());
    const safeName = file.name.replace(/[^\w.\- ]/g, '_');
    res.setHeader('Content-Type', inlineSafe ? contentType : 'application/octet-stream');
    res.setHeader('Content-Disposition', `${inlineSafe ? 'inline' : 'attachment'}; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'no-store');
    await prisma.fileActivityLog.create({
      data: {
        userId: resolveUserId(req),
        fileId: file.id,
        actorName: resolveActor(req, {}).actorName,
        action: 'FILE_CONTENT_SERVED',
        result: 'SUCCESS',
        device: 'API',
        ipAddress: String(req.ip || ''),
        metadata: {disposition: inlineSafe ? 'inline' : 'attachment'},
      },
    });
    return res.send(buffer);
  } catch (error) {
    const {id} = req.params;
    const file = await prisma.secureFile.findFirst({
      where: activeFileWhere(req, {id}),
    });

    if (!file) {
      return res
        .status(404)
        .json({error: error.message || 'Failed to load file content'});
    }

    res.setHeader('X-Preview-Placeholder', '1');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${file.name.replace(/"/g, '')}"`,
    );
    return res
      .type('image/svg+xml')
      .send(buildMissingPreviewSvg(file.name, file.mimeType));
  }
}

router.get('/secure-files/:id/content', serveSecureFileContent);

async function serveSecureFilePreview(req, res) {
  try {
    const {id} = req.params;
    const file = await prisma.secureFile.findFirst({
      where: activeFileWhere(req, {id}),
    });

    if (!file || file.status !== 'ACTIVE') {
      return res.status(404).json({error: 'File not found'});
    }

    const mimeType = normalizeMime(file.name, file.mimeType);
    const ext = path.extname(file.name).toLowerCase();
    const officeExts = ['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx'];

    if (mimeType.startsWith('image/') || mimeType === 'application/pdf') {
      const buffer = await readSecureFile(file.storageKey);
      res.setHeader('Content-Type', mimeType);
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${file.name.replace(/"/g, '')}"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.send(buffer);
    }

    if (!officeExts.includes(ext)) {
      return res.status(404).json({error: 'Preview not supported'});
    }

    const workDir = path.join(
      os.tmpdir(),
      `isave-preview-${randomBytes(8).toString('hex')}`,
    );
    await fs.mkdir(workDir, {recursive: true});

    const inputPath = safePreviewInputPath(workDir, file.name);
    await fs.writeFile(inputPath, await readSecureFile(file.storageKey));

    try {
      try {
        await execFileAsync(resolveSoffice(), [
          '--headless',
          '--convert-to',
          'pdf',
          '--outdir',
          workDir,
          inputPath,
        ]);
      } catch (error) {
        if (error && error.code === 'ENOENT') {
          return res
            .status(503)
            .json({
              error: 'LibreOffice is required for Office preview conversion',
            });
        }
        return res.status(500).json({error: 'Preview conversion failed'});
      }

      const outputName = `${path.basename(file.name, ext)}.pdf`;
      const outputPath = path.join(workDir, outputName);
      await fs.access(outputPath, fsConstants.R_OK);
      const buffer = await fs.readFile(outputPath);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${outputName.replace(/"/g, '')}"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.send(buffer);
    } finally {
      setTimeout(() => {
        fs.rm(workDir, {recursive: true, force: true}).catch(() => undefined);
      }, 30000);
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return res.status(404).json({error: 'Stored file not found'});
    }
    return res
      .status(500)
      .json({error: error.message || 'Failed to render preview'});
  }
}

router.get('/secure-files/:id/preview', serveSecureFilePreview);

router.patch('/secure-files/:id/share', requireRecentAuthentication,  async (req, res) => {
  try {
    const {id} = req.params;
    const body = req.body || {};
    const userId = resolveUserId(req, body);
    const existing = await prisma.secureFile.findFirst({
      where: activeFileWhere(req, {id}),
    });

    if (!existing) {
      return res.status(404).json({error: 'File not found'});
    }

    const actor = resolveActor(req, body);
    const expiresAt = new Date(
      Date.now() +
        Math.max(1, Number(body.expiresInHours || 48)) * 60 * 60 * 1000,
    );
    const shareCode = newShareCode();
    const passcode = newPasscode();
    const share = await prisma.secureShare.create({
      data: {
        shareCode,
        resourceName: existing.name,
        resourceType: 'Secure File',
        recipientEmail: String(body.recipientEmail || ''),
        accessPolicy: String(body.accessPolicy || 'View only + watermark'),
        expiresAt,
        passcodeHash: createHash('sha256').update(passcode).digest('hex'),
        otpRequired: Boolean(body.otpRequired),
        watermark: body.watermark !== false,
        downloadAllowed: Boolean(body.downloadAllowed),
        createdById: userId,
      },
    });

    const updated = await prisma.secureFile.update({
      where: {id},
      data: {
        shared: true,
        activities: {
          create: {
            userId,
            actorName: actor.actorName,
            action: 'SECURE_SHARE_CREATED',
            result: 'SUCCESS',
            device: 'Web Dashboard',
            metadata: {
              actorEmail: actor.actorEmail,
            },
          },
        },
      },
    });

    return res.json({
      ...updated,
      shareId: share.id,
      shareCode,
      shareUrl: `${resolveWebBaseUrl()}/share/${shareCode}`,
      oneTimePasscode: passcode,
      expiresAt,
    });
  } catch (error) {
    return res
      .status(500)
      .json({error: error.message || 'Failed to share file'});
  }
});

router.patch('/secure-files/:id/restore-version', async (req, res) => {
  try {
    const {id} = req.params;
    const existing = await prisma.secureFile.findFirst({
      where: activeFileWhere(req, {id}),
    });

    if (!existing) {
      return res.status(404).json({error: 'File not found'});
    }

    const actor = resolveActor(req, req.body || {});

    await prisma.fileActivityLog.create({
      data: {
        userId: resolveUserId(req, req.body || {}),
        fileId: id,
        actorName: actor.actorName,
        action: 'VERSION_RESTORE_REQUESTED',
        result: 'SUCCESS',
        device: 'Web Dashboard',
        metadata: {
          actorEmail: actor.actorEmail,
        },
      },
    });

    return res.json({ok: true});
  } catch (error) {
    return res
      .status(500)
      .json({error: error.message || 'Failed to restore version'});
  }
});

router.delete('/secure-files/:id', requireRecentAuthentication,  async (req, res) => {
  try {
    const {id} = req.params;
    const existing = await prisma.secureFile.findFirst({
      where: activeFileWhere(req, {id}),
    });

    if (!existing) {
      return res.status(404).json({error: 'File not found'});
    }

    const actor = resolveActor(req, req.body || {});

    // the audit entry and the deletion succeed or fail together
    const [, updated] = await prisma.$transaction([
      prisma.fileActivityLog.create({
        data: {
          userId: resolveUserId(req, req.body || {}),
          fileId: id,
          actorName: actor.actorName,
          action: 'FILE_DELETED',
          result: 'SUCCESS',
          device: 'Web Dashboard',
          ipAddress: String(req.ip || ''),
          metadata: {
            actorEmail: actor.actorEmail,
          },
        },
      }),
      prisma.secureFile.update({
        where: {id},
        data: {status: 'DELETED'},
      }),
    ]);

    return res.json(updated);
  } catch (error) {
    return res
      .status(500)
      .json({error: error.message || 'Failed to delete file'});
  }
});

router.get('/secure-files/live', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sendSummary = async () => {
    try {
      const userId = resolveUserId(req);
      const active = {userId, status: 'ACTIVE'};
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const [total, encrypted, restricted, recentUploads, failedScans] =
        await Promise.all([
          prisma.secureFile.count({where: active}),
          prisma.secureFile.count({where: {...active, encrypted: true}}),
          prisma.secureFile.count({
            where: {...active, sensitivity: 'RESTRICTED'},
          }),
          prisma.fileActivityLog.count({
            where: {userId, action: 'FILE_UPLOADED', createdAt: {gte: since}},
          }),
          prisma.fileActivityLog.count({
            where: {
              userId,
              action: 'MALWARE_SCAN_COMPLETED',
              result: 'FAILED',
              createdAt: {gte: since},
            },
          }),
        ]);

      res.write(
        `data: ${JSON.stringify({
          total,
          encrypted,
          restricted,
          recentUploads,
          failedScans,
          updatedAt: new Date().toISOString(),
        })}\n\n`,
      );
    } catch (error) {
      res.write(
        `data: ${JSON.stringify({
          error: error.message || 'summary_error',
        })}\n\n`,
      );
    }
  };

  await sendSummary();
  const timer = setInterval(sendSummary, 3000);

  req.on('close', () => {
    clearInterval(timer);
    res.end();
  });
});

module.exports = router;
module.exports.serveSecureFileContent = serveSecureFileContent;
module.exports.serveSecureFilePreview = serveSecureFilePreview;
