import express, { Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import { generateDeviceId } from '../utils/deviceId';
import { sendPushNotification } from '../config/firebase';

const router = express.Router();
const prisma = new PrismaClient();

router.post('/register', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { name, brand, model, os } = req.body;
    const userId = req.user.id;

    const deviceId = generateDeviceId();

    const device = await prisma.device.create({
      data: {
        deviceId,
        userId,
        name: name || 'My Device',
        brand,
        model,
        os: os || 'Unknown',
        health: 100,
        storageTotal: 128,
      },
    });

    if (req.user.fcmToken) {
      await sendPushNotification(
        req.user.fcmToken,
        'Device Registered Successfully',
        `${device.name} has been added to your iSaveCloud account.`,
      );
    }

    res.status(201).json({
      success: true,
      message: 'Device registered successfully',
      device: {
        deviceId: device.deviceId,
        name: device.name,
        health: device.health,
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Registration failed' });
  }
});

router.get('/my-devices', authenticateToken, async (req: AuthRequest, res: Response) => {
  const devices = await prisma.device.findMany({
    where: { userId: req.user.id },
    include: {
      activityLogs: {
        orderBy: { timestamp: 'desc' },
        take: 8,
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ success: true, devices });
});

router.post('/:deviceId/lock', authenticateToken, async (req: AuthRequest, res: Response) => {
  const { deviceId } = req.params;
  const { locked } = req.body;

  const existing = await prisma.device.findFirst({ where: { deviceId, userId: req.user.id } });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Device not found' });
    return;
  }

  const device = await prisma.device.update({
    where: { id: existing.id },
    data: { locked: Boolean(locked) },
  });

  await prisma.activityLog.create({
    data: {
      deviceId: device.id,
      event: locked ? 'Device was locked remotely' : 'Device was unlocked remotely',
      type: 'warning',
    },
  });

  res.json({ success: true, locked: device.locked });
});

router.post('/:deviceId/wipe', authenticateToken, async (req: AuthRequest, res: Response) => {
  const { deviceId } = req.params;

  const existing = await prisma.device.findFirst({ where: { deviceId, userId: req.user.id } });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Device not found' });
    return;
  }

  await prisma.activityLog.create({
    data: {
      deviceId: existing.id,
      event: 'Selective wipe command initiated',
      type: 'warning',
    },
  });

  res.json({
    success: true,
    message: 'Selective wipe command sent to device',
  });
});

router.get('/:deviceId/logs', authenticateToken, async (req: AuthRequest, res: Response) => {
  const { deviceId } = req.params;

  const existing = await prisma.device.findFirst({ where: { deviceId, userId: req.user.id } });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Device not found' });
    return;
  }

  const logs = await prisma.activityLog.findMany({
    where: { deviceId: existing.id },
    orderBy: { timestamp: 'desc' },
    take: 20,
  });

  res.json({ success: true, logs });
});

export default router;
