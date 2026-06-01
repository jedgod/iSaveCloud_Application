import { Controller, Get, Param, Patch, Req, UseGuards } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AdminService } from './admin.service';

@Controller('admin')
@UseGuards(RolesGuard)
@Roles('ADMIN', 'STAFF')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users') users() { return this.admin.listUsers(); }
  @Patch('users/:id/disable') disable(@Req() req: any, @Param('id') id: string) { return this.admin.disableUser(req.user, id); }
  @Get('audit-logs') auditLogs() { return this.admin.auditLogs(); }
  @Get('storage') storage() { return this.admin.storageOverview(); }
}
