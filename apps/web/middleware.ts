import {NextResponse} from 'next/server';
import type {NextRequest} from 'next/server';
import { ACCESS_TOKEN_COOKIE, clearSessionCookies } from '@/lib/auth-cookies';

const ALLOWED_AUTH_METHODS = new Set(['POST', 'OPTIONS']);
const BACKEND_BASE =
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PRIVATE_API_BASE_URL ||
  'http://localhost:4000/api';

const PROTECTED_ROUTE_MIN_PLAN: Array<[prefix: string, minimumPlan: 'trial' | 'basic' | 'pro' | 'enterprise']> = [
  ['/dashboard', 'trial'],
  ['/billing', 'trial'],
  ['/devices', 'basic'],
  ['/files', 'basic'],
  ['/recovery', 'basic'],
  ['/settings', 'basic'],
  ['/vault', 'basic'],
  ['/register-device', 'basic'],
  ['/backup', 'pro'],
  ['/sharing', 'pro'],
];

const PLAN_RANK = {
  trial: 0,
  basic: 1,
  pro: 2,
  enterprise: 3,
};

function normalizePlanId(planId: string | null | undefined): keyof typeof PLAN_RANK {
  const normalized = String(planId || '').toLowerCase();
  if (normalized === 'enterprise') return 'enterprise';
  if (normalized === 'pro' || normalized === 'professional') return 'pro';
  if (normalized === 'basic' || normalized === 'personal') return 'basic';
  return 'trial';
}

function getMinimumPlanForPath(pathname: string) {
  return PROTECTED_ROUTE_MIN_PLAN.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1] || null;
}

async function getEntitlements(accessToken: string) {
  const response = await fetch(`${BACKEND_BASE.replace(/\/$/, '')}/me/entitlements`, {
    headers: {
      authorization: `Bearer ${accessToken}`,
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    return null;
  }

  return response.json() as Promise<{ plan?: { id?: string } }>;
}

function buildLoginRedirect(request: NextRequest) {
  const loginUrl = new URL('/login', request.url);
  loginUrl.searchParams.set('redirectTo', `${request.nextUrl.pathname}${request.nextUrl.search}`);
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
  origins.add('http://localhost:3800');
  origins.add('http://127.0.0.1:3800');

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

    if (!ALLOWED_AUTH_METHODS.has(request.method) && !(isEmailVerification && request.method === 'GET')) {
      return NextResponse.json({error: 'Method not allowed'}, {status: 405});
    }

    const origin = request.headers.get('origin');
    if (origin && !allowedOrigins.has(origin)) {
      return NextResponse.json({error: 'Cross-origin auth requests are not allowed'}, {status: 403});
    }

    if (request.method === 'OPTIONS') {
      const response = new NextResponse(null, {status: 204});
      if (origin && allowedOrigins.has(origin)) {
        response.headers.set('Access-Control-Allow-Origin', origin);
        response.headers.set('Vary', 'Origin');
      }
      response.headers.set('Access-Control-Allow-Methods', isEmailVerification ? 'GET, POST, OPTIONS' : 'POST, OPTIONS');
      response.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      response.headers.set('Access-Control-Max-Age', '600');
      return response;
    }

    if (request.method !== 'GET' && !isJsonContentType(request.headers.get('content-type'))) {
      return NextResponse.json({error: 'Content-Type must be application/json'}, {status: 415});
    }
  }

  const minimumPlan = getMinimumPlanForPath(pathname);
  if (minimumPlan) {
    const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
    if (!accessToken) {
      return NextResponse.redirect(buildLoginRedirect(request));
    }

    const entitlements = await getEntitlements(accessToken).catch(() => null);
    if (!entitlements?.plan?.id) {
      return clearSessionCookies(NextResponse.redirect(buildLoginRedirect(request)));
    }

    const currentPlan = normalizePlanId(entitlements.plan.id);
    if (PLAN_RANK[currentPlan] < PLAN_RANK[minimumPlan]) {
      const dashboardUrl = new URL('/dashboard', request.url);
      dashboardUrl.searchParams.set('upgrade', minimumPlan);
      dashboardUrl.searchParams.set('from', pathname);
      return NextResponse.redirect(dashboardUrl);
    }

    return NextResponse.next();
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/api/auth/:path*', '/dashboard/:path*', '/billing/:path*', '/devices/:path*', '/files/:path*', '/recovery/:path*', '/settings/:path*', '/vault/:path*', '/register-device/:path*', '/backup/:path*', '/sharing/:path*'],
};
