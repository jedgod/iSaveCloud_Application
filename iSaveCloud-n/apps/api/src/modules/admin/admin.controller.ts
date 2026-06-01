import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../../common/guards/roles.guard';
import { AdminService } from './admin.service';
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AdminController { constructor(private service: AdminService) {} @Get('dashboard') @Roles('ADMIN') dashboard() { return this.service.dashboard(); } }
