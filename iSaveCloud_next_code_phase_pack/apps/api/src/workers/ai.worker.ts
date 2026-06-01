import { Worker } from 'bullmq';
import IORedis from 'ioredis';

const connection = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
});

export const aiWorker = new Worker(
  'ai-file-intelligence',
  async (job) => {
    const { fileId, task } = job.data;

    switch (task) {
      case 'ANALYZE_FILE':
        // Call internal AiService in production via Nest standalone app context.
        return { fileId, analyzed: true };
      case 'GENERATE_PREVIEW':
        return { fileId, previewGenerated: true };
      case 'OCR':
        return { fileId, ocrCompleted: true };
      default:
        throw new Error(`Unknown AI worker task: ${task}`);
    }
  },
  { connection },
);

aiWorker.on('completed', (job) => {
  console.log(`[AI Worker] completed ${job.id}`);
});

aiWorker.on('failed', (job, err) => {
  console.error(`[AI Worker] failed ${job?.id}`, err);
});
