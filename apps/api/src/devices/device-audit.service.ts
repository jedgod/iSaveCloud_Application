import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class DeviceAuditService {
  constructor(private readonly prisma: PrismaService) {}

  create(input: {
    userId: string;
    deviceId?: string;
    commandId?: string;
    action: string;
    severity?: "INFO" | "WARNING" | "CRITICAL";
    ipAddress?: string;
    userAgent?: string;
    metadata?: Record<string, any>;
  }) {
    return this.prisma.deviceAuditLog.create({
      data: {
        userId: input.userId,
        deviceId: input.deviceId,
        commandId: input.commandId,
        action: input.action,
        severity: input.severity ?? "INFO",
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        metadata: input.metadata ?? {},
      },
    });
  }
}
