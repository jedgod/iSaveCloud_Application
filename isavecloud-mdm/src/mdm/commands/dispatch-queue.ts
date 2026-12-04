import {Injectable, Logger, OnModuleDestroy} from '@nestjs/common';
import {Queue} from 'bullmq';
import IORedis from 'ioredis';

/** Where freshly queued commands are announced to workers. */
export interface DispatchQueue {
  /** `round` distinguishes successive wake-up rounds for the same command (the first is 0). */
  enqueue(commandId: string, round?: number): Promise<void>;
}
export const DISPATCH_QUEUE = Symbol('DISPATCH_QUEUE');
export const DISPATCH_QUEUE_NAME = 'mdm-dispatch';
export const DEAD_LETTER_QUEUE_NAME = 'mdm-dispatch-dlq';

export const dispatchJobOptions = () => ({
  // Bounded retries with exponential backoff; after the last attempt the job moves to the dead-letter queue and the command is failed.
  attempts: 5,
  backoff: {type: 'exponential' as const, delay: Number(process.env.MDM_RETRY_BASE_MS ?? 5_000)},
  removeOnComplete: {age: 3600, count: 1000},
  removeOnFail: {age: 7 * 24 * 3600},
});

/** BullMQ producer. Job id = command id + round, so announcing the same round twice never produces two jobs, while a later round is a new job. */
@Injectable()
export class BullDispatchQueue implements DispatchQueue, OnModuleDestroy {
  private readonly logger = new Logger(BullDispatchQueue.name);
  private queue?: Queue;
  private connection?: IORedis;

  private async get() {
    if (!this.queue) {
      this.connection = new IORedis(process.env.REDIS_URL as string, {maxRetriesPerRequest: null});
      this.queue = new Queue(DISPATCH_QUEUE_NAME, {connection: this.connection});
    }
    return this.queue;
  }

  async enqueue(commandId: string, round = 0): Promise<void> {
    try {
      await (await this.get()).add('dispatch', {commandId}, {...dispatchJobOptions(), jobId: `${commandId}-${round}`});
    } catch (error) {
      // The command is already durable in PostgreSQL; the reconciliation sweep will pick it up even if Redis was briefly unavailable.
      this.logger.warn(`Could not announce command to the queue: ${(error as Error).message}`);
    }
  }

  async onModuleDestroy() {
    // BullMQ closes a connection it was handed along with the queue, so a second quit() would throw "Connection is closed" during shutdown.
    await this.queue?.close().catch(() => undefined);
    this.connection?.disconnect();
  }
}

/** Used when no Redis is configured (development, tests): the dispatcher is invoked directly, in this process. */
@Injectable()
export class InlineDispatchQueue implements DispatchQueue {
  private handler?: (commandId: string) => Promise<void>;
  readonly announced: string[] = [];
  bind(handler: (commandId: string) => Promise<void>) {
    this.handler = handler;
  }
  async enqueue(commandId: string, _round = 0): Promise<void> {
    this.announced.push(commandId);
    if (this.handler) setImmediate(() => void this.handler?.(commandId).catch(() => undefined));
  }
}
