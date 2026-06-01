import { Worker } from 'bullmq';
export const aiWorker = new Worker('ai-file-intelligence', async (job) => {
    const { fileId, task } = job.data;
    switch (task) {
        case 'ANALYZE_FILE':
            return { fileId, analyzed: true };
        case 'GENERATE_PREVIEW':
            return { fileId, previewGenerated: true };
        case 'OCR':
            return { fileId, ocrCompleted: true };
        default:
            throw new Error(`Unknown AI worker task: ${task}`);
    }
}, { connection: { url: process.env.REDIS_URL || 'redis://localhost:6379' } });
aiWorker.on('completed', (job) => {
    console.log(`[AI Worker] completed ${job.id}`);
});
aiWorker.on('failed', (job, err) => {
    console.error(`[AI Worker] failed ${job?.id}`, err);
});
//# sourceMappingURL=ai.worker.js.map