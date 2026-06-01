import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { RegisterDeviceDto } from "./dto/register-device.dto";
import { UpdateDeviceSettingsDto } from "./dto/update-device-settings.dto";
import { DeviceAuditService } from "./device-audit.service";

@Injectable()
export class DevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: DeviceAuditService
  ) {}

  listForCurrentUser(userId: string) {
    return this.prisma.device.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: {
        commands: {
          orderBy: { issuedAt: "desc" },
          take: 5,
        },
      },
    });
  }

  async register(userId: string, dto: RegisterDeviceDto) {
    const device = await this.prisma.device.create({
      data: {
        userId,
        name: dto.name,
        type: dto.type,
        model: dto.model,
        serialNumber: dto.serialNumber,
        imei: dto.imei,
        storageTotalGb: dto.storageTotalGb ?? 128,
        platform: dto.platform,
        fcmToken: dto.fcmToken,
        apnsToken: dto.apnsToken,
        mdmEnrollmentId: dto.mdmEnrollmentId,
      },
    });

    await this.auditService.create({
      userId,
      deviceId: device.id,
      action: "DEVICE_REGISTERED",
      metadata: {
        name: device.name,
        type: device.type,
        platform: device.platform,
      },
    });

    return device;
  }

  async rename(userId: string, deviceId: string, name: string) {
    await this.assertOwned(userId, deviceId);

    const device = await this.prisma.device.update({
      where: { id: deviceId },
      data: { name },
    });

    await this.auditService.create({
      userId,
      deviceId,
      action: "DEVICE_RENAMED",
      metadata: { name },
    });

    return device;
  }

  async updateSettings(
    userId: string,
    deviceId: string,
    dto: UpdateDeviceSettingsDto
  ) {
    await this.assertOwned(userId, deviceId);

    const device = await this.prisma.device.update({
      where: { id: deviceId },
      data: dto,
    });

    await this.auditService.create({
      userId,
      deviceId,
      action: "DEVICE_SECURITY_SETTINGS_UPDATED",
      severity: "WARNING",
      metadata: dto,
    });

    return device;
  }

  async listCommands(userId: string, deviceId: string) {
    await this.assertOwned(userId, deviceId);

    return this.prisma.deviceCommand.findMany({
      where: { userId, deviceId },
      orderBy: { issuedAt: "desc" },
    });
  }

  async listAuditLogs(userId: string, deviceId: string) {
    await this.assertOwned(userId, deviceId);

    return this.prisma.deviceAuditLog.findMany({
      where: { userId, deviceId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  async listHeartbeats(userId: string, deviceId: string) {
    await this.assertOwned(userId, deviceId);

    return this.prisma.deviceHeartbeat.findMany({
      where: { deviceId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }

  async remove(userId: string, deviceId: string) {
    await this.assertOwned(userId, deviceId);

    await this.auditService.create({
      userId,
      deviceId,
      action: "DEVICE_REMOVED",
      severity: "WARNING",
    });

    await this.prisma.device.delete({
      where: { id: deviceId },
    });

    return { success: true };
  }

  private async assertOwned(userId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
    });

    if (!device) {
      throw new NotFoundException("Device not found");
    }

    return device;
  }
}
