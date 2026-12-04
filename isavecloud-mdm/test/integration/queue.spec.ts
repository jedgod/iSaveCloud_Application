import 'reflect-metadata';
import {Queue} from 'bullmq';
import IORedis from 'ioredis';
import {Test} from '@nestjs/testing';
import {AppModule} from '../../src/app.module';
import {DISPATCH_QUEUE, DISPATCH_QUEUE_NAME, DEAD_LETTER_QUEUE_NAME} from '../../src/mdm/commands/dispatch-queue';
import {DispatcherService, RetryableDispatchError} from '../../src/mdm/commands/dispatcher.service';
import {testEnv} from '../helpers/world';

jest.setTimeout(60_000);

const REDIS = 'redis://127.0.0.1:6379/14'; // a scratch database index; flushed by this test only
const INSPECT = {host: '127.0.0.1', port: 6379, db: 14}; // BullMQ owns (and closes) connections it creates from options, so inspection queues get their own

async function until(check: () => Promise<boolean> | boolean, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('condition not reached in time');
}

describe('BullMQ dispatch wiring (real Redis)', () => {
  const calls: Record<string, number> = {};
  const deadLettered: string[] = [];
  let behaviour: (id: string, attempt: number) => Promise<void> = async () => undefined;
  let app: Awaited<ReturnType<ReturnType<typeof Test.createTestingModule>['compile']>>;
  let admin: IORedis;
  let queue: {enqueue(id: string, round?: number): Promise<void>};

  beforeAll(async () => {
    testEnv();
    Object.assign(process.env, {REDIS_URL: REDIS, MDM_WORKERS: 'on', MDM_RETRY_BASE_MS: '30'});
    admin = new IORedis(REDIS, {maxRetriesPerRequest: null});
    await admin.flushdb();
    const fake = {
      dispatch: async (id: string) => {
        calls[id] = (calls[id] ?? 0) + 1;
        await behaviour(id, calls[id]);
      },
      deadLetter: async (id: string) => void deadLettered.push(id),
    };
    app = await Test.createTestingModule({imports: [AppModule]}).overrideProvider(DispatcherService).useValue(fake).compile();
    await app.init();
    queue = app.get(DISPATCH_QUEUE);
  });

  afterAll(async () => {
    await app?.close();
    await admin.flushdb();
    await admin.quit();
    delete process.env.REDIS_URL;
  });

  it('a queued command reaches the dispatcher through Redis', async () => {
    behaviour = async () => undefined;
    await queue.enqueue('cmd-ok');
    await until(() => calls['cmd-ok'] === 1);
    expect(deadLettered).not.toContain('cmd-ok');
  });

  it('retries a retryable failure with backoff and then succeeds', async () => {
    behaviour = async (_id, attempt) => {
      if (attempt < 3) throw new RetryableDispatchError('APNs 429');
    };
    await queue.enqueue('cmd-retry');
    await until(() => calls['cmd-retry'] === 3);
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(calls['cmd-retry']).toBe(3); // no more attempts after success
    expect(deadLettered).not.toContain('cmd-retry');
  });

  it('gives up after the bounded number of attempts, dead-letters the job and fails the command', async () => {
    behaviour = async () => {
      throw new RetryableDispatchError('provider down');
    };
    await queue.enqueue('cmd-dead');
    await until(() => deadLettered.includes('cmd-dead'));
    expect(calls['cmd-dead']).toBe(5);
    const dlq = new Queue(DEAD_LETTER_QUEUE_NAME, {connection: INSPECT});
    await until(async () => (await dlq.getJobCounts('waiting', 'delayed', 'active', 'completed')).waiting >= 1);
    const jobs = await dlq.getJobs(['waiting']);
    expect(jobs.map(job => job.data.commandId)).toContain('cmd-dead');
    await dlq.close();
  });

  it('announcing the same round twice runs the command once; a later round is a new job', async () => {
    behaviour = async () => undefined;
    await Promise.all([queue.enqueue('cmd-dup', 0), queue.enqueue('cmd-dup', 0), queue.enqueue('cmd-dup', 0)]);
    await until(() => calls['cmd-dup'] === 1);
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(calls['cmd-dup']).toBe(1);
    await queue.enqueue('cmd-dup', 1);
    await until(() => calls['cmd-dup'] === 2);
  });

  it('uses the dedicated queue names', async () => {
    const q = new Queue(DISPATCH_QUEUE_NAME, {connection: INSPECT});
    expect((await q.getJobCounts()).failed).toBe(1); // only cmd-dead ever failed permanently
    await q.close();
  });
});
