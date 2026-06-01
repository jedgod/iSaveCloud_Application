import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CreateDeviceDto } from './dto';
import { RegisterDeviceDto } from './dto/register-device.dto';
import { DeviceService } from './device.service';

@Controller('devices')
export class DeviceController {
  constructor(private readonly service: DeviceService) {}

  @UseGuards(JwtAuthGuard)
  @Get()
  list(@CurrentUser() user: any) {
    return this.service.list(user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  getById(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.findOne(user.sub, id);
  }

  @UseGuards(JwtAuthGuard)
  @Post()
  create(@CurrentUser() user: any, @Body() dto: CreateDeviceDto) {
    return this.service.create(user.sub, dto);
  }

  @UseGuards(JwtAuthGuard)
  @UseInterceptors(FileInterceptor('photo'))
  @Post('register')
  register(
    @CurrentUser() user: any,
    @Body() dto: RegisterDeviceDto,
    @UploadedFile() photo?: Express.Multer.File,
  ) {
    return this.service.register(user.sub, dto, photo);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/status')
  updateStatus(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body('status') status: 'ACTIVE' | 'LOST' | 'STOLEN' | 'RECOVERED' | 'ARCHIVED',
  ) {
    return this.service.updateStatus(user.sub, id, status);
  }

  @UseGuards(JwtAuthGuard)
  @Post('identifiers/:id/reveal')
  reveal(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.revealIdentifier(user.sub, id);
  }
}