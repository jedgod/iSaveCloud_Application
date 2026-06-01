"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateDeviceLocation = exports.selectiveWipeDevice = exports.lockDevice = exports.registerDevice = exports.listDevices = void 0;
const client_1 = require("@prisma/client");
const zod_1 = require("zod");
const deviceId_1 = require("../utils/deviceId");
const prisma = new client_1.PrismaClient();
const registerDeviceSchema = zod_1.z.object({
    name: zod_1.z.string().min(1),
    brand: zod_1.z.string().optional(),
    model: zod_1.z.string().optional(),
    os: zod_1.z.string().optional(),
    imei: zod_1.z.string().optional(),
    serial: zod_1.z.string().optional(),
    location: zod_1.z.string().optional(),
    latitude: zod_1.z.number().optional(),
    longitude: zod_1.z.number().optional(),
});
const lockDeviceSchema = zod_1.z.object({
    locked: zod_1.z.boolean(),
});
async function listDevices(req, res) {
    if (!req.user?.id) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
    }
    const devices = await prisma.device.findMany({
        where: { userId: req.user.id },
        orderBy: { createdAt: 'desc' },
        include: {
            activityLogs: {
                orderBy: { timestamp: 'desc' },
                take: 10,
            },
        },
    });
    res.json({ success: true, count: devices.length, devices });
}
exports.listDevices = listDevices;
async function registerDevice(req, res) {
    if (!req.user?.id) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
    }
    const parsed = registerDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ success: false, errors: parsed.error.flatten() });
        return;
    }
    const device = await prisma.device.create({
        data: {
            deviceId: (0, deviceId_1.generateDeviceId)(),
            userId: req.user.id,
            ...parsed.data,
            health: 100,
            status: 'Healthy',
        },
    });
    await prisma.activityLog.create({
        data: {
            deviceId: device.id,
            event: 'Device registered',
            type: 'success',
        },
    });
    res.status(201).json({ success: true, deviceId: device.deviceId, device });
}
exports.registerDevice = registerDevice;
async function lockDevice(req, res) {
    if (!req.user?.id) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
    }
    const parsed = lockDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ success: false, errors: parsed.error.flatten() });
        return;
    }
    const { deviceId } = req.params;
    const existing = await prisma.device.findFirst({ where: { deviceId, userId: req.user.id } });
    if (!existing) {
        res.status(404).json({ success: false, message: 'Device not found' });
        return;
    }
    const device = await prisma.device.update({
        where: { id: existing.id },
        data: { locked: parsed.data.locked, lastSeen: new Date() },
    });
    await prisma.activityLog.create({
        data: {
            deviceId: device.id,
            event: parsed.data.locked ? 'Locked remotely' : 'Unlocked remotely',
            type: 'warning',
        },
    });
    res.json({ success: true, device });
}
exports.lockDevice = lockDevice;
async function selectiveWipeDevice(req, res) {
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
    const device = await prisma.device.update({
        where: { id: existing.id },
        data: {
            storageUsed: 0,
            status: 'Healthy',
            lastSeen: new Date(),
        },
    });
    await prisma.activityLog.create({
        data: {
            deviceId: device.id,
            event: 'Selective wipe initiated',
            type: 'warning',
        },
    });
    res.json({ success: true, device });
}
exports.selectiveWipeDevice = selectiveWipeDevice;
async function updateDeviceLocation(req, res) {
    if (!req.user?.id) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
    }
    const schema = zod_1.z.object({
        location: zod_1.z.string().optional(),
        latitude: zod_1.z.number(),
        longitude: zod_1.z.number(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ success: false, errors: parsed.error.flatten() });
        return;
    }
    const { deviceId } = req.params;
    const existing = await prisma.device.findFirst({ where: { deviceId, userId: req.user.id } });
    if (!existing) {
        res.status(404).json({ success: false, message: 'Device not found' });
        return;
    }
    const device = await prisma.device.update({
        where: { id: existing.id },
        data: {
            ...parsed.data,
            lastSeen: new Date(),
            status: 'Healthy',
        },
    });
    await prisma.activityLog.create({
        data: {
            deviceId: device.id,
            event: 'Device location updated',
            type: 'location',
        },
    });
    res.json({ success: true, device });
}
exports.updateDeviceLocation = updateDeviceLocation;
//# sourceMappingURL=device.controller.js.map