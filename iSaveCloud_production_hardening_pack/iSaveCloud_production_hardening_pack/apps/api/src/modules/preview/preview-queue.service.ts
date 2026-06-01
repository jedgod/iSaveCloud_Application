import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class PreviewQueueService {
  constructor(@InjectQueue('preview') private readonly queue: Queue) {}

  async enqueue(fileId: string, storageKey: string, mimeType: string) {
    if (!mimeType.startsWith('image/') && mimeType !== 'application/pdf') return { skipped: true };
    await this.queue.add('generate-preview', { fileId, storageKey, mimeType }, { attempts: 3, backoff: { type: 'exponential', delay: 5000 } });
    return { queued: true };
  }
}
