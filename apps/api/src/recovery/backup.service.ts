import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BackupService {
  constructor(private readonly prisma: PrismaService) {}

  listBackups(userId: string, deviceId: string) {
    return this.prisma.deviceBackup.findMany({
      where: { userId, deviceId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
