import { Injectable } from "@nestjs/common";
import crypto from "crypto";
import { PrismaService } from "../../prisma/prisma.service.js";

@Injectable()
export class VaultService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.vaultItem.findMany({
      where: { ownerId: userId },
      select: {
        id: true,
        title: true,
        category: true,
        createdAt: true,
        updatedAt: true
      },
      orderBy: { createdAt: "desc" }
    });
  }

  async create(userId: string, input: { title: string; category: string; secret: string }) {
    const encrypted = this.encrypt(input.secret);
    return this.prisma.vaultItem.create({
      data: {
        ownerId: userId,
        title: input.title,
        category: input.category,
        encryptedPayload: encrypted.payload,
        iv: encrypted.iv,
        authTag: encrypted.authTag
      },
      select: {
        id: true,
        title: true,
        category: true,
        createdAt: true
      }
    });
  }

  async unlock(userId: string, _pin: string) {
    // Hook this to real PIN hash verification in production.
    const items = await this.prisma.vaultItem.findMany({ where: { ownerId: userId } });
    return items.map((item: { id: string; title: string; category: string; encryptedPayload: string; iv: string; authTag: string }) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      secret: this.decrypt(item.encryptedPayload, item.iv, item.authTag)
    }));
  }

  private key() {
    const raw = process.env.VAULT_MASTER_KEY_BASE64;
    if (raw) return Buffer.from(raw, "base64");
    return crypto.createHash("sha256").update("dev-vault-master-key").digest();
  }

  private encrypt(plain: string) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key(), iv);
    const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      payload: encrypted.toString("base64"),
      iv: iv.toString("base64"),
      authTag: authTag.toString("base64")
    };
  }

  private decrypt(payload: string, iv: string, authTag: string) {
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(authTag, "base64"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(payload, "base64")), decipher.final()]);
    return decrypted.toString("utf8");
  }
}
