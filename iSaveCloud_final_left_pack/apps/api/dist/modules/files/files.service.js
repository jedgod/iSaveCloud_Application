var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { PrismaService } from "../../prisma/prisma.service.js";
import { StorageService } from "./storage.service.js";
let FilesService = class FilesService {
    prisma;
    storage;
    constructor(prisma, storage) {
        this.prisma = prisma;
        this.storage = storage;
    }
    list(userId, folderId) {
        return this.prisma.fileAsset.findMany({
            where: {
                ownerId: userId,
                folderId: folderId || null,
                deletedAt: null
            },
            orderBy: { createdAt: "desc" }
        });
    }
    async createUploadUrl(userId, input) {
        const id = randomUUID();
        const key = `${userId}/${id}/${input.fileName}`;
        const uploadUrl = await this.storage.createUploadUrl(key, input.contentType);
        const file = await this.prisma.fileAsset.create({
            data: {
                id,
                ownerId: userId,
                folderId: input.folderId || null,
                name: input.fileName,
                mimeType: input.contentType,
                size: input.size,
                storageKey: key,
                status: "PENDING"
            }
        });
        return { file, uploadUrl, method: "PUT", expiresInSeconds: 900 };
    }
    async completeUpload(userId, id) {
        const file = await this.findOwnedFile(userId, id);
        return this.prisma.fileAsset.update({
            where: { id: file.id },
            data: { status: "READY" }
        });
    }
    async downloadUrl(userId, id) {
        const file = await this.findOwnedFile(userId, id);
        const downloadUrl = await this.storage.createDownloadUrl(file.storageKey);
        return { downloadUrl, expiresInSeconds: 900 };
    }
    async trash(userId, id) {
        const file = await this.findOwnedFile(userId, id);
        return this.prisma.fileAsset.update({
            where: { id: file.id },
            data: { deletedAt: new Date() }
        });
    }
    async findOwnedFile(userId, id) {
        const file = await this.prisma.fileAsset.findUnique({ where: { id } });
        if (!file)
            throw new NotFoundException("File not found");
        if (file.ownerId !== userId)
            throw new ForbiddenException("Not your file");
        return file;
    }
};
FilesService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [PrismaService,
        StorageService])
], FilesService);
export { FilesService };
//# sourceMappingURL=files.service.js.map