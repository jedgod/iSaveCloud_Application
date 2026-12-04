import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActivateLostModeDto } from './dto/activate-lost-mode.dto';
import { StopLostModeDto } from './dto/stop-lost-mode.dto';
import { LostModeAgentStatusDto } from './dto/lost-mode-agent-status.dto';
import { TenantActionClient } from '../mdm/tenant-action-client';
import { randomUUID } from 'crypto';

@Injectable()
export class LostModeService {
  constructor(private readonly prisma: PrismaService, private readonly tenantActions: TenantActionClient) {}

  async activate(userId: string, recoveryCaseId: string, dto: ActivateLostModeDto, authorization?: string, currentDeviceId?: string) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: {
        id: recoveryCaseId,
        userId,
      },
      include: {
        device: true,
        lostMode: true,
      },
    });

    if (!recoveryCase) {
      throw new NotFoundException('Recovery case not found');
    }

    if (recoveryCase.status === 'CLOSED' || recoveryCase.status === 'RECOVERED') {
      throw new BadRequestException('Cannot activate Lost Mode on a closed/recovered case');
    }

    if (recoveryCase.lostMode?.status === 'ACTIVE') {
      throw new BadRequestException('Lost Mode is already active for this case');
    }

    const session = await this.prisma.lostModeSession.upsert({
      where: {
        recoveryCaseId,
      },
      update: {
        status: 'PENDING',
        aggressiveHeartbeat: dto.aggressiveHeartbeat ?? true,
        continuousLocation: dto.continuousLocation ?? true,
        captureNetworkChanges: dto.captureNetworkChanges ?? true,
        simChangeDetection: dto.simChangeDetection ?? true,
        tamperDetection: dto.tamperDetection ?? true,
        disableFactoryReset: dto.disableFactoryReset ?? true,
        lockDevice: dto.lockDevice ?? true,
        preserveBackup: dto.preserveBackup ?? true,
        evidenceTimelineEnabled: dto.evidenceTimelineEnabled ?? true,
        notifyTrustedContacts: dto.notifyTrustedContacts ?? true,
        generatePoliceCase: dto.generatePoliceCase ?? true,
        ownerMessage: dto.ownerMessage,
        callbackNumber: dto.callbackNumber,
        heartbeatIntervalSeconds: dto.heartbeatIntervalSeconds ?? 30,
        locationIntervalSeconds: dto.locationIntervalSeconds ?? 30,
        activatedAt: null,
        stoppedAt: null,
        stopReason: null,
      },
      create: {
        userId,
        deviceId: recoveryCase.deviceId,
        recoveryCaseId,
        status: 'PENDING',
        aggressiveHeartbeat: dto.aggressiveHeartbeat ?? true,
        continuousLocation: dto.continuousLocation ?? true,
        captureNetworkChanges: dto.captureNetworkChanges ?? true,
        simChangeDetection: dto.simChangeDetection ?? true,
        tamperDetection: dto.tamperDetection ?? true,
        disableFactoryReset: dto.disableFactoryReset ?? true,
        lockDevice: dto.lockDevice ?? true,
        preserveBackup: dto.preserveBackup ?? true,
        evidenceTimelineEnabled: dto.evidenceTimelineEnabled ?? true,
        notifyTrustedContacts: dto.notifyTrustedContacts ?? true,
        generatePoliceCase: dto.generatePoliceCase ?? true,
        ownerMessage: dto.ownerMessage,
        callbackNumber: dto.callbackNumber,
        heartbeatIntervalSeconds: dto.heartbeatIntervalSeconds ?? 30,
        locationIntervalSeconds: dto.locationIntervalSeconds ?? 30,
      },
    });

    const command = await this.tenantActions.submit({
      authorization,
      deviceId: recoveryCase.deviceId,
      userId,
      type: 'EnableLostMode',
      params: {message: session.ownerMessage ?? 'This device has been reported missing.'},
      idempotencyKey: randomUUID(),
      recoveryCaseId,
      currentDeviceId,
    });

    await this.prisma.recoveryCase.update({
      where: { id: recoveryCaseId },
      data: {
        type: 'STOLEN',
      },
    });

    await this.prisma.recoveryEvidence.create({
      data: {
        recoveryCaseId,
        deviceId: recoveryCase.deviceId,
        type: 'LOST_MODE_REQUESTED',
        title: 'Lost Mode requested',
        description:
          'Tenant MDM accepted a Lost Mode command. Device execution remains pending confirmation.',
        metadata: {
          sessionId: session.id,
          commandId: command.id,
          settings: command.payload,
        },
      },
    });

    if (session.preserveBackup) {
      await this.prisma.recoveryEvidence.create({
        data: {
          recoveryCaseId,
          deviceId: recoveryCase.deviceId,
          type: 'BACKUP_PRESERVATION_REQUESTED',
          title: 'Emergency backup preservation requested',
          description:
            'Lost Mode requested cloud backup preservation for lawful owner recovery.',
          metadata: {
            commandId: command.id,
          },
        },
      });
    }

    if (session.notifyTrustedContacts) {
      await this.prisma.recoveryEvidence.create({
        data: {
          recoveryCaseId,
          deviceId: recoveryCase.deviceId,
          type: 'TRUSTED_CONTACT_NOTIFICATION_REQUESTED',
          title: 'Trusted contact notification requested',
          description:
            'Lost Mode requested notification to trusted contacts linked to this account.',
          metadata: {
            commandId: command.id,
          },
        },
      });
    }

    return {
      session,
      command,
      message: 'Lost Mode request accepted by Tenant MDM; device execution has not been confirmed.',
    };
  }

  async stop(userId: string, recoveryCaseId: string, dto: StopLostModeDto, authorization?: string, currentDeviceId?: string) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: {
        id: recoveryCaseId,
        userId,
      },
      include: {
        lostMode: true,
      },
    });

    if (!recoveryCase) {
      throw new NotFoundException('Recovery case not found');
    }

    if (!recoveryCase.lostMode || recoveryCase.lostMode.status !== 'ACTIVE') {
      throw new BadRequestException('Lost Mode is not active for this case');
    }

    const command = await this.tenantActions.submit({
      authorization,
      deviceId: recoveryCase.deviceId,
      userId,
      type: 'DisableLostMode',
      params: {},
      idempotencyKey: randomUUID(),
      recoveryCaseId,
      currentDeviceId,
    });

    const session = await this.prisma.lostModeSession.update({
      where: {recoveryCaseId},
      data: {status: 'STOPPING', stoppedAt: null, stopReason: dto.reason ?? 'User stopped Lost Mode'},
    });

    await this.prisma.recoveryEvidence.create({
      data: {
        recoveryCaseId,
        deviceId: recoveryCase.deviceId,
        type: 'LOST_MODE_STOP_REQUESTED',
        title: 'Lost Mode stop requested',
        description: dto.reason ?? 'User requested Lost Mode stop through Tenant MDM Command Center.',
        metadata: {
          sessionId: session.id,
          commandId: command.id,
        },
      },
    });

    return {
      session,
      command,
      message: 'Lost Mode stop command submitted to Tenant MDM Command Center.',
    };
  }

  async getStatus(userId: string, recoveryCaseId: string) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: {
        id: recoveryCaseId,
        userId,
      },
      include: {
        device: true,
        lostMode: true,
        evidence: {
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });

    if (!recoveryCase) {
      throw new NotFoundException('Recovery case not found');
    }

    const commands = await this.prisma.deviceCommand.findMany({
      where: {
        userId,
        deviceId: recoveryCase.deviceId,
        command: {
          in: ['LOST_MODE_ACTIVATE', 'LOST_MODE_STOP'],
        },
      },
      orderBy: {
        issuedAt: 'desc',
      },
      take: 10,
    });

    return {
      recoveryCase,
      lostMode: recoveryCase.lostMode,
      commands,
    };
  }

  async updateAgentStatus(dto: LostModeAgentStatusDto) {
    const command = await this.prisma.deviceCommand.update({
      where: {
        id: dto.commandId,
      },
      data: {
        status: dto.status,
        result: dto.result ?? {},
        failureReason: dto.failureReason,
        acknowledgedAt: dto.status === 'ACKNOWLEDGED' ? new Date() : undefined,
        completedAt: dto.status === 'COMPLETED' ? new Date() : undefined,
        failedAt: dto.status === 'FAILED' ? new Date() : undefined,
      },
    });

    const recoveryCaseId =
      typeof command.payload === 'object' &&
      command.payload !== null &&
      'recoveryCaseId' in command.payload
        ? String((command.payload as any).recoveryCaseId)
        : null;

    if (recoveryCaseId) {
      await this.prisma.recoveryEvidence.create({
        data: {
          recoveryCaseId,
          deviceId: command.deviceId,
          type: `LOST_MODE_COMMAND_${dto.status}`,
          title: `Lost Mode command ${dto.status.toLowerCase()}`,
          description: dto.failureReason,
          metadata: {
            commandId: command.id,
            result: dto.result,
          },
        },
      });
    }

    return command;
  }
}
