import {NextResponse} from 'next/server';
import type {NextRequest} from 'next/server';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  SESSION_ID_COOKIE,
  clearSessionCookies,
  getAccessTokenFromCookies,
  setSessionCookies,
} from '@/lib/auth-cookies';
import {guardMutation} from '@/lib/csrf';
import {allowLocalAuthFallback, getBackendBases} from '@/lib/backend-bases';

const ALLOWED_AUTH_METHODS = new Set(['POST', 'OPTIONS']);

const PROTECTED_ROUTE_MIN_PLAN: Array<
  [prefix: string, minimumPlan: 'free' | 'basic' | 'pro' | 'enterprise']
> = [
  ['/dashboard', 'free'],
  ['/protection', 'free'],
  ['/automation', 'free'],
  ['/billing', 'free'],
  ['/devices', 'free'],
  ['/files', 'free'],
  ['/recovery', 'free'],
  ['/settings', 'free'],
  ['/vault', 'free'],
  ['/register-device', 'free'],
  ['/backup', 'free'],
  ['/sharing', 'free'],
  ['/activity', 'free'],
  ['/support', 'free'],
  ['/recovery-device', 'free'],
  ['/database', 'free'],
  ['/admin', 'free'],
  ['/staff', 'free'],
];

const PLAN_RANK = {
  free: 0,
  basic: 1,
  pro: 2,
  enterprise: 3,
};

function normalizePlanId(
  planId: string | null | undefined,
): keyof typeof PLAN_RANK {
  const normalized = String(planId || '').toLowerCase();
  if (
    normalized === 'free' ||
    normalized === 'trial' ||
    normalized === 'basic_trial'
  ) {
    return 'free';
  }
  if (normalized === 'enterprise') {
    return 'enterprise';
  }
  if (normalized === 'pro' || normalized === 'professional') {
    return 'pro';
  }
  if (normalized === 'basic' || normalized === 'personal') {
    return 'basic';
  }
  return 'free';
}

function getMinimumPlanForPath(pathname: string) {
  return (
    PROTECTED_ROUTE_MIN_PLAN.find(
      ([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    )?.[1] || null
  );
}

async function getEntitlements(accessToken: string, requestUrl?: string) {
  if (accessToken.startsWith('local-token-')) {
    if (!requestUrl || !allowLocalAuthFallback(new URL(requestUrl).origin)) {
      return null;
    }
    return {plan: {id: 'free'}, user: {role: 'user'}};
  }

  for (const base of getBackendBases()) {
    try {
      const response = await fetch(
        `${base.replace(/\/$/, '')}/me/entitlements`,
        {
          headers: {
            authorization: `Bearer ${accessToken}`,
          },
          cache: 'no-store',
        },
      );

      if (!response.ok) {
        continue;
      }

      return response.json() as Promise<{
        plan?: {id?: string};
        user?: {role?: string};
        trial?: {expired?: boolean};
      }>;
    } catch {
      continue;
    }
  }

  return null;
}

function sessionIdFromToken(token: string): string {
  try {
    const encoded = token.split('.')[0];
    if (!encoded) return '';
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const payload = JSON.parse(atob(padded)) as {sid?: string};
    return String(payload.sid || '');
  } catch {
    return '';
  }
}

async function refreshSession(request: NextRequest) {
  const refreshToken =
    request.cookies.get(REFRESH_TOKEN_COOKIE)?.value || '';
  const expiredAccessToken =
    request.cookies.get(ACCESS_TOKEN_COOKIE)?.value ||
    getAccessTokenFromCookies(request.cookies) ||
    '';
  const sessionId =
    request.cookies.get(SESSION_ID_COOKIE)?.value ||
    sessionIdFromToken(expiredAccessToken);

  if (!refreshToken || !sessionId) return null;

  for (const base of getBackendBases()) {
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/auth/refresh`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({sessionId, refreshToken}),
        cache: 'no-store',
      });
      if (!response.ok) continue;
      return (await response.json()) as {
        accessToken?: string;
        token?: string;
        refreshToken?: string;
        sessionId?: string;
      };
    } catch {
      continue;
    }
  }

  return null;
}

function buildLoginRedirect(request: NextRequest) {
  const loginUrl = new URL('/login', request.url);
  loginUrl.searchParams.set(
    'redirectTo',
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  return loginUrl;
}

function parseAllowedOrigins(value: string | undefined): Set<string> {
  const origins = new Set<string>();

  if (!value) {
    return origins;
  }

  for (const item of value.split(',')) {
    const origin = item.trim();
    if (origin.length > 0) {
      origins.add(origin);
    }
  }

  return origins;
}

function buildAllowedOrigins(requestOrigin: string): Set<string> {
  const origins = parseAllowedOrigins(process.env.AUTH_ALLOWED_ORIGINS);

  origins.add(requestOrigin);
  origins.add('http://localhost:3810');
  origins.add('http://127.0.0.1:3810');

  return origins;
}

function isJsonContentType(value: string | null): boolean {
  if (!value) {
    return false;
  }
  return value.toLowerCase().includes('application/json');
}

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;

  if (pathname.startsWith('/api/auth/')) {
    const requestOrigin = request.nextUrl.origin;
    const allowedOrigins = buildAllowedOrigins(requestOrigin);
    const isEmailVerification = pathname === '/api/auth/verify-email';

    if (
      !ALLOWED_AUTH_METHODS.has(request.method) &&
      !(isEmailVerification && request.method === 'GET')
    ) {
      return NextResponse.json({error: 'Method not allowed'}, {status: 405});
    }

    const origin = request.headers.get('origin');
    if (origin && !allowedOrigins.has(origin)) {
      return NextResponse.json(
        {error: 'Cross-origin auth requests are not allowed'},
        {status: 403},
      );
    }

    if (request.method !== 'OPTIONS') {
      const guard = guardMutation(request, requestOrigin, [ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE]);
      if (!guard.ok) {
        return NextResponse.json(
          {error: 'Cross-origin auth requests are not allowed', code: 'CSRF_REJECTED'},
          {status: 403},
        );
      }
    }

    if (request.method === 'OPTIONS') {
      const response = new NextResponse(null, {status: 204});
      if (origin && allowedOrigins.has(origin)) {
        response.headers.set('Access-Control-Allow-Origin', origin);
        response.headers.set('Vary', 'Origin');
      }
      response.headers.set(
        'Access-Control-Allow-Methods',
        isEmailVerification ? 'GET, POST, OPTIONS' : 'POST, OPTIONS',
      );
      response.headers.set(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization',
      );
      response.headers.set('Access-Control-Max-Age', '600');
      return response;
    }

    if (
      request.method !== 'GET' &&
      !isJsonContentType(request.headers.get('content-type'))
    ) {
      return NextResponse.json(
        {error: 'Content-Type must be application/json'},
        {status: 415},
      );
    }
  }

  const minimumPlan = getMinimumPlanForPath(pathname);
  if (minimumPlan) {
    const accessToken = getAccessTokenFromCookies(request.cookies);
    if (!accessToken) {
      return NextResponse.redirect(buildLoginRedirect(request));
    }

    const entitlements = await getEntitlements(
      accessToken,
      request.url,
    ).catch(() => null);
    if (!entitlements?.plan?.id) {
      const refreshed = await refreshSession(request);
      if (refreshed?.accessToken || refreshed?.token) {
        return setSessionCookies(
          NextResponse.redirect(request.nextUrl),
          refreshed,
          true,
        );
      }
      return clearSessionCookies(
        NextResponse.redirect(buildLoginRedirect(request)),
      );
    }

    if (pathname === '/staff' || pathname.startsWith('/staff/')) {
      const role = String(entitlements.user?.role || '').toUpperCase();
      return ['STAFF', 'ADMIN', 'SUPER_ADMIN'].includes(role)
        ? NextResponse.next()
        : NextResponse.redirect(new URL('/dashboard?staffAccess=denied', request.url));
    }

    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      const role = String(entitlements.user?.role || '').toUpperCase();
      const database = pathname === '/admin/database' || pathname.startsWith('/admin/database/');
      // Support Tickets is day-to-day staff work; every other admin page stays administrator-only.
      const support = pathname === '/admin/support' || pathname.startsWith('/admin/support/');
      // R8.4: the Device Catalog is staff work too. The page only shows what the API lets this account see: the catalog permission is enforced server-side.
      const catalog = pathname === '/admin/catalog' || pathname.startsWith('/admin/catalog/');
      const allowed = database
        ? ['SUPER_ADMIN', 'DATABASE_ADMIN']
        : support || catalog
        ? ['STAFF', 'ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN']
        : ['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'];
      return allowed.includes(role)
        ? NextResponse.next()
        : NextResponse.redirect(new URL('/dashboard?adminAccess=denied', request.url));
    }

    if (
      entitlements.trial?.expired &&
      !['/recovery', '/devices', '/recovery-device'].some(path => pathname === path || pathname.startsWith(`${path}/`)) &&
      pathname !== '/billing' &&
      !pathname.startsWith('/billing/') &&
      pathname !== '/dashboard' &&
      !pathname.startsWith('/dashboard/')
    ) {
      const billingUrl = new URL('/billing', request.url);
      billingUrl.searchParams.set('trialExpired', '1');
      billingUrl.searchParams.set('activatePayment', '1');
      billingUrl.searchParams.set('from', pathname);
      return NextResponse.redirect(billingUrl);
    }

    const currentPlan = normalizePlanId(entitlements.plan.id);
    if (PLAN_RANK[currentPlan] < PLAN_RANK[minimumPlan]) {
      const dashboardUrl = new URL('/dashboard', request.url);
      dashboardUrl.searchParams.set('upgrade', minimumPlan);
      dashboardUrl.searchParams.set('from', pathname);
      return NextResponse.redirect(dashboardUrl);
    }

    if (pathname === '/database' || pathname.startsWith('/database/')) {
      return NextResponse.redirect(new URL('/admin/database', request.url));
    }

    return NextResponse.next();
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/api/auth/:path*',
    '/dashboard/:path*',
    '/protection/:path*',
    '/automation/:path*',
    '/billing/:path*',
    '/devices/:path*',
    '/files/:path*',
    '/recovery/:path*',
    '/settings/:path*',
    '/vault/:path*',
    '/register-device/:path*',
    '/backup/:path*',
    '/sharing/:path*',
    '/activity/:path*',
    '/support/:path*',
    '/database/:path*',
    '/recovery-device/:path*',
    '/admin/:path*',
    '/staff/:path*',
  ],
};
