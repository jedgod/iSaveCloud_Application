var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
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
let AppModule = class AppModule {
};
AppModule = __decorate([
    Module({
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
], AppModule);
export { AppModule };
//# sourceMappingURL=app.module.js.map