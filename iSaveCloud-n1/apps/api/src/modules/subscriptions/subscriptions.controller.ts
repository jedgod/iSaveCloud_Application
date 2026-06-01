import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { SubscriptionsService } from './subscriptions.service';
@Controller('subscriptions')
@UseGuards(JwtAuthGuard)
export class SubscriptionsController { constructor(private service: SubscriptionsService) {} @Get() list() { return this.service.list(); } }
