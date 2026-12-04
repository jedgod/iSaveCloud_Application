import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LockDeviceDto } from './dto/lock-device.dto';
import { TenantActionClient } from '../mdm/tenant-action-client';
import { randomUUID } from 'crypto';

@Injectable()
export class DeviceLockService {
  constructor(private readonly prisma: PrismaService, private readonly tenantActions: TenantActionClient) {}

  async lockNow(userId: string, deviceId: string, dto: LockDeviceDto, authorization?: string, currentDeviceId?: string) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
    });

    if (!device) throw new NotFoundException('Device not found');

    if (dto.autoLockAt) {
      throw new BadRequestException('Scheduled lock is not available until scheduled actions are supported by the MDM command center');
    }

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

    const command = await this.tenantActions.submit({
      authorization,
      deviceId,
      userId,
      type: dto.triggerLostMode ? 'EnableLostMode' : 'DeviceLock',
      params: dto.triggerLostMode ? {message: policy.recoveryMessage ?? 'This device has been reported missing.'} : {},
      idempotencyKey: randomUUID(),
      currentDeviceId,
    });

    return {
      command,
      policy,
      message: 'Command submitted to the tenant MDM command center.',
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
}
