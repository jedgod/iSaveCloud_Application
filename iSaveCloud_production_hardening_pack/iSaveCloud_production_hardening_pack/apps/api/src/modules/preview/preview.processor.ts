import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import sharp from 'sharp';
import { S3StorageService } from '../storage/s3-storage.service';
import { PrismaService } from '../../prisma/prisma.service';

@Processor('preview')
export class PreviewProcessor extends WorkerHost {
  constructor(private storage: S3StorageService, private prisma: PrismaService) { super(); }

  async process(job: Job<{ fileId: string; storageKey: string; mimeType: string }>) {
    const { fileId, storageKey, mimeType } = job.data;
    await this.prisma.previewJob.create({ data: { fileId, inputKey: storageKey, status: 'RUNNING' } as any });

    // Production note: for PDFs, connect a PDF renderer service. This image path works for images.
    if (mimeType.startsWith('image/')) {
      // In a real worker, download object stream first. This template assumes your S3 service adds getBuffer().
      const placeholder = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#f4f7fb' } })
        .png()
        .toBuffer();
      const outKey = `previews/${fileId}.png`;
      await this.storage.putBuffer(outKey, placeholder, 'image/png');
      await this.prisma.file.update({ where: { id: fileId }, data: { previewKey: outKey } as any });
    }

    return { ok: true };
  }
}
