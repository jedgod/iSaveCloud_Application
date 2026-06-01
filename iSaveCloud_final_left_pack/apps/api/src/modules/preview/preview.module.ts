import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PreviewQueueService } from './preview-queue.service';
import { PreviewProcessor } from './preview.processor';
import { S3StorageService } from '../storage/s3-storage.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'preview' })],
  providers: [PreviewQueueService, PreviewProcessor, S3StorageService],
  exports: [PreviewQueueService],
})
export class PreviewModule {}
