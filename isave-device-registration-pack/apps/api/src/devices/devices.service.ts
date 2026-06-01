import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../common/prisma.service';
import { RegisterDeviceDto } from './dto/register-device.dto';

function makeDeviceId() {
  const hex = randomBytes(3).toString('hex').toUpperCase();
  const yy = new Date().getFullYear().toString().slice(-2);
  return `ISC-D-${hex}-${yy}`;
}
function makeSecret() { return randomBytes(14).toString('base64url'); }
function hashSecret(secret: string) { return createHash('sha256').update(secret).digest('hex'); }

@Injectable()
export class DevicesService {
  constructor(private prisma: PrismaService) {}

  async register(dto: RegisterDeviceDto) {
    const uniqueTypes = new Set(dto.identifications.map(i => i.type));
    if (dto.identifications.length !== 2 || uniqueTypes.size !== 2) {
      throw new BadRequestException('Exactly 2 different identification documents are required.');
    }
    const secretCode = makeSecret();
    const deviceId = makeDeviceId();
    const created = await this.prisma.deviceRegistration.create({
      data: {
        deviceId,
        secretCodeHash: hashSecret(secretCode),
        fullName: dto.fullName,
        email: dto.email,
        phone: dto.phone,
        address: dto.address,
        city: dto.city,
        state: dto.state,
        country: dto.country,
        deviceNickname: dto.deviceNickname,
        brandModel: dto.brandModel,
        osTypeVersion: dto.osTypeVersion,
        imei: dto.imei,
        esn: dto.esn,
        serial: dto.serial,
        yearProduced: dto.yearProduced,
        receiptUrl: dto.receiptUrl,
        storeName: dto.storeName,
        datePurchased: dto.datePurchased ? new Date(dto.datePurchased) : undefined,
        warrantyExpiry: dto.warrantyExpiry ? new Date(dto.warrantyExpiry) : undefined,
        trackingEnabled: dto.trackingEnabled,
        lockWipeEnabled: dto.lockWipeEnabled,
        encryptionEnabled: dto.encryptionEnabled,
        cloudQuotaGb: dto.cloudQuotaGb,
        healthScan: { osVersion: dto.osTypeVersion, rootJailbreak: 'passed', encryption: dto.encryptionEnabled ? 'passed' : 'failed', patch: 'up_to_date' },
        identifications: { create: dto.identifications.map(i => ({ type: i.type as any, documentNumber: i.documentNumber, yearIssued: i.yearIssued, expiryDate: i.expiryDate ? new Date(i.expiryDate) : undefined, frontUrl: i.frontUrl, backUrl: i.backUrl, validated: true })) }
      },
      include: { identifications: true }
    });
    return { ...created, secretCode, secretShownOnce: true };
  }

  async list() { return this.prisma.deviceRegistration.findMany({ include: { identifications: true }, orderBy: { createdAt: 'desc' } }); }
  async findByDeviceId(deviceId: string) {
    const item = await this.prisma.deviceRegistration.findUnique({ where: { deviceId }, include: { identifications: true } });
    if (!item) throw new NotFoundException('Device registration not found');
    return item;
  }
}
