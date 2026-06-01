import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { DevicesModule } from './modules/devices/devices.module';
import { LocationLogsModule } from './modules/location-logs/location-logs.module';
import { TheftModeModule } from './modules/theft-mode/theft-mode.module';
import { RecoveryReportsModule } from './modules/recovery-reports/recovery-reports.module';
import { CloudFilesModule } from './modules/cloud-files/cloud-files.module';
import { VaultModule } from './modules/vault/vault.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { AdminModule } from './modules/admin/admin.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    UsersModule,
    DevicesModule,
    LocationLogsModule,
    TheftModeModule,
    RecoveryReportsModule,
    CloudFilesModule,
    VaultModule,
    NotificationsModule,
    SubscriptionsModule,
    AuditLogsModule,
    AdminModule
  ]
})
export class AppModule {}
