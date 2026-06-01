import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { BillingController } from "./billing.controller.js";

@Module({
  imports: [JwtModule.register({})],
  controllers: [BillingController]
})
export class BillingModule {}
