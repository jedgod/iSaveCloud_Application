import { isOnLegalHold } from "../lib/legal-hold";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBackupDto } from './dto/create-backup.dto';
import { BackupAgentStatusDto } from './dto/backup-agent-status.dto';
import { RestoreBackupDto } from './dto/restore-backup.dto';

@Injectable()
export class BackupsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertDevice(userId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
    });

    if (!device) throw new NotFoundException('Device not found');

    return device;
  }

  private audit(input: {
    userId: string;
    deviceId?: string;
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

  async listBackups(userId: string, deviceId?: string) {
    return this.prisma.deviceBackup.findMany({
      where: {
        userId,
        ...(deviceId ? { deviceId } : {}),
      },
      include: {
        device: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getBackup(userId: string, backupId: string) {
    const backup = await this.prisma.deviceBackup.findFirst({
      where: { id: backupId, userId },
      include: { device: true },
    });

    if (!backup) throw new NotFoundException('Backup not found');

    return backup;
  }

  async createBackup(userId: string, dto: CreateBackupDto) {
    const device = await this.assertDevice(userId, dto.deviceId);

    const backup = await this.prisma.deviceBackup.create({
      data: {
        userId,
        deviceId: dto.deviceId,
        backupType: dto.backupType,
        encrypted: dto.encrypted ?? true,
        status: 'QUEUED',
        metadata: {
          reason: dto.reason ?? 'User requested backup',
          requestedAt: new Date().toISOString(),
        },
      },
    });

    const job = await this.prisma.backupJob.create({
      data: {
        userId,
        deviceId: dto.deviceId,
        backupId: backup.id,
        backupType: dto.backupType,
        status: 'QUEUED',
        progress: 0,
        requestedBy: 'USER',
      },
    });

    const command = await this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId: dto.deviceId,
        command: 'BACKUP_NOW',
        status: 'QUEUED',
        reason: dto.reason ?? 'User requested encrypted backup snapshot',
        payload: {
          jobId: job.id,
          backupId: backup.id,
          backupType: dto.backupType,
          encrypted: dto.encrypted ?? true,
        },
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    await this.prisma.backupJob.update({
      where: { id: job.id },
      data: { commandId: command.id },
    });

    await this.audit({
      userId,
      deviceId: dto.deviceId,
      action: 'BACKUP_QUEUED',
      metadata: {
        backupId: backup.id,
        jobId: job.id,
        commandId: command.id,
        deviceName: device.name,
        backupType: dto.backupType,
      },
    });

    return {
      backup,
      job,
      command,
      message: 'Backup command queued for the enrolled device agent.',
    };
  }

  async listJobs(userId: string) {
    return this.prisma.backupJob.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateAgentStatus(dto: BackupAgentStatusDto) {
    const job = await this.prisma.backupJob.findUnique({
      where: { id: dto.jobId },
    });

    if (!job) throw new NotFoundException('Backup job not found');

    const now = new Date();

    await this.prisma.backupJob.update({
      where: { id: dto.jobId },
      data: {
        status: dto.status,
        progress: dto.progress ?? job.progress,
        failureReason: dto.failureReason,
        startedAt: dto.status === 'RUNNING' && !job.startedAt ? now : undefined,
        completedAt: dto.status === 'COMPLETED' ? now : undefined,
      },
    });

    if (job.backupId) {
      await this.prisma.deviceBackup.update({
        where: { id: job.backupId },
        data: {
          status: dto.status,
          fileKey: dto.fileKey,
          fileUrl: dto.fileUrl,
          checksum: dto.checksum,
          sizeBytes: dto.sizeBytes !== undefined ? BigInt(dto.sizeBytes) : undefined,
          metadata: dto.metadata ?? {},
          startedAt: dto.status === 'RUNNING' ? now : undefined,
          completedAt: dto.status === 'COMPLETED' ? now : undefined,
          failedAt: dto.status === 'FAILED' ? now : undefined,
          failureReason: dto.failureReason,
        },
      });
    }

    if (job.commandId) {
      await this.prisma.deviceCommand.update({
        where: { id: job.commandId },
        data: {
          status: dto.status === 'COMPLETED' ? 'COMPLETED' : dto.status,
          result: dto.metadata ?? {},
          completedAt: dto.status === 'COMPLETED' ? now : undefined,
          failedAt: dto.status === 'FAILED' ? now : undefined,
          failureReason: dto.failureReason,
        },
      });
    }

    await this.audit({
      userId: job.userId,
      deviceId: job.deviceId,
      action: `BACKUP_${dto.status}`,
      severity: dto.status === 'FAILED' ? 'WARNING' : 'INFO',
      metadata: {
        jobId: job.id,
        backupId: job.backupId,
        progress: dto.progress,
        fileKey: dto.fileKey,
        failureReason: dto.failureReason,
      },
    });

    return { ok: true };
  }

  async restoreBackup(userId: string, dto: RestoreBackupDto) {
    const backup = await this.prisma.deviceBackup.findFirst({
      where: { id: dto.backupId, userId },
    });

    if (!backup) throw new NotFoundException('Backup not found');

    if (backup.status !== 'COMPLETED') {
      throw new BadRequestException('Only completed backups can be restored');
    }

    const target = await this.assertDevice(userId, dto.targetDeviceId);

    const restoreJob = await this.prisma.backupRestoreJob.create({
      data: {
        userId,
        backupId: backup.id,
        sourceDeviceId: backup.deviceId,
        targetDeviceId: dto.targetDeviceId,
        status: 'QUEUED',
        progress: 0,
      },
    });

    const command = await this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId: dto.targetDeviceId,
        command: 'RESTORE_BACKUP',
        status: 'QUEUED',
        reason: 'User requested backup restore',
        payload: {
          restoreJobId: restoreJob.id,
          backupId: backup.id,
          fileKey: backup.fileKey,
          encrypted: backup.encrypted,
          checksum: backup.checksum,
        },
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    await this.audit({
      userId,
      deviceId: dto.targetDeviceId,
      action: 'RESTORE_BACKUP_QUEUED',
      metadata: {
        restoreJobId: restoreJob.id,
        backupId: backup.id,
        targetDeviceName: target.name,
        commandId: command.id,
      },
    });

    return {
      restoreJob,
      command,
      message: 'Restore command queued for target device agent.',
    };
  }

  async deleteBackup(userId: string, backupId: string) {
    const backup = await this.getBackup(userId, backupId);
    if (isOnLegalHold((backup as { metadata?: unknown }).metadata)) {
      throw new Error("Backup is under legal hold");
    }

    await this.audit({
      userId,
      deviceId: backup.deviceId,
      action: 'BACKUP_DELETED',
      severity: 'WARNING',
      metadata: {
        backupId,
        fileKey: backup.fileKey,
      },
    });

    return this.prisma.deviceBackup.delete({
      where: { id: backupId },
    });
  }

  async getStats(userId: string) {
    const [total, completed, failed, running] = await Promise.all([
      this.prisma.deviceBackup.count({ where: { userId } }),
      this.prisma.deviceBackup.count({ where: { userId, status: 'COMPLETED' } }),
      this.prisma.deviceBackup.count({ where: { userId, status: 'FAILED' } }),
      this.prisma.deviceBackup.count({ where: { userId, status: 'RUNNING' } }),
    ]);

    const backups = await this.prisma.deviceBackup.findMany({
      where: { userId },
      select: { sizeBytes: true },
    });

    const totalBytes = backups.reduce(
      (sum, item) => sum + Number(item.sizeBytes ?? 0),
      0,
    );

    return {
      total,
      completed,
      failed,
      running,
      totalBytes,
      totalGb: Number((totalBytes / 1024 / 1024 / 1024).toFixed(2)),
    };
  }
}