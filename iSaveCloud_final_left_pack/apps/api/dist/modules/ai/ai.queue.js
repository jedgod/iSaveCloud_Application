import { Queue } from 'bullmq';
export const aiQueue = new Queue('ai-file-intelligence', {
    connection: { url: process.env.REDIS_URL || 'redis://localhost:6379' },
    defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
    },
});
export function enqueueFileAnalysis(fileId) {
    return aiQueue.add('analyze-file', {
        fileId,
        task: 'ANALYZE_FILE',
    });
}
//# sourceMappingURL=ai.queue.js.map