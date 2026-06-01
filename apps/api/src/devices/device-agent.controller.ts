import { Body, Controller, Post } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AgentHeartbeatDto } from "./dto/agent-heartbeat.dto";
import { CommandStatusDto } from "./dto/command-status.dto";
import { DeviceAuditService } from "./device-audit.service";

@Controller("device-agent")
export class DeviceAgentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: DeviceAuditService
  ) {}

  @Post("heartbeat")
  async heartbeat(@Body() dto: AgentHeartbeatDto) {
    const storageUsedGb = dto.storageUsedGb ?? dto.storage;

    const device = await this.prisma.device.update({
      where: { id: dto.deviceId },
      data: {
        status: dto.status ?? "ONLINE",
        storageUsedGb,
        platform: dto.platform,
        lastSeenAt: new Date(),
      },
    });

    await this.prisma.deviceHeartbeat.create({
      data: {
        deviceId: dto.deviceId,
        battery: dto.battery,
        gps: dto.gps,
        rooted: dto.rooted,
        charging: dto.charging,
        network: dto.network,
      },
    });

    await this.auditService.create({
      userId: device.userId,
      deviceId: device.id,
      action: "DEVICE_AGENT_HEARTBEAT",
      metadata: {
        agentVersion: dto.agentVersion,
        battery: dto.battery,
        gps: dto.gps,
        rooted: dto.rooted,
        charging: dto.charging,
        network: dto.network,
        storageUsedGb,
        wipeProtectionActive: dto.wipeProtectionActive,
        factoryResetProtectionActive: dto.factoryResetProtectionActive,
      },
    });

    const pendingCommands = await this.prisma.deviceCommand.findMany({
      where: {
        deviceId: dto.deviceId,
        status: {
          in: ["QUEUED", "SENT"],
        },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { issuedAt: "asc" },
      take: 10,
    });

    return {
      ok: true,
      pendingCommands,
    };
  }

  @Post("command-status")
  async commandStatus(@Body() dto: CommandStatusDto) {
    const command = await this.prisma.deviceCommand.update({
      where: { id: dto.commandId },
      data: {
        status: dto.status,
        result: dto.result ?? {},
        failureReason: dto.failureReason,
        acknowledgedAt:
          dto.status === "ACKNOWLEDGED" ? new Date() : undefined,
        completedAt: dto.status === "COMPLETED" ? new Date() : undefined,
        failedAt: dto.status === "FAILED" ? new Date() : undefined,
      },
    });

    await this.auditService.create({
      userId: command.userId,
      deviceId: command.deviceId,
      commandId: command.id,
      action: `DEVICE_COMMAND_STATUS:${dto.status}`,
      severity: dto.status === "FAILED" ? "WARNING" : "INFO",
      metadata: {
        result: dto.result,
        failureReason: dto.failureReason,
      },
    });

    return {
      ok: true,
      command,
    };
  }
}
