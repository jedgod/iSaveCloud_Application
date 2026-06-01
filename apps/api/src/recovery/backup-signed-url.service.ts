import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

@Injectable()
export class BackupSignedUrlService {
  private readonly s3 = new S3Client({
    region: process.env.AWS_REGION ?? "us-east-1",
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "",
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "",
    },
  });

  constructor(private readonly prisma: PrismaService) {}

  async createDownloadUrl(userId: string, backupId: string) {
    const backup = await this.prisma.deviceBackup.findFirst({
      where: { id: backupId, userId },
    });

    if (!backup) throw new NotFoundException("Backup not found");

    const bucket = process.env.BACKUP_BUCKET_NAME ?? "isavecloud-backups";

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: backup.fileKey,
    });

    const downloadUrl = await getSignedUrl(this.s3, command, {
      expiresIn: 600,
    });

    return {
      backupId,
      encrypted: backup.encrypted,
      checksum: backup.checksum,
      expiresInSeconds: 600,
      downloadUrl,
    };
  }
}
