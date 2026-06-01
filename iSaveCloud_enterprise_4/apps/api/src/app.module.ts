import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from './common/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { FilesModule } from './modules/files/files.module';
import { VaultModule } from './modules/vault/vault.module';
import { SharingModule } from './modules/sharing/sharing.module';
import { BillingModule } from './modules/billing/billing.module';
import { DevicesModule } from './modules/devices/devices.module';
import { AuditModule } from './modules/audit/audit.module';
@Module({ imports:[ConfigModule.forRoot({isGlobal:true}), BullModule.forRoot({ connection:{ url:process.env.REDIS_URL ?? 'redis://localhost:6379' }}), PrismaModule, AuditModule, AuthModule, FilesModule, VaultModule, SharingModule, BillingModule, DevicesModule] })
export class AppModule {}
