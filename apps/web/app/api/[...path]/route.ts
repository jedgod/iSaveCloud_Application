import {NextRequest, NextResponse} from 'next/server';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  getAccessTokenFromCookies,
} from '@/lib/auth-cookies';
import {guardMutation} from '@/lib/csrf';
import {getBackendBases} from '@/lib/backend-bases';

async function proxy(request: NextRequest, path: string[], method: string) {
  const bases = getBackendBases();
  const pathPart = path.join('/');
  let lastError: string | null = null;

  const hasBody = !['GET', 'HEAD'].includes(method);
  const guard = guardMutation(request, request.nextUrl.origin, [ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE]);
  if (!guard.ok) {
    return NextResponse.json({error: 'Cross-origin changes are not allowed.', code: 'CSRF_REJECTED'}, {status: 403});
  }
  const requestContentType =
    request.headers.get('content-type') || 'application/json';
  // The exact bytes, never decoded as text: a PDF or image (multipart upload) would be corrupted by a text round-trip. JSON passes through unchanged.
  const body = hasBody ? await request.arrayBuffer() : undefined;
  const isUpload = (request.headers.get('content-type') || '').toLowerCase().startsWith('multipart/form-data');
  const cookieAccessToken = getAccessTokenFromCookies(request.cookies);
  const authorizationHeader =
    request.headers.get('authorization') ||
    (cookieAccessToken ? `Bearer ${cookieAccessToken}` : '');
  const idempotencyKey = request.headers.get('idempotency-key') || '';

  for (const base of bases) {
    const target = `${base.replace(/\/$/, '')}/${pathPart}${request.nextUrl.search}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), isUpload ? 120_000 : 20_000);

    try {
      const outboundHeaders: Record<string, string> = {
        'content-type': requestContentType,
      };

      if (authorizationHeader) {
        outboundHeaders.authorization = authorizationHeader;
      }

      if (idempotencyKey) {
        outboundHeaders['idempotency-key'] = idempotencyKey;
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
    {error: lastError || 'Proxy failed'},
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
