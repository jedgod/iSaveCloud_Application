import { Body, Controller, Get, Post } from '@nestjs/common';
import { IntegrationsService } from './integrations.service';
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly service:IntegrationsService){}
  @Get() list(){return this.service.list();}
  @Post() create(@Body() body:any){return this.service.create(body);}
}
