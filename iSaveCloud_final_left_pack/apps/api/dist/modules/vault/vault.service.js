var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from "@nestjs/common";
import crypto from "crypto";
import { PrismaService } from "../../prisma/prisma.service.js";
let VaultService = class VaultService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    list(userId) {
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
    async create(userId, input) {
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
    async unlock(userId, _pin) {
        const items = await this.prisma.vaultItem.findMany({ where: { ownerId: userId } });
        return items.map((item) => ({
            id: item.id,
            title: item.title,
            category: item.category,
            secret: this.decrypt(item.encryptedPayload, item.iv, item.authTag)
        }));
    }
    key() {
        const raw = process.env.VAULT_MASTER_KEY_BASE64;
        if (raw)
            return Buffer.from(raw, "base64");
        return crypto.createHash("sha256").update("dev-vault-master-key").digest();
    }
    encrypt(plain) {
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
    decrypt(payload, iv, authTag) {
        const decipher = crypto.createDecipheriv("aes-256-gcm", this.key(), Buffer.from(iv, "base64"));
        decipher.setAuthTag(Buffer.from(authTag, "base64"));
        const decrypted = Buffer.concat([decipher.update(Buffer.from(payload, "base64")), decipher.final()]);
        return decrypted.toString("utf8");
    }
};
VaultService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [PrismaService])
], VaultService);
export { VaultService };
//# sourceMappingURL=vault.service.js.map