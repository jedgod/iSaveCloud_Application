import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { DevicesController } from "./devices.controller.js";

@Module({
  imports: [JwtModule.register({})],
  controllers: [DevicesController]
})
export class DevicesModule {}
