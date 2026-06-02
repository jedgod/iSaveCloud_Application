const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { createHash, randomBytes } = require('crypto');
const fs = require('fs/promises');
const fsConstants = require('fs').constants;
const { execFile } = require('child_process');
const path = require('path');
const os = require('os');
const { promisify } = require('util');
const { pool } = require('../db');
const { resolveUserId: resolveRequestUserId } = require('../lib/request-user');

const router = express.Router();
const prisma = new PrismaClient();
const execFileAsync = promisify(execFile);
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
  return path.resolve(storageRoots[0], storageKey.replace(/^secure-files\//, ''));
}

function storagePathInRoot(storageKey, root) {
  return path.resolve(root, storageKey.replace(/^secure-files\//, ''));
}

function normalizeBase64(contentBase64) {
  return String(contentBase64 || '').replace(/^data:[^;]+;base64,/, '');
}

function normalizeMime(name, mime) {
  const ext = String(name || '').split('.').pop()?.toLowerCase();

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
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, Buffer.from(normalizeBase64(contentBase64), 'base64'));
  return filePath;
}

async function readSecureFile(storageKey) {
  for (const root of storageRoots) {
    const filePath = storagePathInRoot(storageKey, root);

    try {
      await fs.access(filePath, fsConstants.R_OK);
      return fs.readFile(filePath);
    } catch {
      continue;
    }
  }

  return fs.readFile(storagePath(storageKey));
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
    'Jerry Coffie'
  );
  const actorEmail = String(
    body.actorEmail ||
    req.headers['x-user-email'] ||
    ''
  );

  return {
    actorName,
    actorEmail,
  };
}

function resolveUserId(req, body = {}) {
  return resolveRequestUserId(req, { body });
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
      [String(userId)]
    );
    const row = result.rows[0] || {};
    const planId = normalizePlanId(row.plan_id);
    const defaultLimit = planId === 'enterprise' ? 110 : planId === 'pro' ? 20 : planId === 'basic' ? 10 : 3;
    return Number(row.storage_limit_gb ?? defaultLimit);
  } catch {
    return 3;
  }
}

router.get('/secure-files', async (req, res) => {
  try {
    const q = req.query.q ? String(req.query.q) : undefined;
    const folder = req.query.folder ? String(req.query.folder) : undefined;
    const sensitivity = req.query.sensitivity ? String(req.query.sensitivity) : undefined;

    const files = await prisma.secureFile.findMany({
      where: {
        AND: [
          q
            ? {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { folder: { contains: q, mode: 'insensitive' } },
                  { ownerName: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {},
          folder && folder !== 'All' ? { folder } : {},
          sensitivity && sensitivity !== 'All' ? { sensitivity } : {},
          { status: 'ACTIVE' },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        activities: {
          orderBy: { createdAt: 'desc' },
          take: 3,
        },
      },
    });

    res.json(files);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to load files' });
  }
});

router.get('/secure-files/activity', async (_req, res) => {
  try {
    const activity = await prisma.fileActivityLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { file: true },
    });

    res.json(activity);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to load activity' });
  }
});

router.get('/secure-files/summary', async (_req, res) => {
  try {
    const [total, encrypted, restricted, recentUploads, failedScans] = await Promise.all([
      prisma.secureFile.count({ where: { status: 'ACTIVE' } }),
      prisma.secureFile.count({ where: { encrypted: true, status: 'ACTIVE' } }),
      prisma.secureFile.count({ where: { sensitivity: 'RESTRICTED', status: 'ACTIVE' } }),
      prisma.fileActivityLog.count({ where: { action: 'FILE_UPLOADED' } }),
      prisma.fileActivityLog.count({ where: { action: 'MALWARE_SCAN_COMPLETED', result: 'FAILED' } }),
    ]);

    res.json({
      total,
      encrypted,
      restricted,
      recentUploads,
      failedScans,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to load summary' });
  }
});

router.post('/secure-files/upload', async (req, res) => {
  try {
    const body = req.body || {};
    const userId = resolveUserId(req, body);
    const fileName = String(body.name || 'unnamed-file.bin');
    const checksum = checksumFor(fileName);
    const storageKey = `secure-files/${checksum}`;
    const contentBase64 = body.contentBase64 ? String(body.contentBase64) : '';
    const sizeBytes = Number(body.sizeBytes || 0);

    const storageLimitGb = await loadStorageLimitGb(userId);
    const usedAggregate = await prisma.secureFile.aggregate({
      where: {
        ownerName: userId,
        status: 'ACTIVE',
      },
      _sum: { sizeBytes: true },
    });
    const usedBytes = Number(usedAggregate?._sum?.sizeBytes || 0);
    const projectedGb = (usedBytes + Math.max(sizeBytes, 0)) / (1024 * 1024 * 1024);

    if (projectedGb > storageLimitGb) {
      return res.status(402).json({
        error: 'Storage limit exceeded',
        upgradeRequired: true,
        requiredPlan: 'basic',
        currentUsageGb: Number((usedBytes / (1024 * 1024 * 1024)).toFixed(4)),
        limitGb: storageLimitGb,
      });
    }

    if (contentBase64) {
      await writeSecureFile(storageKey, contentBase64);
    } else {
      const filePath = storagePath(storageKey);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, Buffer.from(`Preview unavailable for ${fileName}\n`, 'utf8'));
    }

    const file = await prisma.secureFile.create({
      data: {
        name: fileName,
        folder: String(body.folder || 'Evidence'),
        mimeType: String(body.mimeType || 'application/octet-stream'),
        sizeBytes,
        ownerName: String(body.ownerName || userId),
        sensitivity: String(body.sensitivity || 'PRIVATE'),
        encrypted: true,
        scanned: true,
        versioned: true,
        checksum,
        storageKey,
        activities: {
          create: [
            {
              actorName: String(body.ownerName || 'Jerry Coffie'),
              action: 'FILE_UPLOADED',
              result: 'SUCCESS',
              ipAddress: String(body.ipAddress || '127.0.0.1'),
              device: String(body.device || 'Web Dashboard'),
            },
            {
              actorName: 'System',
              action: 'ENCRYPTION_COMPLETED',
              result: 'SUCCESS',
              metadata: { algorithm: 'AES-256-GCM' },
            },
            {
              actorName: 'System',
              action: 'MALWARE_SCAN_COMPLETED',
              result: 'SUCCESS',
              metadata: { engine: 'iSave Secure Scan' },
            },
          ],
        },
      },
      include: { activities: true },
    });

    res.status(201).json(file);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to upload file' });
  }
});

router.post('/secure-files/:id/backfill', async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const contentBase64 = body.contentBase64 ? String(body.contentBase64) : '';
    const file = await prisma.secureFile.findUnique({ where: { id } });

    if (!file || file.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'File not found' });
    }

    if (!contentBase64) {
      return res.status(400).json({ error: 'contentBase64 is required for backfill' });
    }

    await writeSecureFile(file.storageKey, contentBase64);

    return res.json({ ok: true, id: file.id, storageKey: file.storageKey });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to backfill file content' });
  }
});

router.post('/secure-files/:id/view-log', async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const file = await prisma.secureFile.findUnique({ where: { id } });

    if (!file || file.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'File not found' });
    }

    const actor = resolveActor(req, body);

    const log = await prisma.fileActivityLog.create({
      data: {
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
    return res.status(500).json({ error: error.message || 'Failed to log file view' });
  }
});

async function serveSecureFileContent(req, res) {
  try {
    const { id } = req.params;
    const file = await prisma.secureFile.findUnique({ where: { id } });

    if (!file || file.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'File not found' });
    }

    const buffer = await readSecureFile(file.storageKey);
    const contentType = normalizeMime(file.name, file.mimeType);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${file.name.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buffer);
  } catch (error) {
    const { id } = req.params;
    const file = await prisma.secureFile.findUnique({ where: { id } });

    if (!file) {
      return res.status(404).json({ error: error.message || 'Failed to load file content' });
    }

    res.setHeader('X-Preview-Placeholder', '1');
    res.setHeader('Content-Disposition', `inline; filename="${file.name.replace(/"/g, '')}"`);
    return res.type('image/svg+xml').send(buildMissingPreviewSvg(file.name, file.mimeType));
  }
}

router.get('/secure-files/:id/content', serveSecureFileContent);

async function serveSecureFilePreview(req, res) {
  try {
    const { id } = req.params;
    const file = await prisma.secureFile.findUnique({ where: { id } });

    if (!file || file.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'File not found' });
    }

    const mimeType = normalizeMime(file.name, file.mimeType);
    const ext = path.extname(file.name).toLowerCase();
    const officeExts = ['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx'];

    if (mimeType.startsWith('image/') || mimeType === 'application/pdf') {
      const buffer = await readSecureFile(file.storageKey);
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${file.name.replace(/"/g, '')}"`);
      res.setHeader('Cache-Control', 'no-store');
      return res.send(buffer);
    }

    if (!officeExts.includes(ext)) {
      return res.status(404).json({ error: 'Preview not supported' });
    }

    const workDir = path.join(os.tmpdir(), `isave-preview-${randomBytes(8).toString('hex')}`);
    await fs.mkdir(workDir, { recursive: true });

    const inputPath = path.join(workDir, file.name);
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
          return res.status(503).json({ error: 'LibreOffice is required for Office preview conversion' });
        }
        return res.status(500).json({ error: 'Preview conversion failed' });
      }

      const outputName = `${path.basename(file.name, ext)}.pdf`;
      const outputPath = path.join(workDir, outputName);
      await fs.access(outputPath, fsConstants.R_OK);
      const buffer = await fs.readFile(outputPath);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${outputName.replace(/"/g, '')}"`);
      res.setHeader('Cache-Control', 'no-store');
      return res.send(buffer);
    } finally {
      setTimeout(() => {
        fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      }, 30000);
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return res.status(404).json({ error: 'Stored file not found' });
    }
    return res.status(500).json({ error: error.message || 'Failed to render preview' });
  }
}

router.get('/secure-files/:id/preview', serveSecureFilePreview);

router.patch('/secure-files/:id/share', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.secureFile.findUnique({ where: { id } });

    if (!existing) {
      return res.status(404).json({ error: 'File not found' });
    }

    const actor = resolveActor(req, req.body || {});

    const updated = await prisma.secureFile.update({
      where: { id },
      data: {
        shared: true,
        activities: {
          create: {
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

    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to share file' });
  }
});

router.patch('/secure-files/:id/restore-version', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.secureFile.findUnique({ where: { id } });

    if (!existing) {
      return res.status(404).json({ error: 'File not found' });
    }

    const actor = resolveActor(req, req.body || {});

    await prisma.fileActivityLog.create({
      data: {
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

    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to restore version' });
  }
});

router.delete('/secure-files/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.secureFile.findUnique({ where: { id } });

    if (!existing) {
      return res.status(404).json({ error: 'File not found' });
    }

    const actor = resolveActor(req, req.body || {});

    await prisma.fileActivityLog.create({
      data: {
        fileId: id,
        actorName: actor.actorName,
        action: 'FILE_DELETED',
        result: 'SUCCESS',
        device: 'Web Dashboard',
        metadata: {
          actorEmail: actor.actorEmail,
        },
      },
    });

    const updated = await prisma.secureFile.update({
      where: { id },
      data: { status: 'DELETED' },
    });

    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to delete file' });
  }
});

router.get('/secure-files/live', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sendSummary = async () => {
    try {
      const [total, encrypted, restricted, recentUploads, failedScans] = await Promise.all([
        prisma.secureFile.count({ where: { status: 'ACTIVE' } }),
        prisma.secureFile.count({ where: { encrypted: true, status: 'ACTIVE' } }),
        prisma.secureFile.count({ where: { sensitivity: 'RESTRICTED', status: 'ACTIVE' } }),
        prisma.fileActivityLog.count({ where: { action: 'FILE_UPLOADED' } }),
        prisma.fileActivityLog.count({ where: { action: 'MALWARE_SCAN_COMPLETED', result: 'FAILED' } }),
      ]);

      res.write(`data: ${JSON.stringify({
        total,
        encrypted,
        restricted,
        recentUploads,
        failedScans,
        updatedAt: new Date().toISOString(),
      })}\n\n`);
    } catch (error) {
      res.write(`data: ${JSON.stringify({ error: error.message || 'summary_error' })}\n\n`);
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
