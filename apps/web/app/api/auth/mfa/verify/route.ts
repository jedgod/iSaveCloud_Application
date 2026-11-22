import {NextResponse} from 'next/server';
import {setSessionCookies} from '@/lib/auth-cookies';
import {getBackendBases} from '@/lib/backend-bases';

// Second step of sign-in for accounts with MFA. The browser only ever holds the short-lived challenge token; the session
// tokens returned by the API are put into HttpOnly cookies here, exactly as the password login route does.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const challengeToken = String(body?.challengeToken || '').trim();
  const code = String(body?.code || '').trim();
  const rememberMe = body?.rememberMe !== false;

  if (!challengeToken || !code || challengeToken.length > 200 || code.length > 64) {
    return NextResponse.json({error: 'A verification code is required.'}, {status: 400});
  }

  let lastUpstreamError: {data: unknown; status: number} | null = null;
  for (const base of getBackendBases()) {
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/auth/mfa/verify`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({challengeToken, code}),
        cache: 'no-store',
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        return setSessionCookies(NextResponse.json(data, {status: response.status}), data, rememberMe);
      }
      if (response.status < 500) {
        // Wrong code, expired or used-up challenge, lockout: pass the API's answer through, set no cookies.
        return NextResponse.json(data, {status: response.status});
      }
      lastUpstreamError = {data, status: response.status};
    } catch {
      continue;
    }
  }

  if (lastUpstreamError) {
    return NextResponse.json(lastUpstreamError.data, {status: lastUpstreamError.status});
  }
  return NextResponse.json({error: 'Authentication service unavailable. Retry shortly.'}, {status: 502});
}
