import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FieldEncryptionService } from '../../common/crypto/field-encryption.service';
import { CreateDeviceDto } from './dto';

@Injectable()
export class DevicesService {
  constructor(private prisma: PrismaService, private crypto: FieldEncryptionService) {}
  list(userId: string) { return this.prisma.device.findMany({ where: { userId }, include: { identifiers: { select: { id: true, type: true, last4: true, createdAt: true } }, locations: { orderBy: { createdAt: 'desc' }, take: 1 } }, orderBy: { updatedAt: 'desc' } }); }
  async create(userId: string, dto: CreateDeviceDto) {
    const data: any = { userId, nickname: dto.nickname, platform: dto.platform, manufacturer: dto.manufacturer, model: dto.model, color: dto.color };
    if (dto.identifierType && dto.identifierValue) {
      const enc = this.crypto.encrypt(dto.identifierValue);
      data.identifiers = { create: [{ type: dto.identifierType, ...enc, last4: dto.identifierValue.slice(-4) }] };
    }
    const device = await this.prisma.device.create({ data, include: { identifiers: true } });
    await this.prisma.auditLog.create({ data: { userId, action: 'CREATE_DEVICE', entity: 'Device', entityId: device.id } });
    return device;
  }
  async revealIdentifier(userId: string, identifierId: string) {
    const identifier = await this.prisma.encryptedIdentifier.findFirst({ where: { id: identifierId, device: { userId } } });
    if (!identifier) throw new NotFoundException('Identifier not found');
    await this.prisma.auditLog.create({ data: { userId, action: 'REVEAL_IDENTIFIER', entity: 'EncryptedIdentifier', entityId: identifierId } });
    return { id: identifier.id, type: identifier.type, value: this.crypto.decrypt(identifier) };
  }
}
