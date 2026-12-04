import {BadRequestException, Injectable, Logger} from '@nestjs/common';
import {randomUUID} from 'crypto';
import {PrismaService} from '../../common/prisma.service';

const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 8;
const MAX_BACKOFF_MS = 15 * 60_000;

export type AndroidEventLease = {
  eventId: string;
  owner: string;
  token: string;
  expiresAt: Date;
};

export type AndroidEventClaim =
  | {state: 'CLAIMED'; lease: AndroidEventLease}
  | {state: 'PROCESSED' | 'DEAD_LETTER' | 'BUSY' | 'RETRY_LATER'};

type EventRow = {
  status: string;
  attempt_count: number;
  max_attempts: number;
  lease_active: boolean;
  retry_ready: boolean;
};

@Injectable()
export class AndroidEventLeaseService {
  private readonly logger = new Logger(AndroidEventLeaseService.name);

  constructor(private readonly prisma: PrismaService) {}

  async claim(eventId: string, eventType: string, owner: string): Promise<AndroidEventClaim> {
    if (!eventId || eventId.length > 255 || !owner || owner.length > 255) {
      throw new BadRequestException('Invalid Android provider event id or worker id');
    }
    const token = randomUUID();
    return this.prisma.asSystem(async tx => {
      await tx.$executeRaw`
        INSERT INTO mdm.provider_event (id, source, event_type)
        VALUES (${eventId}, 'android-pubsub', ${eventType || 'UNKNOWN'})
        ON CONFLICT (id) DO NOTHING
      `;

      // Serialize claims in PostgreSQL. The lease token fences out a worker
      // whose lease expired and was reclaimed by another request.
      const rows = await tx.$queryRaw<EventRow[]>`
        SELECT status, attempt_count, max_attempts,
               lease_expires_at > clock_timestamp() AS lease_active,
               next_attempt_at <= clock_timestamp() AS retry_ready
          FROM mdm.provider_event
         WHERE id = ${eventId}
         FOR UPDATE
      `;
      const row = rows[0];
      if (!row) throw new Error('ANDROID_EVENT_MISSING_AFTER_REGISTER');
      if (row.status === 'PROCESSED') return {state: 'PROCESSED'};
      if (row.status === 'DEAD_LETTER') return {state: 'DEAD_LETTER'};
      if (row.status === 'PROCESSING' && row.lease_active) return {state: 'BUSY'};
      if (!row.retry_ready) return {state: 'RETRY_LATER'};
      if (row.attempt_count >= row.max_attempts) {
        await tx.$executeRaw`
          UPDATE mdm.provider_event
             SET status = 'DEAD_LETTER', lease_owner = NULL,
                 lease_token = NULL, lease_expires_at = NULL,
                 updated_at = clock_timestamp()
           WHERE id = ${eventId}
        `;
        return {state: 'DEAD_LETTER'};
      }

      const claimed = await tx.$queryRaw<Array<{lease_expires_at: Date}>>`
        UPDATE mdm.provider_event
           SET status = 'PROCESSING', attempt_count = attempt_count + 1,
               lease_owner = ${owner}, lease_token = ${token}::uuid,
               lease_expires_at = clock_timestamp() + (${LEASE_MS} * INTERVAL '1 millisecond'),
               processing_started_at = clock_timestamp(), updated_at = clock_timestamp(),
               last_error_code = NULL
         WHERE id = ${eventId}
         RETURNING lease_expires_at
      `;
      if (!claimed[0]) throw new Error('ANDROID_EVENT_CLAIM_FAILED');
      return {state: 'CLAIMED', lease: {eventId, owner, token, expiresAt: claimed[0].lease_expires_at}};
    });
  }

  async renew(lease: AndroidEventLease): Promise<boolean> {
    const rows = await this.prisma.asSystem(tx => tx.$queryRaw<Array<{id: string}>>`
      UPDATE mdm.provider_event
         SET lease_expires_at = clock_timestamp() + (${LEASE_MS} * INTERVAL '1 millisecond'), updated_at = clock_timestamp()
       WHERE id = ${lease.eventId} AND lease_owner = ${lease.owner}
         AND lease_token = ${lease.token}::uuid AND status = 'PROCESSING'
         AND lease_expires_at > clock_timestamp()
       RETURNING id
    `);
    return rows.length === 1;
  }

  async withHeartbeat<T>(lease: AndroidEventLease, operation: () => Promise<T>): Promise<T> {
    let stopped = false;
    let lost = false;
    let renewal: Promise<void> | null = null;
    const timer = setInterval(() => {
      if (stopped || renewal) return;
      renewal = this.renew(lease).then(ok => { if (!ok) lost = true; }).catch(() => { lost = true; }).finally(() => { renewal = null; });
    }, Math.floor(LEASE_MS / 3));
    timer.unref?.();
    try {
      const result = await operation();
      stopped = true;
      clearInterval(timer);
      if (renewal) await renewal;
      if (lost) throw new Error('ANDROID_EVENT_LEASE_LOST');
      return result;
    } finally {
      stopped = true;
      clearInterval(timer);
      if (renewal) await renewal;
    }
  }

  async complete(lease: AndroidEventLease): Promise<void> {
    const rows = await this.prisma.asSystem(tx => tx.$queryRaw<Array<{id: string}>>`
      UPDATE mdm.provider_event
         SET status = 'PROCESSED', processed_at = clock_timestamp(), lease_owner = NULL,
             lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL,
             updated_at = clock_timestamp()
       WHERE id = ${lease.eventId} AND lease_owner = ${lease.owner}
         AND lease_token = ${lease.token}::uuid AND status = 'PROCESSING'
         AND lease_expires_at > clock_timestamp()
       RETURNING id
    `);
    if (rows.length !== 1) throw new Error('ANDROID_EVENT_LEASE_LOST_BEFORE_COMPLETION');
  }

  async fail(lease: AndroidEventLease, error: unknown, retryable: boolean): Promise<'RETRY' | 'DEAD_LETTER' | 'LEASE_LOST'> {
    return this.prisma.asSystem(async tx => {
      const rows = await tx.$queryRaw<Array<{attempt_count: number; max_attempts: number}>>`
        SELECT attempt_count, max_attempts FROM mdm.provider_event
         WHERE id = ${lease.eventId} AND lease_owner = ${lease.owner}
           AND lease_token = ${lease.token}::uuid AND status = 'PROCESSING'
         FOR UPDATE
      `;
      if (rows.length !== 1) {
        this.logger.warn(`Ignoring failure from stale Android event worker (${lease.eventId}).`);
        return 'LEASE_LOST';
      }
      const {attempt_count: attempts, max_attempts: maximum} = rows[0];
      const status = !retryable || attempts >= maximum ? 'DEAD_LETTER' : 'RETRY';
      const delay = Math.min(1000 * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
      const errorCode = error instanceof Error ? error.name : 'PROCESSING_ERROR';
      await tx.$executeRaw`
        UPDATE mdm.provider_event
           SET status = ${status}, next_attempt_at = clock_timestamp() + (${delay} * INTERVAL '1 millisecond'),
               lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
               last_error_code = ${errorCode.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 100)},
               updated_at = clock_timestamp()
         WHERE id = ${lease.eventId}
      `;
      return status;
    });
  }

  /** Requeue crashed workers once their lease expires; the next Pub/Sub delivery can claim them. */
  async recoverExpired(): Promise<number> {
    return this.prisma.asSystem(async tx => {
      const changed = await tx.$executeRaw`
        UPDATE mdm.provider_event
           SET status = CASE WHEN attempt_count >= max_attempts THEN 'DEAD_LETTER' ELSE 'RETRY' END,
               next_attempt_at = clock_timestamp(), lease_owner = NULL, lease_token = NULL,
               lease_expires_at = NULL, last_error_code = 'LEASE_EXPIRED', updated_at = clock_timestamp()
         WHERE status = 'PROCESSING' AND lease_expires_at <= clock_timestamp()
      `;
      return Number(changed);
    });
  }
}
