import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    if (!process.env.DATABASE_URL) {
      console.warn('DATABASE_URL is not set; skipping Prisma connection during bootstrap.');
      return;
    }

    try {
      await this.$connect();
    } catch (error) {
      console.warn('Prisma connection failed during bootstrap; continuing without an active database connection.', error);
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
