const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { createHash, randomBytes } = require('crypto');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();
router.use('/secure-sharing', requireAuth);
function ownerId(req) { return String(req.user?.id || req.user?.user_id || ''); }

function resolveWebBaseUrl() {
  const configured =
    process.env.PUBLIC_WEB_URL ||
    process.env.WEB_URL ||
    process.env.NEXT_PUBLIC_WEB_URL ||
    '';

  const normalized = String(configured || '').trim().replace(/\/$/, '');
  if (!normalized) {
    return 'http://localhost:3800';
  }

  if (/^https?:\/\/localhost:3000(?:$|\/)/i.test(normalized)) {
    return normalized.replace('localhost:3000', 'localhost:3800');
  }

  return normalized;
}

function code() {
  return `SHR-${randomBytes(5).toString('hex').toUpperCase()}`;
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function markExpiredShares() {
  await prisma.secureShare.updateMany({
    where: {
      status: 'ACTIVE',
      expiresAt: { lt: new Date() },
    },
    data: { status: 'EXPIRED' },
  });
}

router.get('/secure-sharing', async (req, res) => {
  try {
    await markExpiredShares();

    const shares = await prisma.secureShare.findMany({
      where: { createdById: ownerId(req) },
      orderBy: { createdAt: 'desc' },
      include: {
        events: {
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
      },
    });

    res.json(shares);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to load shares' });
  }
});

router.post('/secure-sharing', async (req, res) => {
  try {
    const body = req.body || {};

    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + Number(body.expiresInHours ?? 48));

    const passcode = body.passcode || randomBytes(3).toString('hex').toUpperCase();
    const userId = ownerId(req);

    const share = await prisma.secureShare.create({
      data: {
        shareCode: code(),
        resourceName: String(body.resourceName || 'Evidence folder'),
        resourceType: String(body.resourceType || 'Evidence folder'),
        recipientEmail: String(body.recipientEmail || ''),
        accessPolicy: String(body.accessPolicy || 'View only + watermark'),
        expiresAt,
        passcodeHash: hash(passcode),
        otpRequired: Boolean(body.otpRequired),
        watermark: Boolean(body.watermark ?? true),
        downloadAllowed: Boolean(body.downloadAllowed),
        createdById: userId,
        events: {
          create: {
            action: 'SHARE_CREATED',
            result: 'SUCCESS',
            metadata: {
              recipientEmail: body.recipientEmail,
              accessPolicy: body.accessPolicy,
            },
          },
        },
      },
    });

    res.status(201).json({
      ...share,
      oneTimePasscode: passcode,
      secureUrl: `${resolveWebBaseUrl()}/share/${share.shareCode}`,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to create share' });
  }
});

router.patch('/secure-sharing/:id/revoke', async (req, res) => {
  try {
    const { id } = req.params;

    const share = await prisma.secureShare.findFirst({ where: { id, createdById: ownerId(req) } });
    if (!share) {
      return res.status(404).json({ error: 'Share not found' });
    }

    const updated = await prisma.secureShare.update({
      where: { id },
      data: {
        status: 'REVOKED',
        events: {
          create: {
            action: 'SHARE_REVOKED',
            result: 'SUCCESS',
          },
        },
      },
    });

    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to revoke share' });
  }
});

router.patch('/secure-sharing/:id/extend', async (req, res) => {
  try {
    const { id } = req.params;
    const hours = Number(req.body?.hours ?? 48);
    if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
      return res.status(400).json({ error: 'hours must be between 1 and 720' });
    }

    const share = await prisma.secureShare.findFirst({ where: { id, createdById: ownerId(req) } });
    if (!share) {
      return res.status(404).json({ error: 'Share not found' });
    }
    if (String(share.status).toUpperCase() === 'REVOKED') {
      return res.status(409).json({ error: 'A revoked share cannot be extended' });
    }

    const expiresAt = new Date(share.expiresAt);
    expiresAt.setHours(expiresAt.getHours() + hours);

    const updated = await prisma.secureShare.update({
      where: { id },
      data: {
        expiresAt,
        status: 'ACTIVE',
        events: {
          create: {
            action: 'SHARE_EXTENDED',
            result: 'SUCCESS',
            metadata: { hours },
          },
        },
      },
    });

    return res.json(updated);
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to extend share' });
  }
});

router.get('/secure-sharing/live', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sendSummary = async () => {
    try {
      await markExpiredShares();
      const [active, expired, revoked, total] = await Promise.all([
        prisma.secureShare.count({ where: { status: 'ACTIVE', createdById: ownerId(req) } }),
        prisma.secureShare.count({ where: { status: 'EXPIRED', createdById: ownerId(req) } }),
        prisma.secureShare.count({ where: { status: 'REVOKED', createdById: ownerId(req) } }),
        prisma.secureShare.count({ where: { createdById: ownerId(req) } }),
      ]);

      const payload = {
        active,
        expired,
        revoked,
        total,
        updatedAt: new Date().toISOString(),
      };

      res.write(`data: ${JSON.stringify(payload)}\n\n`);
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
