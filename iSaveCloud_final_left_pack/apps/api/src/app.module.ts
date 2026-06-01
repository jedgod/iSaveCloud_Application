import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { HealthModule } from "./modules/health/health.module.js";
import { AuthModule } from "./modules/auth/auth.module.js";
import { FilesModule } from "./modules/files/files.module.js";
import { VaultModule } from "./modules/vault/vault.module.js";
import { BillingModule } from "./modules/billing/billing.module.js";
import { DevicesModule } from "./modules/devices/devices.module.js";
import { SharingModule } from "./modules/sharing/sharing.module.js";
import { AiModule } from "./modules/ai/ai.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    HealthModule,
    AuthModule,
    FilesModule,
    VaultModule,
    BillingModule,
    DevicesModule,
    SharingModule,
    AiModule
  ]
})
export class AppModule {}
