import type { Request } from 'express';
import {
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Param,
  Post,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';
import { RequestRemoteActionDto, ApproveEraseDto } from './dto/request-remote-action.dto';
import { RemoteProtectionService } from './remote-protection.service';
import { AuthenticatedActor } from './interfaces/ports';
import { TheftRecoveryService } from './theft-recovery.service';
import { OpenMissingCaseDto } from './dto/open-missing-case.dto';

/**
 * This guard assumes the platform's global authentication middleware has already
 * populated req.user. Replace it with the stronger existing R2 auth/tenant/RBAC
 * guards when wiring into the monorepo. It fails closed if the principal is absent.
 */
@Injectable()
export class RemoteProtectionAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: any }>();
    const user = req.user;
    if (!user?.id || !user?.tenantId) throw new ForbiddenException('Authenticated tenant context required.');
    const roles: string[] = Array.isArray(user.roles) ? user.roles : [];
    if (!roles.some((r) => ['DEVICE_OWNER', 'DEVICE_ADMIN', 'ORG_ADMIN', 'SUPER_ADMIN'].includes(r))) {
      throw new ForbiddenException('Insufficient device-management role.');
    }
    return true;
  }
}

@Controller('mdm')
@UseGuards(RemoteProtectionAuthGuard)
export class RemoteProtectionController {
  constructor(
    private readonly service: RemoteProtectionService,
    private readonly recovery: TheftRecoveryService,
  ) {}

  @Post('devices/:deviceId/actions')
  requestAction(
    @Req() req: Request & { user: any },
    @Param('deviceId') deviceId: string,
    @Body() dto: RequestRemoteActionDto,
  ) {
    const actor = this.actorFrom(req.user);
    return this.service.request({
      actor,
      deviceId,
      action: dto.action,
      idempotencyKey: dto.idempotencyKey,
      reason: dto.reason,
      confirmationPhrase: dto.confirmationPhrase,
    });
  }


  @Post('devices/:deviceId/missing-case')
  openMissingCase(
    @Req() req: Request & { user: any },
    @Param('deviceId') deviceId: string,
    @Body() dto: OpenMissingCaseDto,
  ) {
    return this.recovery.openMissingDeviceCase({
      actor: this.actorFrom(req.user),
      deviceId,
      reason: dto.reason,
    });
  }

  @Post('actions/:actionId/approve-erase')
  approveErase(
    @Req() req: Request & { user: any },
    @Param('actionId') actionId: string,
    @Body() dto: ApproveEraseDto,
  ) {
    return this.service.approveErase({
      actor: this.actorFrom(req.user),
      actionId,
      confirmationPhrase: dto.confirmationPhrase,
    });
  }

  private actorFrom(user: any): AuthenticatedActor {
    return {
      actorId: user.id,
      tenantId: user.tenantId,
      roles: Array.isArray(user.roles) ? user.roles : [],
      stepUpVerifiedAt: user.stepUpVerifiedAt ? new Date(user.stepUpVerifiedAt) : undefined,
    };
  }
}
