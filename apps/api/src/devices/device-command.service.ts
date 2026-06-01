import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class DeviceCommandService {
  constructor(private readonly prisma: PrismaService) {}

  async issueCommand(
    userId: string,
    deviceId: string,
    input: {
      command: string;
      reason?: string;
      payload?: Record<string, any>;
    },
  ) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
    });

    if (!device) throw new NotFoundException('Device not found');

    return this.prisma.deviceCommand.create({
      data: {
        userId,
        deviceId,
        command: input.command,
        reason: input.reason,
        payload: input.payload ?? {},
        status: 'QUEUED',
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
  }

  async updateCommandStatus(input: {
    commandId: string;
    status: string;
    result?: Record<string, any>;
    failureReason?: string;
  }) {
    const now = new Date();

    return this.prisma.deviceCommand.update({
      where: { id: input.commandId },
      data: {
        status: input.status,
        result: input.result ?? {},
        failureReason: input.failureReason,
        acknowledgedAt: input.status === 'ACKNOWLEDGED' ? now : undefined,
        completedAt: input.status === 'COMPLETED' ? now : undefined,
        failedAt: input.status === 'FAILED' ? now : undefined,
      },
    });
  }
}
