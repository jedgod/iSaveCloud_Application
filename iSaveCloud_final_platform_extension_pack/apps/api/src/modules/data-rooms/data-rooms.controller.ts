import { Body, Controller, Get, Post } from '@nestjs/common';
import { DataRoomsService } from './data-rooms.service';
@Controller('data-rooms')
export class DataRoomsController {
  constructor(private readonly service:DataRoomsService){}
  @Get() list(){return this.service.list();}
  @Post() create(@Body() body:any){return this.service.create(body);}
}
