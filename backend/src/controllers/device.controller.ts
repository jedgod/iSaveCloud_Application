import { Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { generateDeviceId } from '../utils/deviceId';
import { sendPushNotification } from '../config/firebase';
import { AuthRequest } from '../middleware/auth.middleware';

const prisma = new PrismaClient();

export const registerDevice = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { name, brand, model, os } = req.body;
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const deviceId = generateDeviceId();

    const device = await prisma.device.create({
      data: {
        deviceId,
        userId,
        name: name || 'My New Device',
        brand: brand || 'Unknown',
        model: model || 'Unknown',
        os: os || 'Unknown',
        health: 100,
        storageTotal: 128,
      },
    });

    if (req.user?.fcmToken) {
      await sendPushNotification(
        req.user.fcmToken,
        'Device Registered',
        `${device.name} has been successfully added to your account.`,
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
  } catch (error: any) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Failed to register device' });
  }
};

export const getMyDevices = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const devices = await prisma.device.findMany({
      where: { userId: req.user.id },
      include: {
        activityLogs: {
          orderBy: { timestamp: 'desc' },
          take: 10,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ success: true, devices });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to fetch devices' });
  }
};

export const lockDevice = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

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
        deviceId: existing.id,
        event: locked ? 'Device locked remotely' : 'Device unlocked remotely',
        type: 'warning',
      },
    });

    res.json({ success: true, locked: device.locked });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to lock device' });
  }
};

export const selectiveWipe = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const { deviceId } = req.params;

    const existing = await prisma.device.findFirst({ where: { deviceId, userId: req.user.id } });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Device not found' });
      return;
    }

    await prisma.activityLog.create({
      data: {
        deviceId: existing.id,
        event: 'Selective wipe command initiated by user',
        type: 'warning',
      },
    });

    if (req.user?.fcmToken) {
      await sendPushNotification(req.user.fcmToken, 'Selective Wipe Started', 'Your device is being selectively wiped.');
    }

    res.json({
      success: true,
      message: 'Selective wipe command sent to device',
    });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to initiate wipe' });
  }
};

export const getDeviceLogs = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const { deviceId } = req.params;
    const existing = await prisma.device.findFirst({ where: { deviceId, userId: req.user.id } });

    if (!existing) {
      res.status(404).json({ success: false, message: 'Device not found' });
      return;
    }

    const logs = await prisma.activityLog.findMany({
      where: { deviceId: existing.id },
      orderBy: { timestamp: 'desc' },
      take: 30,
    });

    res.json({ success: true, logs });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to fetch logs' });
  }
};
