import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { VaultController } from "./vault.controller.js";
import { VaultService } from "./vault.service.js";

@Module({
  imports: [JwtModule.register({})],
  controllers: [VaultController],
  providers: [VaultService]
})
export class VaultModule {}
