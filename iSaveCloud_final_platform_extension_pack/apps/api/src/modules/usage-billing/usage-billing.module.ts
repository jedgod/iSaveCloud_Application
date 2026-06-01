import { Module } from '@nestjs/common';
import { UsageBillingController } from './usage-billing.controller';
import { UsageBillingService } from './usage-billing.service';
@Module({controllers:[UsageBillingController],providers:[UsageBillingService],exports:[UsageBillingService]})
export class UsageBillingModule {}
