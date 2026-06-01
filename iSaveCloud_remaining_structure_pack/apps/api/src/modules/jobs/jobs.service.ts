import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';

@Injectable()
export class JobsService {
  private connection = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', { maxRetriesPerRequest: null });
  private queues = new Map<string, Queue>();
  private getQueue(name: string) {
    if (!this.queues.has(name)) this.queues.set(name, new Queue(name, { connection: this.connection }));
    return this.queues.get(name)!;
  }
  enqueueFileProcessing(data: unknown) { return this.getQueue('file-processing').add('process-file', data); }
  enqueueBackup(data: unknown) { return this.getQueue('backup').add('run-backup', data); }
  enqueueNotification(data: unknown) { return this.getQueue('notifications').add('send-notification', data); }
  enqueueCleanup(data: unknown) { return this.getQueue('cleanup').add('cleanup', data); }
  enqueueQuotaRefresh(data: unknown) { return this.getQueue('quota').add('refresh-quota', data); }
}
