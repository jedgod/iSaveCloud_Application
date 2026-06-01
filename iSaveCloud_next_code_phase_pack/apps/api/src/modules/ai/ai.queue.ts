import { Queue } from 'bullmq';
import IORedis from 'ioredis';

const connection = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
});

export const aiQueue = new Queue('ai-file-intelligence', {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  },
});

export function enqueueFileAnalysis(fileId: string) {
  return aiQueue.add('analyze-file', {
    fileId,
    task: 'ANALYZE_FILE',
  });
}
