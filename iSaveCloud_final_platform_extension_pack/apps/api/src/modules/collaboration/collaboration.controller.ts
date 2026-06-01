import { Body, Controller, Get, Post } from '@nestjs/common';
import { CollaborationService } from './collaboration.service';
@Controller('collaboration')
export class CollaborationController {
  constructor(private readonly service:CollaborationService){}
  @Get() list(){return this.service.list();}
  @Post() create(@Body() body:any){return this.service.create(body);}
}
