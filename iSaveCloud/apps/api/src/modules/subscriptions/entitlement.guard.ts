import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

@Injectable()
export class EntitlementGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const user = req.user;
    const requiredFeature = req.route?.path?.includes('recovery') ? 'RECOVERY_EXPORT' : 'BASIC';

    if (!user) throw new ForbiddenException('Authentication required.');
    if (requiredFeature === 'RECOVERY_EXPORT' && user.plan === 'FREE') {
      throw new ForbiddenException('Upgrade required for recovery report export.');
    }
    return true;
  }
}
