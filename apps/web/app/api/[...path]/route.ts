import {NextRequest, NextResponse} from 'next/server';
import {getAccessTokenFromCookies} from '@/lib/auth-cookies';

const PRIMARY_BACKEND_BASE =
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PRIVATE_API_BASE_URL ||
  'http://localhost:4000/api';

const SECONDARY_BACKEND_BASE = 'http://localhost:3801/api';
const ALLOW_LOCAL_BACKEND_FALLBACK =
  process.env.NODE_ENV !== 'production' &&
  process.env.ALLOW_LOCAL_BACKEND_FALLBACK === 'true';

async function proxy(request: NextRequest, path: string[], method: string) {
  const bases = [
    PRIMARY_BACKEND_BASE,
    ALLOW_LOCAL_BACKEND_FALLBACK ? SECONDARY_BACKEND_BASE : '',
  ].filter((base, index, all) => all.indexOf(base) === index);
  const pathPart = path.join('/');
  let lastError: string | null = null;

  const hasBody = !['GET', 'HEAD'].includes(method);
  const requestContentType =
    request.headers.get('content-type') || 'application/json';
  const body = hasBody ? await request.text() : undefined;
  const cookieAccessToken = getAccessTokenFromCookies(request.cookies);
  const authorizationHeader =
    request.headers.get('authorization') ||
    (cookieAccessToken ? `Bearer ${cookieAccessToken}` : '');
  const forwardedUserId = request.headers.get('x-user-id') || '';

  for (const base of bases) {
    const target = `${base.replace(/\/$/, '')}/${pathPart}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);

    try {
      const outboundHeaders: Record<string, string> = {
        'content-type': requestContentType,
      };

      if (authorizationHeader) {
        outboundHeaders.authorization = authorizationHeader;
      }

      if (forwardedUserId) {
        outboundHeaders['x-user-id'] = forwardedUserId;
      }

      const response = await fetch(target, {
        method,
        headers: outboundHeaders,
        body: hasBody ? body : undefined,
        signal: controller.signal,
        cache: 'no-store',
      });

      const responseContentType = response.headers.get('content-type') || '';
      const headers = new Headers();
      const passthroughHeaderNames = [
        'content-type',
        'content-disposition',
        'cache-control',
        'pragma',
        'expires',
        'x-preview-placeholder',
      ];

      for (const headerName of passthroughHeaderNames) {
        const headerValue = response.headers.get(headerName);
        if (headerValue) {
          headers.set(headerName, headerValue);
        }
      }

      if (responseContentType.includes('text/event-stream')) {
        return new NextResponse(response.body, {
          status: response.status,
          headers,
        });
      }

      const data = await response.arrayBuffer();
      return new NextResponse(data, {
        status: response.status,
        headers,
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Proxy failed';
      continue;
    } finally {
      clearTimeout(timeout);
    }
  }

  return NextResponse.json(
    {error: lastError || 'Proxy failed', targets: bases},
    {status: 502},
  );
}

function pathFromRequest(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const parts = pathname.split('/').filter(Boolean);
  return parts.slice(1);
}

export async function GET(request: NextRequest) {
  return proxy(request, pathFromRequest(request), 'GET');
}

export async function POST(request: NextRequest) {
  return proxy(request, pathFromRequest(request), 'POST');
}

export async function PATCH(request: NextRequest) {
  return proxy(request, pathFromRequest(request), 'PATCH');
}

export async function PUT(request: NextRequest) {
  return proxy(request, pathFromRequest(request), 'PUT');
}

export async function DELETE(request: NextRequest) {
  return proxy(request, pathFromRequest(request), 'DELETE');
}
