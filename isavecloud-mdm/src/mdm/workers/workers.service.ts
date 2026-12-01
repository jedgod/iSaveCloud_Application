import {Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy} from '@nestjs/common';
import {Queue, Worker} from 'bullmq';
import IORedis from 'ioredis';
import {OutboxService} from '../../common/outbox.service';
import {PrismaService} from '../../common/prisma.service';
import {PLATFORM_BRIDGE, PlatformBridge} from '../../platform/platform-bridge.client';
import {AndroidMdmService} from '../android/android-mdm.service';
import {CommandLifecycleService} from '../commands/command-lifecycle.service';
import {DEAD_LETTER_QUEUE_NAME, DISPATCH_QUEUE, DISPATCH_QUEUE_NAME, DispatchQueue, InlineDispatchQueue} from '../commands/dispatch-queue';
import {DispatcherService} from '../commands/dispatcher.service';
import {ExpiryMonitorService} from '../ops/expiry-monitor.service';

const SWEEP_EVERY_MS = 60_000;
const WAKE_EVERY_MS = 2 * 60_000;
const MAX_WAKES = 10;

/**
 * Background work. With REDIS_URL set, commands are consumed by a BullMQ worker (bounded retries, exponential backoff, dead-letter queue) and the
 * periodic sweeps are repeatable jobs, so only one instance runs each. Without Redis (development) the same code runs in-process.
 * Every sweep is idempotent: running it twice, or from two instances, is harmless.
 */
@Injectable()
export class WorkersService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WorkersService.name);
  private timers: NodeJS.Timeout[] = [];
  private lastExpiryScan = 0;
  private closers: Array<() => Promise<unknown>> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: DispatcherService,
    private readonly lifecycle: CommandLifecycleService,
    private readonly outbox: OutboxService,
    private readonly android: AndroidMdmService,
    private readonly expiry: ExpiryMonitorService,
    @Inject(PLATFORM_BRIDGE) private readonly bridge: PlatformBridge,
    @Inject(DISPATCH_QUEUE) private readonly queue: DispatchQueue,
  ) {}

  async onApplicationBootstrap() {
    if (process.env.MDM_WORKERS === 'off') return;
    if (this.queue instanceof InlineDispatchQueue) this.queue.bind(id => this.dispatcher.dispatch(id));
    if (process.env.REDIS_URL) await this.startBull();
    this.timers.push(setInterval(() => void this.sweep(), SWEEP_EVERY_MS).unref());
  }

  async onModuleDestroy() {
    this.timers.forEach(clearInterval);
    await Promise.all(this.closers.map(close => close().catch(() => undefined)));
  }

  private async startBull() {
    const connection = new IORedis(process.env.REDIS_URL as string, {maxRetriesPerRequest: null});
    const dlq = new Queue(DEAD_LETTER_QUEUE_NAME, {connection});
    const worker = new Worker(DISPATCH_QUEUE_NAME, async (job: {data: {commandId: string}}) => this.dispatcher.dispatch(String(job.data.commandId)), {connection, concurrency: 5});
    worker.on('failed', (job: {attemptsMade: number; opts: {attempts?: number}; data: {commandId: string}} | undefined, error: Error) => {
      // After the last attempt: park the job for an operator and fail the command so the customer sees a real outcome rather than "queued forever".
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        void dlq.add('dead', {commandId: job.data.commandId, reason: error.message}, {removeOnComplete: false});
        void this.dispatcher.deadLetter(String(job.data.commandId), error.message);
      }
    });
    this.closers.push(() => worker.close(), () => dlq.close(), async () => connection.disconnect());
    this.logger.log('BullMQ dispatch worker started');
  }

  /** One pass of the periodic duties. Public so tests (and an operator endpoint) can run it deterministically. */
  async sweep(): Promise<{expired: number; polled: number; relayed: number; rewoken: number}> {
    const result = {expired: 0, polled: 0, relayed: 0, rewoken: 0};
    try {
      result.expired = await this.lifecycle.expireDue();
      result.polled = await this.android.pollOpenOperations();
      result.rewoken = await this.rewake();
      result.relayed = await this.relayOutbox();
      // Provider credential expiry is checked hourly, and once at start-up (lastExpiryScan = 0).
      if (Date.now() - this.lastExpiryScan > 3_600_000) {
        this.lastExpiryScan = Date.now();
        await this.expiry.scan().catch(error => this.logger.error(`Credential expiry scan failed: ${(error as Error).message}`));
      }
    } catch (error) {
      this.logger.error(`Sweep failed: ${(error as Error).message}`);
    }
    return result;
  }

  /**
   * Reconciliation: a command that is still QUEUED (Redis was down, the device was offline, a push was lost) is announced again, at most once
   * every two minutes and at most MAX_WAKES times; after that it simply waits for the device or for its expiry. Each round is its own queue job.
   */
  private async rewake(): Promise<number> {
    const now = new Date();
    const due = await this.prisma.asSystem(tx =>
      tx.mdmCommand.findMany({
        where: {
          status: 'QUEUED', expiresAt: {gt: now}, attempts: {lt: MAX_WAKES},
          AND: [{OR: [{nextAttemptAt: null}, {nextAttemptAt: {lte: now}}]}, {OR: [{lastWakeAt: null}, {lastWakeAt: {lt: new Date(now.getTime() - WAKE_EVERY_MS)}}]}],
        },
        orderBy: {queuedAt: 'asc'}, take: 100, select: {id: true, attempts: true},
      }),
    );
    for (const row of due) await this.queue.enqueue(row.id, row.attempts);
    return due.length;
  }

  async relayOutbox(): Promise<number> {
    const rows = await this.outbox.claim();
    let delivered = 0;
    for (const row of rows) {
      try {
        await this.bridge.send(row.topic, {...row.payload, dedupeKey: row.dedupeKey, tenantId: row.tenantId});
        await this.outbox.markDelivered(row.id);
        delivered++;
      } catch (error) {
        await this.outbox.markFailed(row, (error as Error).message);
      }
    }
    return delivered;
  }
}
