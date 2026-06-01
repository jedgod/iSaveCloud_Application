import { CanActivate, ExecutionContext, Injectable, TooManyRequestsException } from '@nestjs/common';

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

@Injectable()
export class RateLimitGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const userKey = req.user?.id ?? req.ip;
    const route = req.route?.path ?? req.url;
    const key = `${userKey}:${route}`;
    const ttlMs = Number(process.env.RATE_LIMIT_DEFAULT_TTL ?? 60) * 1000;
    const limit = route.includes('/auth') ? Number(process.env.RATE_LIMIT_AUTH_LIMIT ?? 10) : Number(process.env.RATE_LIMIT_DEFAULT_LIMIT ?? 120);
    const now = Date.now();
    const bucket = buckets.get(key) ?? { count: 0, resetAt: now + ttlMs };
    if (now > bucket.resetAt) { bucket.count = 0; bucket.resetAt = now + ttlMs; }
    bucket.count++;
    buckets.set(key, bucket);
    if (bucket.count > limit) throw new TooManyRequestsException('Rate limit exceeded');
    return true;
  }
}
