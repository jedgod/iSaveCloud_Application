import {NextRequest, NextResponse} from 'next/server';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  SESSION_ID_COOKIE,
  clearSessionCookies,
  setSessionCookies,
} from '@/lib/auth-cookies';
import {getBackendBases} from '@/lib/backend-bases';

function sessionIdFromExpiredAccessToken(token: string): string {
  try {
    const body = token.split('.')[0];
    if (!body) return '';
    const payload = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as {sid?: string};
    return String(payload.sid || '');
  } catch {
    return '';
  }
}

export async function POST(request: NextRequest) {
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value || '';
  const expiredAccessToken =
    request.cookies.get(ACCESS_TOKEN_COOKIE)?.value || '';
  const sessionId =
    request.cookies.get(SESSION_ID_COOKIE)?.value ||
    sessionIdFromExpiredAccessToken(expiredAccessToken);

  if (!refreshToken || !sessionId) {
    return clearSessionCookies(
      NextResponse.json(
        {error: 'A valid refresh session is required. Sign in again.'},
        {status: 401},
      ),
    );
  }

  for (const base of getBackendBases()) {
    try {
      const upstream = await fetch(`${base.replace(/\/$/, '')}/auth/refresh`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'x-client-kind': 'web'}, // the server records the client kind; sensitive actions treat web and mobile differently
        body: JSON.stringify({sessionId, refreshToken}),
        cache: 'no-store',
      });
      const payload = await upstream.json().catch(() => ({}));

      if (upstream.ok) {
        return setSessionCookies(
          NextResponse.json(payload, {status: upstream.status}),
          payload,
          true,
        );
      }

      if (upstream.status === 400 || upstream.status === 401) {
        return clearSessionCookies(
          NextResponse.json(payload, {status: upstream.status}),
        );
      }
    } catch {
      continue;
    }
  }

  return NextResponse.json(
    {error: 'Authentication refresh service is unavailable.'},
    {status: 502},
  );
}
