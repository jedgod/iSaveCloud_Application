import { Injectable, NotFoundException } from '@nestjs/common';
import { DeviceStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AddEvidenceDto, OpenTheftCaseDto } from './dto';
@Injectable()
export class TheftModeService {
  constructor(private prisma: PrismaService) {}
  async open(userId: string, dto: OpenTheftCaseDto) {
    const device = await this.prisma.device.findFirst({ where: { id: dto.deviceId, userId } });
    if (!device) throw new NotFoundException('Device not found');
    await this.prisma.device.update({ where: { id: device.id }, data: { status: DeviceStatus.STOLEN } });
    const theftCase = await this.prisma.theftCase.create({ data: { deviceId: device.id, summary: dto.summary, evidence: { create: [{ title: 'Theft mode activated', details: dto.summary, actor: userId }] } }, include: { evidence: true, device: true } });
    await this.prisma.auditLog.create({ data: { userId, action: 'OPEN_THEFT_CASE', entity: 'TheftCase', entityId: theftCase.id } });
    return theftCase;
  }
  list(userId: string) { return this.prisma.theftCase.findMany({ where: { device: { userId } }, include: { device: true, evidence: true }, orderBy: { openedAt: 'desc' } }); }
  addEvidence(userId: string, caseId: string, dto: AddEvidenceDto) { return this.prisma.evidenceEvent.create({ data: { theftCaseId: caseId, title: dto.title, details: dto.details, actor: userId } }); }
}
