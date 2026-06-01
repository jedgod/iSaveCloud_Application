import { Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { sendPushNotification } from '../config/firebase';
import { AuthenticatedRequest } from '../middleware/auth.middleware';

const prisma = new PrismaClient();

const pushSchema = z.object({
  token: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  type: z.string().optional(),
});

export async function listNotifications(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.user?.id) {
    res.status(401).json({ success: false, message: 'Unauthorized' });
    return;
  }

  const notifications = await prisma.notification.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ success: true, count: notifications.length, notifications });
}

export async function sendTestNotification(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.user?.id) {
    res.status(401).json({ success: false, message: 'Unauthorized' });
    return;
  }

  const parsed = pushSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, errors: parsed.error.flatten() });
    return;
  }

  const { token, title, body, type } = parsed.data;
  const sent = await sendPushNotification(token, title, body);

  const notification = await prisma.notification.create({
    data: {
      userId: req.user.id,
      title,
      message: body,
      type: type ?? 'info',
    },
  });

  res.json({ success: true, sent, notification });
}

export async function markNotificationRead(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (!req.user?.id) {
    res.status(401).json({ success: false, message: 'Unauthorized' });
    return;
  }

  const { id } = req.params;
  const notification = await prisma.notification.findFirst({
    where: {
      id,
      userId: req.user.id,
    },
  });

  if (!notification) {
    res.status(404).json({ success: false, message: 'Notification not found' });
    return;
  }

  const updated = await prisma.notification.update({
    where: { id: notification.id },
    data: { read: true },
  });

  res.json({ success: true, notification: updated });
}
