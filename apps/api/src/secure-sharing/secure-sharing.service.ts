import { Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class SecureSharingService {
  constructor(private prisma: PrismaService) {}

  private code() {
    return `SHR-${randomBytes(5).toString("hex").toUpperCase()}`;
  }

  private hash(value: string) {
    return createHash("sha256").update(value).digest("hex");
  }

  private async markExpiredShares() {
    await this.prisma.secureShare.updateMany({
      where: {
        status: "ACTIVE",
        expiresAt: { lt: new Date() },
      },
      data: { status: "EXPIRED" },
    });
  }

  async listShares() {
    await this.markExpiredShares();

    return this.prisma.secureShare.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        events: {
          orderBy: { createdAt: "desc" },
          take: 5,
        },
      },
    });
  }

  async createShare(body: any) {
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + Number(body.expiresInHours ?? 48));

    const passcode = body.passcode ?? randomBytes(3).toString("hex").toUpperCase();

    const share = await this.prisma.secureShare.create({
      data: {
        shareCode: this.code(),
        resourceName: String(body.resourceName ?? "Evidence folder"),
        resourceType: String(body.resourceType ?? "Evidence folder"),
        recipientEmail: String(body.recipientEmail ?? ""),
        accessPolicy: String(body.accessPolicy ?? "View only + watermark"),
        expiresAt,
        passcodeHash: this.hash(passcode),
        otpRequired: Boolean(body.otpRequired),
        watermark: Boolean(body.watermark ?? true),
        downloadAllowed: Boolean(body.downloadAllowed),
        events: {
          create: {
            action: "SHARE_CREATED",
            result: "SUCCESS",
            metadata: {
              recipientEmail: body.recipientEmail,
              accessPolicy: body.accessPolicy,
            },
          },
        },
      },
    });

    return {
      ...share,
      oneTimePasscode: passcode,
      secureUrl: `${process.env.PUBLIC_WEB_URL ?? "http://localhost:3000"}/share/${share.shareCode}`,
    };
  }

  async revokeShare(id: string) {
    const share = await this.prisma.secureShare.findUnique({ where: { id } });
    if (!share) throw new NotFoundException("Share not found");

    return this.prisma.secureShare.update({
      where: { id },
      data: {
        status: "REVOKED",
        events: {
          create: {
            action: "SHARE_REVOKED",
            result: "SUCCESS",
          },
        },
      },
    });
  }

  async extendShare(id: string, hours = 48) {
    const share = await this.prisma.secureShare.findUnique({ where: { id } });
    if (!share) throw new NotFoundException("Share not found");

    const expiresAt = new Date(share.expiresAt);
    expiresAt.setHours(expiresAt.getHours() + hours);

    return this.prisma.secureShare.update({
      where: { id },
      data: {
        expiresAt,
        status: "ACTIVE",
        events: {
          create: {
            action: "SHARE_EXTENDED",
            result: "SUCCESS",
            metadata: { hours },
          },
        },
      },
    });
  }

  async getLiveSummary() {
    await this.markExpiredShares();

    const [active, expired, revoked, total] = await Promise.all([
      this.prisma.secureShare.count({ where: { status: "ACTIVE" } }),
      this.prisma.secureShare.count({ where: { status: "EXPIRED" } }),
      this.prisma.secureShare.count({ where: { status: "REVOKED" } }),
      this.prisma.secureShare.count(),
    ]);

    return {
      active,
      expired,
      revoked,
      total,
      updatedAt: new Date(),
    };
  }
}
