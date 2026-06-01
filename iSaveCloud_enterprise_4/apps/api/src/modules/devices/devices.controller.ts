import { Controller, Get, UseGuards } from '@nestjs/common'; import { JwtAuthGuard } from '../../common/auth/jwt.guard';
@UseGuards(JwtAuthGuard) @Controller('devices') export class DevicesController{ @Get() list(){ return [{name:'Current Browser',platform:'web',trusted:true,trustScore:88}]; } }
