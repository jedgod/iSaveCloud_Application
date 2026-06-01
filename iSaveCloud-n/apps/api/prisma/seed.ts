import { PrismaClient, UserRole, DevicePlatform, DeviceStatus, IdentifierType } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash('Password123!', 12);
  const admin = await prisma.user.upsert({
    where: { email: 'admin@isavecloud.dev' },
    update: {},
    create: {
      email: 'admin@isavecloud.dev',
      fullName: 'iSave Admin',
      role: UserRole.ADMIN,
      passwordHash,
      subscription: { create: { plan: 'BUSINESS', status: 'ACTIVE' } }
    }
  });

  const user = await prisma.user.upsert({
    where: { email: 'demo@isavecloud.dev' },
    update: {},
    create: {
      email: 'demo@isavecloud.dev',
      fullName: 'Demo User',
      passwordHash,
      subscription: { create: { plan: 'PLUS', status: 'ACTIVE' } }
    }
  });

  const device = await prisma.device.create({
    data: {
      userId: user.id,
      nickname: 'Jerry iPhone',
      manufacturer: 'Apple',
      model: 'iPhone 15 Pro',
      color: 'Blue Titanium',
      platform: DevicePlatform.IOS,
      status: DeviceStatus.SAFE,
      identifiers: {
        create: [{ type: IdentifierType.SERIAL, ciphertext: 'demo-ciphertext', iv: 'demo-iv', authTag: 'demo-tag', last4: '1234' }]
      },
      locations: { create: [{ latitude: 38.9784, longitude: -76.4922, accuracyM: 15 }] }
    }
  });

  await prisma.auditLog.create({ data: { userId: admin.id, action: 'SEED_DATABASE', entity: 'System', metadata: { deviceId: device.id } } });
}

main().finally(async () => prisma.$disconnect());
