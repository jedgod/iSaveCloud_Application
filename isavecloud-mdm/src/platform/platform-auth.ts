import {CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException} from '@nestjs/common';
import {Reflector} from '@nestjs/core';
import {createHmac, timingSafeEqual} from 'crypto';
import {PrismaService} from '../common/prisma.service';

export type Actor = {
  userId: string;
  tenantId: string;
  sessionId: string;
  email: string;
  /** The platform role of the account (user, staff, admin...). It grants NO cross-tenant device access. */
  role: string;
  /** True when the session has a recent MFA/password proof. Enforced by @RequireStepUp(), and checked by services for high-risk commands. */
  stepUpVerified: boolean;
};

export const PUBLIC_ROUTE = 'mdm:public';
/** Marks protocol endpoints (Apple check-in, Pub/Sub push) that authenticate with device or provider credentials instead of a user token. */
export const DeviceProtocol = () => SetMetadata(PUBLIC_ROUTE, true);
export const STEP_UP = 'mdm:step-up';
/** Requires a recent MFA/password confirmation on the caller's session (same rule as the platform API's requireRecentAuthentication). */
export const RequireStepUp = () => SetMetadata(STEP_UP, true);

export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => ctx.switchToHttp().getRequest().actor);

const STEP_UP_MAX_AGE_MS = Number(process.env.STEP_UP_MAX_AGE_SECONDS || 300) * 1000;

/** Verifies an access token issued by the iSaveCloud API (`<base64url body>.<hmac-sha256>` signed with JWT_SECRET). */
export function verifyAccessToken(token: string, secret: string, now = Date.now()): {sub: string; sid?: string; email?: string; exp: number} {
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new UnauthorizedException('Invalid token');
  const expected = createHmac('sha256', secret).update(parts[0]).digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(parts[1]);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException('Invalid token');
  let payload: {sub?: string; sid?: string; email?: string; exp?: number};
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    throw new UnauthorizedException('Invalid token');
  }
  if (!payload.sub || !Number.isFinite(payload.exp) || (payload.exp as number) <= Math.floor(now / 1000)) throw new UnauthorizedException('Token expired');
  return payload as {sub: string; sid?: string; email?: string; exp: number};
}

@Injectable()
export class PlatformAuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handlerPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [context.getHandler(), context.getClass()]);
    if (handlerPublic) return true;

    const request = context.switchToHttp().getRequest();
    const header: string = request.headers.authorization || '';
    if (!header.startsWith('Bearer ')) throw new UnauthorizedException('Missing token');
    const secret = process.env.JWT_SECRET || process.env.AUTH_TOKEN_SECRET;
    if (!secret) throw new UnauthorizedException('Authentication is not configured');
    const claims = verifyAccessToken(header.slice(7), secret);

    // The session must be live and the account usable. Claims inside the token are never trusted for plan or role.
    // Ages are computed INSIDE PostgreSQL: the platform stores these as `timestamp without time zone`, which Prisma would read as UTC.
    // Comparing against now() in the database keeps the check correct whatever the server's time zone is.
    const rows = await this.prisma.$queryRaw<{id: string; email: string; role: string; deleted: boolean; suspended: boolean; mfa_enabled: boolean; step_age: number | null; mfa_age: number | null}[]>`
      SELECT u.id, u.email, COALESCE(u.role,'user') AS role,
             (u.account_deleted_at IS NOT NULL) AS deleted,
             COALESCE(u.operations_suspended,false) AS suspended,
             COALESCE((SELECT bool_or(m.enabled) FROM user_mfa_settings m WHERE m.user_id = u.id), false) AS mfa_enabled,
             EXTRACT(EPOCH FROM (now() - s.mfa_verified_at))::float8 AS mfa_age,
             EXTRACT(EPOCH FROM (now() - COALESCE(s.last_step_up_at, s.password_verified_at)))::float8 AS step_age
        FROM users u
        JOIN auth_sessions s ON s.id = ${claims.sid ?? ''} AND s."userId" = u.id AND s.revoked_at IS NULL AND s.expires_at > now()
       WHERE u.id = ${claims.sub}`;
    const row = rows[0];
    if (!row) throw new UnauthorizedException('Session is no longer active');
    if (row.deleted) throw new UnauthorizedException('Account has been deleted');
    if (row.suspended) throw new ForbiddenException('Account access is suspended');

    // Accounts with MFA need a recent MFA/passkey proof; a password alone is not enough. Accounts without MFA need a recent confirmation.
    const ageSeconds = row.mfa_enabled ? row.mfa_age : row.step_age;
    const stepUpVerified = ageSeconds != null && ageSeconds >= -5 && ageSeconds * 1000 <= STEP_UP_MAX_AGE_MS;
    if (!stepUpVerified && this.reflector.getAllAndOverride<boolean>(STEP_UP, [context.getHandler(), context.getClass()])) {
      throw new ForbiddenException({code: 'STEP_UP_REQUIRED', message: 'Confirm your identity to continue.'});
    }

    const tenant = await this.prisma.asSystem(async tx => {
      const t = await tx.mdmTenant.upsert({where: {organizationId: row.id}, create: {organizationId: row.id, name: row.email}, update: {}});
      await tx.mdmTenantMember.upsert({where: {tenantId_userId: {tenantId: t.id, userId: row.id}}, create: {tenantId: t.id, userId: row.id, role: 'OWNER', addedBy: row.id}, update: {}});
      return t;
    });
    // A member of someone else's tenant (an approver) can act there only through an explicit header and an existing membership row.
    let tenantId = tenant.id;
    const requested = request.headers['x-mdm-tenant'];
    if (typeof requested === 'string' && requested !== tenant.id) {
      if (!/^[0-9a-f-]{36}$/i.test(requested)) throw new ForbiddenException('Invalid tenant');
      const member = await this.prisma.asSystem(tx => tx.mdmTenantMember.findFirst({where: {tenantId: requested, userId: row.id}}));
      if (!member) throw new ForbiddenException('You are not a member of that account');
      tenantId = requested;
    }
    request.actor = {userId: row.id, tenantId, sessionId: String(claims.sid), email: row.email, role: row.role, stepUpVerified} satisfies Actor;
    return true;
  }
}
