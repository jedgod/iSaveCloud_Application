import { PrismaClient } from '@prisma/client';
import { generateDeviceId } from '../src/utils/deviceId';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  console.log('Seeding database...');

  const hashedPassword = await bcrypt.hash('password123', 10);

  const user = await prisma.user.upsert({
    where: { email: 'ipmcbit@gmail.com' },
    update: {},
    create: {
      name: 'IPMCBIT Admin',
      email: 'ipmcbit@gmail.com',
      passwordHash: hashedPassword,
    },
  });

  const sampleDevices = [
    {
      name: "Mom's iPhone 14",
      brand: 'Apple',
      model: 'iPhone 14',
      os: 'iOS 17.5.1',
    },
    {
      name: "John's Samsung S23",
      brand: 'Samsung',
      model: 'Galaxy S23',
      os: 'Android 14',
    },
    {
      name: 'Work Laptop',
      brand: 'Dell',
      model: 'XPS 15',
      os: 'Windows 11',
    },
  ];

  for (const dev of sampleDevices) {
    const deviceId = generateDeviceId();
    await prisma.device.create({
      data: {
        deviceId,
        userId: user.id,
        name: dev.name,
        brand: dev.brand,
        model: dev.model,
        os: dev.os,
        health: Math.floor(Math.random() * 20) + 80,
        storageUsed: Math.floor(Math.random() * 100) + 30,
        storageTotal: 128,
      },
    });
  }

  console.log('Database seeded successfully with demo user and devices!');
  console.log('Email: ipmcbit@gmail.com');
  console.log('Password: password123');
}

main()
  .catch(error => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
