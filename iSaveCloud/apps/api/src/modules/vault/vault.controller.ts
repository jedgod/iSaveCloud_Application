import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { VaultService } from './vault.service';
@Controller('vault')
@UseGuards(JwtAuthGuard)
export class VaultController { constructor(private service: VaultService) {} @Get() list() { return this.service.list(); } }
