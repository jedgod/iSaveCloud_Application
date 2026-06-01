import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LockDeviceDto } from './dto/lock-device.dto';
import { LockStatusDto } from './dto/lock-status.dto';

@Injectable()
export class DeviceLockService {
  constructor(private readonly prisma: PrismaService) {}

  async lockNow(userId: string, deviceId: string, dto: LockDeviceDto) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
    });

    if (!device) throw new NotFoundException('Device not found');

    const policy = await this.prisma.deviceLockPolicy.upsert({
      where: { deviceId },
      update: {
        requirePin: dto.requirePin ?? true,
        disableBiometricBypass: dto.disableBiometricBypass ?? false,
        recoveryMessage: dto.recoveryMessage,
        callbackNumber: dto.callbackNumber,
        enableSirenAfterLock: dto.enableSirenAfterLock ?? false,
        evidenceModeEnabled: dto.evidenceModeEnabled ?? false,
        disableUsbDebugging: dto.disableUsbDebugging ?? true,
        preventAgentLogout: dto.preventAgentLogout ?? true,
        autoLockAt: dto.autoLockAt ? new Date(dto.autoLockAt) : null,
      },
      create: {
        userId,
        deviceId,
        requirePin: dto.requirePin ?? true,
        disableBiometricBypass: dto.disableBiometricBypass ?? false,
        recoveryMessage: dto.recoveryMessage,
        callbackNumber: dto.callbackNumber,
        enableSirenAfterLock: dto.enableSirenAfterLock ?? false,
        evidenceModeEnabled: dto.evidenceModeEnabled ?? false,
        disableUsbDebugging: dto.disableUsbDebugging ?? true,
        preventAgentLogout: dto.preventAgentLogout ?? true,
        autoLockAt: dto.autoLockAt ? new Date(dto.autoLockAt) : null,
      },
    });

    const command = await this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId,
        command: dto.autoLockAt ? 'SCHEDULE_LOCK' : 'LOCK_DEVICE',
        status: 'QUEUED',
        reason: 'User requested remote device lock',
        payload: {
          requirePin: policy.requirePin,
          disableBiometricBypass: policy.disableBiometricBypass,
          recoveryMessage: policy.recoveryMessage,
          callbackNumber: policy.callbackNumber,
          enableSirenAfterLock: policy.enableSirenAfterLock,
          evidenceModeEnabled: policy.evidenceModeEnabled,
          disableUsbDebugging: policy.disableUsbDebugging,
          preventAgentLogout: policy.preventAgentLogout,
          triggerLostMode: dto.triggerLostMode ?? false,
          autoLockAt: policy.autoLockAt,
        },
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });

    await this.prisma.device.update({
      where: { id: deviceId },
      data: {
        status: dto.autoLockAt ? device.status : 'LOCKED',
        remoteLockEnabled: true,
        monitoringEnabled: true,
      },
    });

    return {
      command,
      policy,
      message: dto.autoLockAt
        ? 'Auto-lock command scheduled.'
        : 'Lock command queued for immediate execution.',
    };
  }

  async getLockPolicy(userId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
    });

    if (!device) throw new NotFoundException('Device not found');

    return this.prisma.deviceLockPolicy.findUnique({
      where: { deviceId },
    });
  }

  async updateLockStatus(dto: LockStatusDto) {
    const command = await this.prisma.deviceCommand.update({
      where: { id: dto.commandId },
      data: {
        status: dto.status,
        result: dto.result ?? {},
        failureReason: dto.failureReason,
        acknowledgedAt: dto.status === 'ACKNOWLEDGED' ? new Date() : undefined,
        completedAt: dto.status === 'COMPLETED' ? new Date() : undefined,
        failedAt: dto.status === 'FAILED' ? new Date() : undefined,
      },
    });

    if (dto.status === 'COMPLETED') {
      await this.prisma.device.update({
        where: { id: command.deviceId },
        data: {
          status: 'LOCKED',
          lastSeenAt: new Date(),
        },
      });
    }

    return command;
  }
}
