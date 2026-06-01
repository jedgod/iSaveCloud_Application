"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const client_1 = require("@prisma/client");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const deviceId_1 = require("../src/utils/deviceId");
const prisma = new client_1.PrismaClient();
async function main() {
    const passwordHash = await bcryptjs_1.default.hash('Admin#12345', 10);
    const user = await prisma.user.upsert({
        where: { email: 'ipmcbit@gmail.com' },
        update: { name: 'IPMCBIT Admin' },
        create: {
            name: 'IPMCBIT Admin',
            email: 'ipmcbit@gmail.com',
            passwordHash,
        },
    });
    const devices = [
        {
            name: "Mom's iPhone 14",
            brand: 'Apple',
            model: 'iPhone 14',
            os: 'iOS 17.5.1',
            health: 98,
            storageUsed: 45,
            storageTotal: 128,
            location: 'Cebu City',
            latitude: 10.3157,
            longitude: 123.8854,
            status: 'Healthy',
        },
        {
            name: "John's Samsung S23",
            brand: 'Samsung',
            model: 'Galaxy S23',
            os: 'Android 14',
            health: 76,
            storageUsed: 89,
            storageTotal: 256,
            location: 'Manila',
            latitude: 14.5995,
            longitude: 120.9842,
            status: 'Warning',
        },
        {
            name: 'Work Laptop',
            brand: 'Dell',
            model: 'XPS 15',
            os: 'Windows 11',
            health: 95,
            storageUsed: 234,
            storageTotal: 512,
            location: 'Home',
            latitude: 10.2941,
            longitude: 123.8724,
            status: 'Healthy',
            locked: true,
        },
    ];
    for (const item of devices) {
        await prisma.device.create({
            data: {
                deviceId: (0, deviceId_1.generateDeviceId)(),
                userId: user.id,
                ...item,
            },
        });
    }
    console.log('Database seeded successfully');
}
main()
    .catch(error => {
    console.error(error);
    process.exit(1);
})
    .finally(async () => {
    await prisma.$disconnect();
});
//# sourceMappingURL=seed.js.map