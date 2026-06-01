import { Body, Controller, Get, Post } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly service:OrganizationsService){}
  @Get() list(){return this.service.list();}
  @Post() create(@Body() body:any){return this.service.create(body);}
}
