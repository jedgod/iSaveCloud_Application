import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { SharingController } from "./sharing.controller.js";

@Module({
  imports: [JwtModule.register({})],
  controllers: [SharingController]
})
export class SharingModule {}
