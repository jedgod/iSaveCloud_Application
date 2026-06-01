"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.markNotificationRead = exports.sendTestNotification = exports.listNotifications = void 0;
const client_1 = require("@prisma/client");
const zod_1 = require("zod");
const firebase_1 = require("../config/firebase");
const prisma = new client_1.PrismaClient();
const pushSchema = zod_1.z.object({
    token: zod_1.z.string().min(1),
    title: zod_1.z.string().min(1),
    body: zod_1.z.string().min(1),
    type: zod_1.z.string().optional(),
});
async function listNotifications(req, res) {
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
exports.listNotifications = listNotifications;
async function sendTestNotification(req, res) {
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
    const sent = await (0, firebase_1.sendPushNotification)(token, title, body);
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
exports.sendTestNotification = sendTestNotification;
async function markNotificationRead(req, res) {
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
exports.markNotificationRead = markNotificationRead;
//# sourceMappingURL=notification.controller.js.map