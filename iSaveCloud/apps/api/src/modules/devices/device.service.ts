import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DevicePlatform, DeviceStatus as PrismaDeviceStatus, IdentifierType } from '@prisma/client';
import { FieldEncryptionService } from '../../common/crypto/field-encryption.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateDeviceDto } from './dto';
import { RegisterDeviceDto } from './dto/register-device.dto';
import { DeviceEntity } from './entities/device.entity';

type FrontendDeviceStatus = DeviceEntity['status'];

@Injectable()
export class DeviceService {
  constructor(private prisma: PrismaService, private crypto: FieldEncryptionService) {}

  async list(userId: string) {
    const devices = await this.prisma.device.findMany({
      where: { userId },
      include: { identifiers: { select: { type: true, last4: true } } },
      orderBy: { updatedAt: 'desc' },
    });

    return { devices: devices.map((device) => this.toEntity(device as any)) };
  }

  async findOne(userId: string, id: string) {
    const device = await this.prisma.device.findFirst({
      where: { id, userId },
      include: { identifiers: { select: { type: true, last4: true } } },
    });

    if (!device) throw new NotFoundException('Device not found');

    return { device: this.toEntity(device as any) };
  }

  async create(userId: string, dto: CreateDeviceDto) {
    const data: any = {
      userId,
      nickname: dto.nickname,
      platform: dto.platform,
      manufacturer: dto.manufacturer,
      model: dto.model,
      color: dto.color,
    };

    if (dto.identifierType && dto.identifierValue) {
      const enc = this.crypto.encrypt(dto.identifierValue);
      data.identifiers = {
        create: [{ type: dto.identifierType, ...enc, last4: dto.identifierValue.slice(-4) }],
      };
    }

    const device = await this.prisma.device.create({ data, include: { identifiers: true } });
    await this.prisma.auditLog.create({
      data: { userId, action: 'CREATE_DEVICE', entity: 'Device', entityId: device.id },
    });

    return device;
  }

  async register(userId: string, dto: RegisterDeviceDto, photo?: Express.Multer.File) {
    const identifiers = this.buildIdentifierCreates(dto);
    const device = await this.prisma.device.create({
      data: {
        userId,
        nickname: [dto.firstName, dto.lastName, dto.deviceType || 'device'].filter(Boolean).join(' '),
        platform: this.mapDeviceTypeToPlatform(dto.deviceType),
        manufacturer: dto.brand || null,
        model: dto.modelNumber || null,
        phoneNumberHint: this.maskPhone(dto.phoneNumber || dto.phone),
        photoUrl: photo ? `/uploads/${photo.originalname}` : null,
        proofUrl: dto.proofOfPurchaseUri || null,
        firstName: dto.firstName,
        lastName: dto.lastName,
        country: dto.country,
        addressLine1: dto.addressLine1 || dto.address || null,
        phoneNumber: dto.phoneNumber || dto.phone || null,
        deviceType: dto.deviceType || null,
        imei: dto.imei || null,
        meid: dto.meid || null,
        esn: dto.esn || null,
        identifiers: identifiers.length ? { create: identifiers } : undefined,
      } as any,
      include: { identifiers: { select: { type: true, last4: true } } },
    });

    await this.prisma.auditLog.create({
      data: { userId, action: 'REGISTER_DEVICE', entity: 'Device', entityId: device.id },
    });

    return {
      success: true,
      message: 'Device registered successfully',
      device: this.toEntity(device as any),
    };
  }

  async updateStatus(userId: string, id: string, status: FrontendDeviceStatus) {
    const existing = await this.prisma.device.findFirst({ where: { id, userId } });
    if (!existing) throw new NotFoundException('Device not found');

    const updated = await this.prisma.device.update({
      where: { id },
      data: { status: this.mapFrontendStatus(status) },
      include: { identifiers: { select: { type: true, last4: true } } },
    });

    return { device: this.toEntity(updated as any) };
  }

  async revealIdentifier(userId: string, identifierId: string) {
    const identifier = await this.prisma.encryptedIdentifier.findFirst({
      where: { id: identifierId, device: { userId } },
    });

    if (!identifier) throw new NotFoundException('Identifier not found');

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'REVEAL_IDENTIFIER',
        entity: 'EncryptedIdentifier',
        entityId: identifierId,
      },
    });

    return { id: identifier.id, type: identifier.type, value: this.crypto.decrypt(identifier) };
  }

  private buildIdentifierCreates(dto: RegisterDeviceDto) {
    const identifiers: Array<any> = [];

    const pushIdentifier = (type: IdentifierType, value?: string) => {
      if (!value) return;
      const encrypted = this.crypto.encrypt(value);
      identifiers.push({ type, ...encrypted, last4: value.slice(-4) });
    };

    pushIdentifier(IdentifierType.IMEI, dto.imei);
    pushIdentifier(IdentifierType.MEID, dto.meid);
    pushIdentifier(IdentifierType.ESN, dto.esn);
    pushIdentifier(IdentifierType.SERIAL, dto.serialNumber);

    return identifiers;
  }

  private mapDeviceTypeToPlatform(deviceType?: string) {
    switch (deviceType) {
      case 'smartphone':
        return DevicePlatform.ANDROID;
      case 'tablet':
      case 'smartwatch':
      case 'laptop':
      case 'other':
      case '':
      case undefined:
        return DevicePlatform.OTHER;
      default:
        throw new BadRequestException('Unsupported device type');
    }
  }

  private mapFrontendStatus(status: FrontendDeviceStatus): PrismaDeviceStatus {
    switch (status) {
      case 'ACTIVE':
        return PrismaDeviceStatus.SAFE;
      case 'LOST':
        return PrismaDeviceStatus.LOST;
      case 'STOLEN':
        return PrismaDeviceStatus.STOLEN;
      case 'RECOVERED':
        return PrismaDeviceStatus.RECOVERED;
      case 'ARCHIVED':
        return PrismaDeviceStatus.WATCHING;
      default:
        return PrismaDeviceStatus.SAFE;
    }
  }

  private mapBackendStatus(status: PrismaDeviceStatus): FrontendDeviceStatus {
    switch (status) {
      case PrismaDeviceStatus.LOST:
        return 'LOST';
      case PrismaDeviceStatus.STOLEN:
        return 'STOLEN';
      case PrismaDeviceStatus.RECOVERED:
        return 'RECOVERED';
      case PrismaDeviceStatus.SAFE:
      case PrismaDeviceStatus.WATCHING:
      default:
        return 'ACTIVE';
    }
  }

  private maskPhone(phone?: string | null) {
    if (!phone) return null;
    const trimmed = phone.replace(/\s+/g, '');
    if (trimmed.length <= 4) return trimmed;
    return `${'*'.repeat(Math.max(0, trimmed.length - 4))}${trimmed.slice(-4)}`;
  }

  private maskIdentifier(value?: string | null, fallbackLast4?: string | null) {
    const source = value || fallbackLast4;
    if (!source) return null;
    const last4 = source.slice(-4);
    return `****${last4}`;
  }

  private toEntity(device: any): DeviceEntity {
    const identifiers = device.identifiers || [];
    const identifierLast4 = (type: IdentifierType) =>
      identifiers.find((identifier: any) => identifier.type === type)?.last4 || null;

    return {
      id: device.id,
      userId: device.userId,
      deviceType: device.deviceType || 'other',
      brand: device.manufacturer || null,
      modelNumber: device.model || '',
      serialNumber: null,
      imeiMasked: this.maskIdentifier(device.imei, identifierLast4(IdentifierType.IMEI)),
      meidMasked: this.maskIdentifier(device.meid, identifierLast4(IdentifierType.MEID)),
      esnMasked: this.maskIdentifier(device.esn, identifierLast4(IdentifierType.ESN)),
      status: this.mapBackendStatus(device.status),
      photoUrl: device.photoUrl || null,
      proofOfPurchaseUrl: device.proofUrl || null,
      createdAt: device.createdAt.toISOString(),
      updatedAt: device.updatedAt.toISOString(),
    };
  }
}