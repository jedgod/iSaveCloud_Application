import { Body, Controller, Get, Post } from '@nestjs/common';
import { AiAgentService } from './ai-agent.service';
@Controller('ai-agent')
export class AiAgentController {
  constructor(private readonly service:AiAgentService){}
  @Get() list(){return this.service.list();}
  @Post() create(@Body() body:any){return this.service.create(body);}
}
