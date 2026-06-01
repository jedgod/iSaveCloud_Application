import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { TransferBackupDto } from "./dto/transfer-backup.dto";

@Injectable()
export class BackupTransferService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureBackupSnapshot(userId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, userId } });
    if (!device) {
      throw new NotFoundException("Device not found");
    }

    const existing = await this.prisma.deviceBackup.findFirst({
      where: { userId, deviceId, backupType: "RECOVERY" },
      orderBy: { createdAt: "desc" },
    });

    if (existing) {
      return existing;
    }

    return this.prisma.deviceBackup.create({
      data: {
        userId,
        deviceId,
        backupType: "RECOVERY",
        fileUrl: `/recovery/backups/${deviceId}.json`,
        sizeBytes: BigInt(Math.max(128 * 1024, Math.round(device.storageTotalGb * 1024 * 1024 * 0.04))),
        encrypted: true,
        checksum: `sha256-${device.id.slice(0, 8)}-${device.storageTotalGb}-${device.storageUsedGb}`,
      },
    });
  }

  async transferBackup(userId: string, dto: TransferBackupDto) {
    const backup = await this.prisma.deviceBackup.findFirst({
      where: { id: dto.backupId, userId, deviceId: dto.sourceDeviceId },
    });

    if (!backup) {
      throw new NotFoundException("Backup not found");
    }

    const transfer = await this.prisma.backupTransfer.create({
      data: {
        userId,
        sourceDeviceId: dto.sourceDeviceId,
        targetDeviceId: dto.targetDeviceId,
        backupId: backup.id,
        status: "QUEUED",
      },
    });

    return transfer;
  }

  async completeTransfer(transferId: string) {
    return this.prisma.backupTransfer.update({
      where: { id: transferId },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
      },
    });
  }
}
