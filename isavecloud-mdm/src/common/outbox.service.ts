import {Injectable} from '@nestjs/common';
import {PrismaService, Tx} from './prisma.service';

export type OutboxRow = {id: string; tenantId: string; topic: string; dedupeKey: string; payload: Record<string, unknown>; attempts: number};

const MAX_ATTEMPTS = 8;

/**
 * Transactional outbox. Platform-bound events (recovery evidence, device trust, lost-mode results) are inserted in the same transaction as the
 * state change that produced them, then relayed to the platform API by a worker. A crash between "state changed" and "event sent" cannot lose the event,
 * and the dedupe key makes re-enqueueing idempotent.
 */
@Injectable()
export class OutboxService {
  constructor(private readonly prisma: PrismaService) {}

  async enqueue(tx: Tx, event: {tenantId: string; topic: string; dedupeKey: string; payload: Record<string, unknown>}): Promise<void> {
    await tx.mdmOutbox.upsert({
      where: {dedupeKey: event.dedupeKey},
      create: {tenantId: event.tenantId, topic: event.topic, dedupeKey: event.dedupeKey, payload: event.payload as object},
      update: {},
    });
  }

  /** Claims due rows with FOR UPDATE SKIP LOCKED so several relays never send the same event twice at once. */
  async claim(limit = 25): Promise<OutboxRow[]> {
    return this.prisma.asSystem(async tx => {
      const rows = await tx.$queryRaw<{id: string; tenant_id: string; topic: string; dedupe_key: string; payload: Record<string, unknown>; attempts: number}[]>`
        SELECT id, tenant_id, topic, dedupe_key, payload, attempts FROM mdm.outbox
         WHERE status = 'PENDING' AND next_attempt_at <= now()
         ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
      // Push the next attempt out immediately so a slow relay does not see the same rows again while this batch is in flight.
      for (const row of rows) await tx.$executeRaw`UPDATE mdm.outbox SET next_attempt_at = now() + interval '60 seconds' WHERE id = ${row.id}::uuid`;
      return rows.map(row => ({id: row.id, tenantId: row.tenant_id, topic: row.topic, dedupeKey: row.dedupe_key, payload: row.payload, attempts: row.attempts}));
    });
  }

  async markDelivered(id: string): Promise<void> {
    await this.prisma.asSystem(tx => tx.mdmOutbox.update({where: {id}, data: {status: 'DELIVERED', deliveredAt: new Date(), lastError: null}}));
  }

  /** Bounded retries with exponential backoff; after MAX_ATTEMPTS the row is dead-lettered (status DEAD) for an operator to inspect. */
  async markFailed(row: OutboxRow, error: string): Promise<void> {
    const attempts = row.attempts + 1;
    const dead = attempts >= MAX_ATTEMPTS;
    const delaySeconds = Math.min(3600, 2 ** attempts * 5);
    await this.prisma.asSystem(tx =>
      tx.mdmOutbox.update({
        where: {id: row.id},
        data: {attempts, status: dead ? 'DEAD' : 'PENDING', nextAttemptAt: new Date(Date.now() + delaySeconds * 1000), lastError: error.slice(0, 300)},
      }),
    );
  }
}
