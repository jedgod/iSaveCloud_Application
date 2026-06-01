import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CreateLocationPointDto } from "./dto/create-location-point.dto";

@Injectable()
export class RecoveryLocationService {
  constructor(private readonly prisma: PrismaService) {}

  async addLocationPoint(userId: string, dto: CreateLocationPointDto) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: {
        id: dto.recoveryCaseId,
        userId,
        deviceId: dto.deviceId,
      },
    });

    if (!recoveryCase) throw new NotFoundException("Recovery case not found");

    const point = await this.prisma.recoveryLocationPoint.create({
      data: {
        recoveryCaseId: dto.recoveryCaseId,
        deviceId: dto.deviceId,
        lat: dto.lat,
        lng: dto.lng,
        accuracy: dto.accuracy,
        source: dto.source ?? "DEVICE_AGENT",
      },
    });

    await this.prisma.recoveryCase.update({
      where: { id: dto.recoveryCaseId },
      data: {
        lastKnownLocation: {
          lat: dto.lat,
          lng: dto.lng,
          accuracy: dto.accuracy,
          source: dto.source ?? "DEVICE_AGENT",
          capturedAt: new Date().toISOString(),
        },
      },
    });

    return point;
  }

  async getTimeline(userId: string, caseId: string) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: { id: caseId, userId },
    });

    if (!recoveryCase) throw new NotFoundException("Recovery case not found");

    return this.prisma.recoveryLocationPoint.findMany({
      where: { recoveryCaseId: caseId },
      orderBy: { createdAt: "asc" },
    });
  }
}
