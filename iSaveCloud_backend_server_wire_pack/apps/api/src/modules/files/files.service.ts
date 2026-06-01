import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { PrismaService } from "../../prisma/prisma.service.js";
import { StorageService } from "./storage.service.js";

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService
  ) {}

  list(userId: string, folderId?: string) {
    return this.prisma.fileAsset.findMany({
      where: {
        ownerId: userId,
        folderId: folderId || null,
        deletedAt: null
      },
      orderBy: { createdAt: "desc" }
    });
  }

  async createUploadUrl(userId: string, input: { fileName: string; contentType: string; size: number; folderId?: string }) {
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

  async completeUpload(userId: string, id: string) {
    const file = await this.findOwnedFile(userId, id);
    return this.prisma.fileAsset.update({
      where: { id: file.id },
      data: { status: "READY" }
    });
  }

  async downloadUrl(userId: string, id: string) {
    const file = await this.findOwnedFile(userId, id);
    const downloadUrl = await this.storage.createDownloadUrl(file.storageKey);
    return { downloadUrl, expiresInSeconds: 900 };
  }

  async trash(userId: string, id: string) {
    const file = await this.findOwnedFile(userId, id);
    return this.prisma.fileAsset.update({
      where: { id: file.id },
      data: { deletedAt: new Date() }
    });
  }

  private async findOwnedFile(userId: string, id: string) {
    const file = await this.prisma.fileAsset.findUnique({ where: { id } });
    if (!file) throw new NotFoundException("File not found");
    if (file.ownerId !== userId) throw new ForbiddenException("Not your file");
    return file;
  }
}
