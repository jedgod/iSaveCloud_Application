import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  SecureFreezeDto,
  TransferBackupDto,
  UpdateMoreSettingsDto,
  WipeDeviceDto,
} from './dto/more-actions.dto';

@Injectable()
export class DeviceMoreService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireDevice(userId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
    });

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    return device;
  }

  async details(userId: string, deviceId: string) {
    await this.requireDevice(userId, deviceId);
    return this.prisma.device.findFirst({
      where: { id: deviceId, userId },
      include: {
        commands: { orderBy: { issuedAt: 'desc' }, take: 10 },
        backups: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });
  }

  async rename(userId: string, deviceId: string, name: string) {
    await this.requireDevice(userId, deviceId);
    return this.prisma.device.update({ where: { id: deviceId }, data: { name } });
  }

  async diagnostics(userId: string, deviceId: string) {
    const device = await this.requireDevice(userId, deviceId);

    return {
      batteryHealth: 'Good',
      storageUsedGb: device.storageUsedGb,
      storageTotalGb: device.storageTotalGb,
      monitoringEnabled: device.monitoringEnabled,
      remoteLockEnabled: device.remoteLockEnabled,
    };
  }

  async securityStatus(userId: string, deviceId: string) {
    const device = await this.requireDevice(userId, deviceId);

    return {
      lockEnabled: device.remoteLockEnabled,
      wipeProtection: device.wipeProtectionEnabled,
      frpEnabled: device.factoryResetProtectionEnabled,
      monitoringEnabled: device.monitoringEnabled,
    };
  }

  async activityLog(userId: string, deviceId: string) {
    await this.requireDevice(userId, deviceId);
    return this.prisma.deviceAuditLog.findMany({
      where: { userId, deviceId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async updateSettings(userId: string, deviceId: string, dto: UpdateMoreSettingsDto) {
    await this.requireDevice(userId, deviceId);
    return this.prisma.device.update({ where: { id: deviceId }, data: dto });
  }

  async backupNow(userId: string, deviceId: string) {
    await this.requireDevice(userId, deviceId);
    return this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId,
        command: 'SYNC_NOW',
        status: 'QUEUED',
      },
    });
  }

  async transferBackup(userId: string, deviceId: string, dto: TransferBackupDto) {
    await this.requireDevice(userId, deviceId);
    await this.requireDevice(userId, dto.targetDeviceId);

    return this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId,
        command: 'GENERATE_REPORT',
        status: 'QUEUED',
        payload: { targetDeviceId: dto.targetDeviceId },
      },
    });
  }

  async playSiren(userId: string, deviceId: string) {
    await this.requireDevice(userId, deviceId);
    return this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId,
        command: 'ENABLE_MONITORING',
        status: 'QUEUED',
        payload: { mode: 'SIREN' },
      },
    });
  }

  async secureFreeze(userId: string, deviceId: string, dto: SecureFreezeDto) {
    await this.requireDevice(userId, deviceId);

    return this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId,
        command: 'REMOTE_LOCK',
        status: 'QUEUED',
        reason: dto.reason || 'Secure freeze requested',
        payload: { freeze: true },
      },
    });
  }

  async wipe(userId: string, deviceId: string, dto: WipeDeviceDto) {
    await this.requireDevice(userId, deviceId);

    return this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId,
        command: 'ALLOW_WIPE',
        status: 'QUEUED',
        payload: { verificationCode: dto.verificationCode },
      },
    });
  }

  async ownershipProof(userId: string, deviceId: string) {
    await this.requireDevice(userId, deviceId);

    const proofCode = `PROOF-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

    await this.prisma.ownershipProof.create({
      data: {
        userId,
        deviceId,
        proofCode,
      },
    });

    return { proofCode };
  }

  async exportReport(userId: string, deviceId: string) {
    const details = await this.details(userId, deviceId);

    await this.prisma.deviceReportExport.create({
      data: {
        userId,
        deviceId,
        format: 'PDF',
      },
    });

    return {
      generatedAt: new Date().toISOString(),
      device: details,
    };
  }

  async remove(userId: string, deviceId: string) {
    await this.requireDevice(userId, deviceId);
    await this.prisma.device.delete({ where: { id: deviceId } });
    return { removed: true };
  }

  async deletePermanently(userId: string, deviceId: string) {
    await this.requireDevice(userId, deviceId);
    await this.prisma.device.delete({ where: { id: deviceId } });
    return { deleted: true };
  }
}
