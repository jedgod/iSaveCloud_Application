import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';

@Injectable()
export class ZeroTrustGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if (!user) throw new UnauthorizedException('Authentication required');
    const deviceTrust = Number(req.headers['x-device-trust-score'] ?? 0);
    const geoRisk = Number(req.headers['x-geo-risk-score'] ?? 0);
    const sessionRisk = Number(req.headers['x-session-risk-score'] ?? 0);
    const risk = Math.max(geoRisk, sessionRisk) - deviceTrust;
    if (risk >= 70) throw new ForbiddenException('Step-up authentication required');
    return true;
  }
}
