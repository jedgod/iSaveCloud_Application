import {Injectable, OnModuleDestroy, OnModuleInit} from '@nestjs/common';
import {Prisma, PrismaClient} from '../generated/client';

export type Tx = Prisma.TransactionClient;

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
}
