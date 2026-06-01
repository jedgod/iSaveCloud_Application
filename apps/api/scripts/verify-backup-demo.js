const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

(async () => {
  const userId = 'local-user';
  const backups = await prisma.deviceBackup.findMany({
    where: { userId },
    select: { id: true, status: true, backupType: true, deviceId: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });

  const jobs = await prisma.backupJob.findMany({
    where: { userId },
    select: { id: true, status: true, progress: true, backupType: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });

  console.log(JSON.stringify({ backups, jobs }, null, 2));
})()
  .catch(async (error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
