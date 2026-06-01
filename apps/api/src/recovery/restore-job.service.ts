import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { StartRestoreDto } from "./dto/start-restore.dto";

@Injectable()
export class RestoreJobService {
  constructor(private readonly prisma: PrismaService) {}

  async startRestore(userId: string, dto: StartRestoreDto) {
    const backup = await this.prisma.deviceBackup.findFirst({
      where: {
        id: dto.backupId,
        userId,
        deviceId: dto.sourceDeviceId,
      },
    });

    if (!backup) throw new NotFoundException("Backup not found");

    const target = await this.prisma.device.findFirst({
      where: {
        id: dto.targetDeviceId,
        userId,
      },
    });

    if (!target) throw new NotFoundException("Target device not found");

    return this.prisma.restoreJob.create({
      data: {
        userId,
        backupId: dto.backupId,
        sourceDeviceId: dto.sourceDeviceId,
        targetDeviceId: dto.targetDeviceId,
        status: "QUEUED",
        progress: 0,
      },
    });
  }

  list(userId: string) {
    return this.prisma.restoreJob.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
  }

  async get(userId: string, restoreJobId: string) {
    const job = await this.prisma.restoreJob.findFirst({
      where: { id: restoreJobId, userId },
    });

    if (!job) throw new NotFoundException("Restore job not found");

    return job;
  }
}
