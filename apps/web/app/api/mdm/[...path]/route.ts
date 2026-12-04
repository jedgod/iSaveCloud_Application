import {NextRequest, NextResponse} from 'next/server';
import {ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE, getAccessTokenFromCookies} from '@/lib/auth-cookies';
import {guardMutation} from '@/lib/csrf';

/**
 * Same-origin gateway to the iSaveCloud MDM service for the dashboard. It turns the browser's httpOnly session cookie into a bearer token (the MDM
 * service verifies it exactly like the API does) and applies the same CSRF guard as the main API proxy.
 *
 * Only the user-facing endpoints below are reachable. The Apple device protocol (check-in, connect, profile download) and the Google Pub/Sub receiver
 * talk to the MDM service directly and are deliberately NOT exposed through the web app.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ALLOWED: RegExp[] = [
  new RegExp(`^devices(/${UUID})?$`, 'i'),
  /^commands$/,
  /^commands\/pending-approval$/,
  /^admin\/command-center$/,
  new RegExp(`^commands/${UUID}/(approval|cancel)$`, 'i'),
  /^entitlements$/,
  /^consent$/,
  new RegExp(`^members(/${UUID})?$`, 'i'),
  /^enrollments\/apple$/,
  /^android\/enrollments$/,
  /^android\/enterprise\/(signup|complete)$/,
];

function mdmBase(): string | null {
  const configured = process.env.MDM_SERVICE_URL?.trim().replace(/\/$/, '');
  if (configured) return configured;
  return process.env.NODE_ENV === 'production' ? null : 'http://localhost:3600';
}

async function proxy(request: NextRequest, method: string) {
  const path = request.nextUrl.pathname.split('/').filter(Boolean).slice(2).join('/'); // drop "api", "mdm"
  // Service health (database reachable, dead-letter backlog, credential expiry: no tenant data) is read-only, so GET only.
  const readOnlyHealth = method === 'GET' && path === 'health';
  if (!readOnlyHealth && !ALLOWED.some(pattern => pattern.test(path))) {
    return NextResponse.json({error: 'Not found'}, {status: 404});
  }
  const base = mdmBase();
  if (!base) return NextResponse.json({error: 'Device management is not available.', code: 'MDM_NOT_CONFIGURED'}, {status: 503});

  const guard = guardMutation(request, request.nextUrl.origin, [ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE]);
  if (!guard.ok) return NextResponse.json({error: 'Cross-origin changes are not allowed.', code: 'CSRF_REJECTED'}, {status: 403});

  const cookieToken = getAccessTokenFromCookies(request.cookies);
  const authorization = request.headers.get('authorization') || (cookieToken ? `Bearer ${cookieToken}` : '');
  if (!authorization) return NextResponse.json({error: 'Sign in to continue.'}, {status: 401});

  const headers: Record<string, string> = {authorization, 'content-type': 'application/json'};
  for (const name of ['idempotency-key', 'x-mdm-tenant', 'x-current-device-id']) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  const hasBody = !['GET', 'HEAD'].includes(method);
  try {
    const response = await fetch(`${base}/api/mdm/${path}${request.nextUrl.search}`, {
      method, headers, body: hasBody ? await request.arrayBuffer() : undefined, signal: AbortSignal.timeout(20_000), cache: 'no-store',
    });
    return new NextResponse(await response.arrayBuffer(), {status: response.status, headers: {'content-type': response.headers.get('content-type') || 'application/json', 'cache-control': 'no-store'}});
  } catch {
    return NextResponse.json({error: 'The device management service is unavailable. Try again shortly.', code: 'MDM_UNAVAILABLE'}, {status: 502});
  }
}

export const GET = (request: NextRequest) => proxy(request, 'GET');
export const POST = (request: NextRequest) => proxy(request, 'POST');
export const DELETE = (request: NextRequest) => proxy(request, 'DELETE');
