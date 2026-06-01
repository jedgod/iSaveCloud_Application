import { Body, Controller, Get, Post } from '@nestjs/common';
import { UsageBillingService } from './usage-billing.service';
@Controller('usage-billing')
export class UsageBillingController {
  constructor(private readonly service:UsageBillingService){}
  @Get() list(){return this.service.list();}
  @Post() create(@Body() body:any){return this.service.create(body);}
}
