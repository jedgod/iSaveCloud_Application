import { Queue, Worker, JobsOptions } from 'bullmq';
import IORedis from 'ioredis';

export const connection = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', { maxRetriesPerRequest: null });
export const queueNames = ['file-processing','backup','notifications','cleanup','quota'] as const;
export type QueueName = typeof queueNames[number];
export const queues = Object.fromEntries(queueNames.map(name => [name, new Queue(name, { connection })])) as Record<QueueName, Queue>;
export function addJob(queue: QueueName, name: string, data: unknown, opts?: JobsOptions) { return queues[queue].add(name, data, { attempts: 3, backoff: { type: 'exponential', delay: 3000 }, removeOnComplete: 1000, removeOnFail: 5000, ...opts }); }
export function createWorker(queue: QueueName, handler: (job: any) => Promise<void>) { return new Worker(queue, handler, { connection, concurrency: Number(process.env.WORKER_CONCURRENCY || 5) }); }
