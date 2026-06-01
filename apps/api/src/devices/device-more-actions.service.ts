import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  BackupNowDto,
  PlaySirenDto,
  RenameDeviceDto,
  SecureFreezeDto,
  TransferBackupDto,
  UpdateDeviceSettingsDto,
  WipeDeviceDto,
} from './dto/more-actions.dto';

@Injectable()
export class DeviceMoreActionsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertDevice(userId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
      include: {
        commands: { orderBy: { issuedAt: 'desc' }, take: 10 },
        backups: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });

    if (!device) throw new NotFoundException('Device not found');

    return device;
  }

  private audit(input: {
    userId: string;
    deviceId: string;
    action: string;
    severity?: string;
    metadata?: Record<string, any>;
  }) {
    return this.prisma.deviceAuditLog.create({
      data: {
        userId: input.userId,
        deviceId: input.deviceId,
        action: input.action,
        severity: input.severity ?? 'INFO',
        metadata: input.metadata ?? {},
      },
    });
  }

  private command(input: {
    userId: string;
    deviceId: string;
    command: string;
    reason?: string;
    payload?: Record<string, any>;
  }) {
    return this.prisma.deviceCommand.create({
      data: {
        userId: input.userId,
        deviceId: input.deviceId,
        command: input.command,
        reason: input.reason,
        payload: input.payload ?? {},
        status: 'QUEUED',
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
  }

  async details(userId: string, deviceId: string) {
    return this.assertDevice(userId, deviceId);
  }

  async rename(userId: string, deviceId: string, dto: RenameDeviceDto) {
    await this.assertDevice(userId, deviceId);

    const device = await this.prisma.device.update({
      where: { id: deviceId },
      data: { name: dto.name },
    });

    await this.audit({
      userId,
      deviceId,
      action: 'DEVICE_RENAMED',
      metadata: { name: dto.name },
    });

    return device;
  }

  async diagnostics(userId: string, deviceId: string) {
    const device = await this.assertDevice(userId, deviceId);

    await this.audit({
      userId,
      deviceId,
      action: 'DEVICE_DIAGNOSTICS_VIEWED',
    });

    return {
      deviceId,
      health: {
        status: device.status,
        lastSeenAt: device.lastSeenAt,
        storageUsedGb: device.storageUsedGb,
        storageTotalGb: device.storageTotalGb,
        monitoringEnabled: device.monitoringEnabled,
        wipeProtectionEnabled: device.wipeProtectionEnabled,
        factoryResetProtectionEnabled: device.factoryResetProtectionEnabled,
      },
      latestCommands: device.commands,
      latestBackups: device.backups,
    };
  }

  async securityStatus(userId: string, deviceId: string) {
    const device = await this.assertDevice(userId, deviceId);

    return {
      deviceId,
      score: this.calculateSecurityScore(device),
      controls: {
        remoteLockEnabled: device.remoteLockEnabled,
        monitoringEnabled: device.monitoringEnabled,
        wipeProtectionEnabled: device.wipeProtectionEnabled,
        factoryResetProtectionEnabled: device.factoryResetProtectionEnabled,
      },
      riskFlags: [
        !device.monitoringEnabled ? 'Monitoring disabled' : null,
        !device.wipeProtectionEnabled ? 'Wipe protection disabled' : null,
        device.status === 'OFFLINE' ? 'Device offline' : null,
      ].filter(Boolean),
    };
  }

  private calculateSecurityScore(device: any) {
    let score = 40;
    if (device.remoteLockEnabled) score += 15;
    if (device.monitoringEnabled) score += 15;
    if (device.wipeProtectionEnabled) score += 15;
    if (device.factoryResetProtectionEnabled) score += 15;
    return Math.min(score, 100);
  }

  async activityLog(userId: string, deviceId: string) {
    await this.assertDevice(userId, deviceId);

    return this.prisma.deviceAuditLog.findMany({
      where: { userId, deviceId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async updateSettings(
    userId: string,
    deviceId: string,
    dto: UpdateDeviceSettingsDto,
  ) {
    await this.assertDevice(userId, deviceId);

    const device = await this.prisma.device.update({
      where: { id: deviceId },
      data: {
        monitoringEnabled: dto.monitoringEnabled,
        wipeProtectionEnabled: dto.wipeProtectionEnabled,
      },
    });

    await this.audit({
      userId,
      deviceId,
      action: 'DEVICE_SETTINGS_UPDATED',
      severity: 'WARNING',
      metadata: dto,
    });

    return device;
  }

  async backupNow(userId: string, deviceId: string, dto: BackupNowDto) {
    await this.assertDevice(userId, deviceId);

    const command = await this.command({
      userId,
      deviceId,
      command: 'BACKUP_NOW',
      reason: 'User requested encrypted backup snapshot',
      payload: {
        backupType: dto.backupType ?? 'INCREMENTAL',
        encrypted: dto.encrypted ?? true,
      },
    });

    await this.audit({
      userId,
      deviceId,
      action: 'BACKUP_NOW_QUEUED',
      metadata: { commandId: command.id },
    });

    return command;
  }

  async transferBackup(userId: string, deviceId: string, dto: TransferBackupDto) {
    await this.assertDevice(userId, deviceId);

    const target = await this.prisma.device.findFirst({
      where: { id: dto.targetDeviceId, userId },
    });

    if (!target) throw new NotFoundException('Target device not found');

    const command = await this.command({
      userId,
      deviceId,
      command: 'TRANSFER_BACKUP',
      reason: 'User requested backup transfer',
      payload: {
        backupId: dto.backupId,
        targetDeviceId: dto.targetDeviceId,
      },
    });

    await this.audit({
      userId,
      deviceId,
      action: 'BACKUP_TRANSFER_QUEUED',
      metadata: { commandId: command.id, ...dto },
    });

    return command;
  }

  async playSiren(userId: string, deviceId: string, dto: PlaySirenDto) {
    const command = await this.command({
      userId,
      deviceId,
      command: 'PLAY_SIREN',
      reason: 'User requested remote siren',
      payload: {
        durationSeconds: Number(dto.durationSeconds ?? 30),
        message: dto.message,
      },
    });

    await this.audit({
      userId,
      deviceId,
      action: 'SIREN_QUEUED',
      metadata: { commandId: command.id },
    });

    return command;
  }

  async secureFreeze(userId: string, deviceId: string, dto: SecureFreezeDto) {
    await this.assertDevice(userId, deviceId);

    const command = await this.command({
      userId,
      deviceId,
      command: 'SECURE_FREEZE',
      reason: 'User requested secure freeze',
      payload: {
        disableAccountChanges: dto.disableAccountChanges ?? true,
        disableSimUsage: dto.disableSimUsage ?? true,
        freezeAuthTokens: dto.freezeAuthTokens ?? true,
      },
    });

    await this.audit({
      userId,
      deviceId,
      action: 'SECURE_FREEZE_QUEUED',
      severity: 'CRITICAL',
      metadata: { commandId: command.id },
    });

    return command;
  }

  async wipeDevice(userId: string, deviceId: string, dto: WipeDeviceDto) {
    await this.assertDevice(userId, deviceId);

    if (dto.verificationCode !== 'CONFIRM-WIPE') {
      throw new BadRequestException('Invalid wipe verification code');
    }

    const command = await this.command({
      userId,
      deviceId,
      command: 'FACTORY_WIPE',
      reason: dto.reason ?? 'User requested high-risk factory wipe',
      payload: {
        verified: true,
        requestedAt: new Date().toISOString(),
      },
    });

    await this.audit({
      userId,
      deviceId,
      action: 'FACTORY_WIPE_QUEUED',
      severity: 'CRITICAL',
      metadata: { commandId: command.id, reason: dto.reason },
    });

    return command;
  }

  async ownershipProof(userId: string, deviceId: string) {
    const device = await this.assertDevice(userId, deviceId);

    const proof = await this.prisma.ownershipProof.create({
      data: {
        userId,
        deviceId,
        proofCode: `ISC-PROOF-${Date.now()}`,
        metadata: {
          deviceName: device.name,
          imei: device.imei,
          serialNumber: device.serialNumber,
          generatedAt: new Date().toISOString(),
        },
      },
    });

    await this.audit({
      userId,
      deviceId,
      action: 'OWNERSHIP_PROOF_GENERATED',
      metadata: { proofId: proof.id },
    });

    return proof;
  }

  async exportReport(userId: string, deviceId: string) {
    const device = await this.assertDevice(userId, deviceId);
    const logs = await this.activityLog(userId, deviceId);

    const report = await this.prisma.deviceReportExport.create({
      data: {
        userId,
        deviceId,
        status: 'GENERATED',
        metadata: {
          exportedAt: new Date().toISOString(),
          device,
          logs,
        },
      },
    });

    return {
      reportId: report.id,
      exportedAt: report.createdAt,
      device,
      logs,
    };
  }

  async removeDevice(userId: string, deviceId: string) {
    await this.assertDevice(userId, deviceId);

    await this.audit({
      userId,
      deviceId,
      action: 'DEVICE_REMOVED_FROM_ACCOUNT',
      severity: 'WARNING',
    });

    return this.prisma.device.delete({
      where: { id: deviceId },
    });
  }

  async deletePermanently(userId: string, deviceId: string, verificationCode: string) {
    if (verificationCode !== 'DELETE-DEVICE') {
      throw new BadRequestException('Invalid delete verification code');
    }

    await this.assertDevice(userId, deviceId);

    await this.audit({
      userId,
      deviceId,
      action: 'DEVICE_DELETED_PERMANENTLY',
      severity: 'CRITICAL',
    });

    return this.prisma.device.delete({
      where: { id: deviceId },
    });
  }
}
