import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from './common/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { FilesModule } from './modules/files/files.module';
import { VaultModule } from './modules/vault/vault.module';
import { SharingModule } from './modules/sharing/sharing.module';
import { DevicesModule } from './modules/devices/devices.module';
import { BillingModule } from './modules/billing/billing.module';
import { BackupModule } from './modules/backup/backup.module';
import { AuditModule } from './modules/audit/audit.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AdminModule } from './modules/admin/admin.module';
import { StorageModule } from './modules/storage/storage.module';
@Module({imports:[ConfigModule.forRoot({isGlobal:true}),BullModule.forRoot({connection:{url:process.env.REDIS_URL}}),PrismaModule,AuditModule,StorageModule,AuthModule,UsersModule,FilesModule,VaultModule,SharingModule,DevicesModule,BillingModule,BackupModule,NotificationsModule,AdminModule]})
export class AppModule {}
