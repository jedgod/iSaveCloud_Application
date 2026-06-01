import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { S3StorageService } from '../storage/s3-storage.service';
import { AuditService } from '../audit/audit.service';
import { PreviewQueueService } from '../preview/preview-queue.service';

@Injectable()
export class UploadsService {
  constructor(
    private prisma: PrismaService,
    private storage: S3StorageService,
    private audit: AuditService,
    private previews: PreviewQueueService,
  ) {}

  async initiate(userId: string, body: { fileName: string; mimeType: string; sizeBytes: number }) {
    const key = `users/${userId}/files/${randomUUID()}-${body.fileName}`;
    const provider = await this.storage.createMultipart(key, body.mimeType);
    const upload = await this.prisma.multipartUpload.create({
      data: {
        userId,
        fileName: body.fileName,
        mimeType: body.mimeType,
        sizeBytes: BigInt(body.sizeBytes),
        storageKey: key,
        providerUploadId: provider.uploadId,
      },
    });
    return { uploadId: upload.id, storageKey: key };
  }

  async getPartUrl(uploadId: string, partNumber: number) {
    const upload = await this.prisma.multipartUpload.findUniqueOrThrow({ where: { id: uploadId } });
    const url = await this.storage.presignPart(upload.storageKey, upload.providerUploadId, partNumber);
    await this.prisma.uploadPart.upsert({
      where: { multipartUploadId_partNumber: { multipartUploadId: uploadId, partNumber } },
      update: {},
      create: { multipartUploadId: uploadId, partNumber },
    });
    return { url, partNumber };
  }

  async complete(uploadId: string, parts: { ETag: string; PartNumber: number }[]) {
    const upload = await this.prisma.multipartUpload.findUniqueOrThrow({ where: { id: uploadId } });
    await this.storage.completeMultipart(upload.storageKey, upload.providerUploadId, parts);
    await this.prisma.multipartUpload.update({ where: { id: uploadId }, data: { status: 'COMPLETED' as any, completedAt: new Date() } });
    const file = await this.prisma.file.create({
      data: { userId: upload.userId, name: upload.fileName, mimeType: upload.mimeType, sizeBytes: upload.sizeBytes, storageKey: upload.storageKey } as any,
    });
    await this.previews.enqueue(file.id, upload.storageKey, upload.mimeType);
    await this.audit.record({ actorId: upload.userId, action: 'FILE_UPLOADED', entityType: 'File', entityId: file.id });
    return { fileId: file.id, status: 'COMPLETED' };
  }

  async abort(uploadId: string) {
    const upload = await this.prisma.multipartUpload.findUniqueOrThrow({ where: { id: uploadId } });
    await this.storage.abortMultipart(upload.storageKey, upload.providerUploadId);
    await this.prisma.multipartUpload.update({ where: { id: uploadId }, data: { status: 'ABORTED' as any } });
    return { status: 'ABORTED' };
  }
}
