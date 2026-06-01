import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash('ChangeMe123!', 12);
  await prisma.user.upsert({
    where: { email: 'admin@isavecloud.local' },
    update: {},
    create: {
      email: 'admin@isavecloud.local',
      name: 'iSaveCloud Admin',
      role: 'ADMIN',
      passwordHash,
    },
  });
  console.log('Seeded admin@isavecloud.local / ChangeMe123!');
}

main().finally(() => prisma.$disconnect());
