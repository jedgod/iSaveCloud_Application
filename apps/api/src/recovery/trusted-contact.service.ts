import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CreateTrustedContactDto } from "./dto/create-trusted-contact.dto";

@Injectable()
export class TrustedContactService {
  constructor(private readonly prisma: PrismaService) {}

  create(userId: string, dto: CreateTrustedContactDto) {
    return this.prisma.trustedContact.create({
      data: {
        userId,
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        relationship: dto.relationship,
        notifyOnRecovery: dto.notifyOnRecovery ?? true,
      },
    });
  }

  list(userId: string) {
    return this.prisma.trustedContact.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
  }

  async notifyTrustedContacts(userId: string, caseId: string) {
    const contacts = await this.prisma.trustedContact.findMany({
      where: {
        userId,
        notifyOnRecovery: true,
      },
    });

    return {
      sent: contacts.length,
      contacts,
      caseId,
      message:
        "Notification placeholder. Connect this to SendGrid, Twilio, Firebase, or your notification module.",
    };
  }
}
