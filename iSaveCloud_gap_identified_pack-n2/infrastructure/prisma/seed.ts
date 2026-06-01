import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash('Password123!', 12);

  const user = await prisma.user.upsert({
    where: { email: 'user@isavecloud.test' },
    update: {},
    create: {
      email: 'user@isavecloud.test',
      fullName: 'Demo User',
      passwordHash,
      role: 'USER',
      subscription: { create: { plan: 'PLUS', status: 'ACTIVE' } }
    }
  });

  await prisma.user.upsert({
    where: { email: 'admin@isavecloud.test' },
    update: {},
    create: {
      email: 'admin@isavecloud.test',
      fullName: 'Admin User',
      passwordHash,
      role: 'ADMIN',
      subscription: { create: { plan: 'BUSINESS', status: 'ACTIVE' } }
    }
  });

  const device = await prisma.device.create({
    data: {
      userId: user.id,
      nickname: 'Jerry iPhone 15 Pro',
      manufacturer: 'Apple',
      model: 'iPhone 15 Pro',
      color: 'Natural Titanium',
      platform: 'IOS',
      status: 'SAFE',
      identifiers: {
        create: [
          { type: 'SERIAL', ciphertext: 'encrypted-demo-serial', iv: 'demo-iv', authTag: 'demo-tag', last4: '9X2A' },
          { type: 'IMEI', ciphertext: 'encrypted-demo-imei', iv: 'demo-iv', authTag: 'demo-tag', last4: '4312' }
        ]
      },
      locations: {
        create: [{ latitude: 38.9897, longitude: -76.9378, accuracyM: 25, source: 'seed' }]
      }
    }
  });

  const theftCase = await prisma.theftCase.create({
    data: {
      deviceId: device.id,
      status: 'OPEN',
      summary: 'Demo stolen-device readiness case.',
      evidence: {
        create: [
          { title: 'Device registered', details: 'Identity records stored securely.', actor: 'system' },
          { title: 'Last known location saved', details: 'Seed location added for dashboard preview.', actor: 'system' }
        ]
      }
    }
  });

  await prisma.recoveryReport.create({
    data: {
      deviceId: device.id,
      reportType: 'POLICE',
      title: 'Demo Recovery Report',
      body: `Device: ${device.nickname}\nCase: ${theftCase.id}\nIdentifiers are stored encrypted and can be revealed only after security verification.`
    }
  });
}

main().finally(async () => prisma.$disconnect());
