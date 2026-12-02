import {Injectable, OnModuleDestroy, OnModuleInit} from '@nestjs/common';
import {Prisma, PrismaClient} from '../generated/client';

export type Tx = Prisma.TransactionClient;
export type ProviderEventLeaseFence = {eventId: string; owner: string; token: string};

/**
 * Every tenant query runs in a transaction that first sets `app.tenant_id`; PostgreSQL row-level security (migration 0001) then makes
 * rows of other tenants invisible and unwritable even if application code forgets a WHERE clause. Trusted background work uses
 * `asSystem`, which sets `app.system = 'on'` and is never reachable from a request handler.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // The platform's DATABASE_URL carries `?schema=public`; MDM tables are addressed by their `mdm` schema, so that parameter must not apply.
    super({datasourceUrl: process.env.DATABASE_URL?.replace(/[?&]schema=\w+/, '')});
  }

  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }

  asTenant<T>(tenantId: string, work: (tx: Tx) => Promise<T>, options?: {timeout?: number}): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error('A valid tenant id is required');
    return this.$transaction(
      async tx => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        return work(tx);
      },
      {timeout: options?.timeout ?? 15_000},
    );
  }

  asSystem<T>(work: (tx: Tx) => Promise<T>, options?: {timeout?: number}): Promise<T> {
    return this.$transaction(
      async tx => {
        await tx.$executeRaw`SELECT set_config('app.system', 'on', true)`;
        return work(tx);
      },
      {timeout: options?.timeout ?? 15_000},
    );
  }

  /** Keep the provider-event fence locked through tenant writes and validate it again immediately before commit. */
  asTenantWithEventLease<T>(tenantId: string, lease: ProviderEventLeaseFence, work: (tx: Tx) => Promise<T>, options?: {timeout?: number}): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error('A valid tenant id is required');
    return this.$transaction(async tx => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.system', 'on', true)`;
      const owned = await tx.$queryRaw<Array<{id: string}>>`
        SELECT id FROM mdm.provider_event
         WHERE id = ${lease.eventId} AND lease_owner = ${lease.owner}
           AND lease_token = ${lease.token}::uuid AND status = 'PROCESSING'
           AND lease_expires_at > clock_timestamp()
         FOR UPDATE
      `;
      if (owned.length !== 1) throw new Error('ANDROID_EVENT_LEASE_LOST_BEFORE_WRITE');
      // Keep tenant RLS active while the callback writes device/command rows.
      await tx.$executeRaw`SELECT set_config('app.system', 'off', true)`;
      const result = await work(tx);
      // Re-enable system context only for the final lease fence update.
      await tx.$executeRaw`SELECT set_config('app.system', 'on', true)`;
      const extended = await tx.$queryRaw<Array<{id: string}>>`
        UPDATE mdm.provider_event
           SET lease_expires_at = clock_timestamp() + INTERVAL '60 seconds', updated_at = clock_timestamp()
         WHERE id = ${lease.eventId} AND lease_owner = ${lease.owner}
           AND lease_token = ${lease.token}::uuid AND status = 'PROCESSING'
           AND lease_expires_at > clock_timestamp()
         RETURNING id
      `;
      if (extended.length !== 1) throw new Error('ANDROID_EVENT_LEASE_LOST_BEFORE_COMMIT');
      return result;
    }, {timeout: options?.timeout ?? 15_000});
  }
}
