import { Module } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { SecureSharingController } from "./secure-sharing.controller";
import { SecureSharingService } from "./secure-sharing.service";

@Module({
  controllers: [SecureSharingController],
  providers: [SecureSharingService, PrismaService],
})
export class SecureSharingModule {}
