import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateRevealSessionDto } from './dto';

@Injectable()
export class SecureRevealService {
  constructor(private prisma: PrismaService) {}

  async createSession(userId: string, dto: CreateRevealSessionDto) {
    // Production: verify biometric assertion, passkey challenge, or TOTP before creating this session.
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const session = await this.prisma.secureRevealSession.create({
      data: { userId, deviceId: dto.deviceId, purpose: dto.purpose, expiresAt }
    });
    await this.prisma.auditLog.create({ data: { userId, action: 'SECURE_REVEAL_SESSION_CREATED', entity: 'SecureRevealSession', entityId: session.id } });
    return { revealSessionId: session.id, expiresAt };
  }

  async revealDeviceIdentifiers(userId: string, sessionId: string, deviceId: string) {
    const session = await this.prisma.secureRevealSession.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== userId || session.expiresAt < new Date() || session.usedAt) throw new ForbiddenException('Reveal session expired or invalid');

    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, userId },
      include: { identifiers: true }
    });
    if (!device) throw new NotFoundException('Device not found');

    await this.prisma.secureRevealSession.update({ where: { id: sessionId }, data: { usedAt: new Date() } });
    await this.prisma.auditLog.create({ data: { userId, action: 'DEVICE_IDENTIFIERS_REVEALED', entity: 'Device', entityId: device.id } });

    // Production: decrypt ciphertext using KMS/libsodium. This starter returns metadata-safe placeholders.
    return {
      deviceId: device.id,
      identifiers: device.identifiers.map((item) => ({
        id: item.id,
        type: item.type,
        last4: item.last4,
        value: `••••••••${item.last4 ?? 'demo'}`
      }))
    };
  }
}
