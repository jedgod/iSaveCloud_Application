import {NextResponse} from 'next/server';
import {setSessionCookies} from '@/lib/auth-cookies';
import {allowLocalAuthFallback, getBackendBases} from '@/lib/backend-bases';

const DEMO_EMAIL = 'jwonder@isavecloud.com';
const DEMO_PASSWORD = 'Etikese86';

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function buildSession(email: string) {
  const now = Date.now();
  const localPart = email.split('@')[0] || 'user';

  return {
    accessToken: `local-token-${now}`,
    refreshToken: `local-refresh-${now}`,
    user: {
      id: `usr_${now}`,
      name: email === DEMO_EMAIL ? 'Jerry Wonder' : localPart,
      email,
      role: 'user',
      planId: 'free',
      tier: 'FREE',
      planName: 'Free',
      subscriptionStatus: 'active',
      limits: {
        storageGb: 3,
        devices: 1,
        recoveryCases: 1,
        evidenceExport: 'Basic',
      },
    },
  };
}

function canUseLocalAccountFallback(email: string, password: string): boolean {
  return (
    allowLocalAuthFallback() && email === DEMO_EMAIL && password === DEMO_PASSWORD
  );
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const email = String(body?.email || '')
    .trim()
    .toLowerCase();
  const password = String(body?.password || '');
  const rememberMe = body?.rememberMe !== false;

  if (!isValidEmail(email) || password.length < 1) {
    return NextResponse.json(
      {error: 'Email and password are required'},
      {status: 400},
    );
  }

  let lastUpstreamError: {data: unknown; status: number} | null = null;

  for (const base of getBackendBases()) {
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({email, password}),
        cache: 'no-store',
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        return setSessionCookies(
          NextResponse.json(data, {status: response.status}),
          data,
          rememberMe,
        );
      }

      // Keep credential errors explicit, but continue failover for upstream failures.
      if (response.status < 500 && email !== DEMO_EMAIL) {
        return setSessionCookies(
          NextResponse.json(data, {status: response.status}),
          data,
          rememberMe,
        );
      }

      lastUpstreamError = {data, status: response.status};
    } catch {
      continue;
    }
  }

  if (canUseLocalAccountFallback(email, password)) {
    const demoSession = buildSession(email);
    return setSessionCookies(
      NextResponse.json(demoSession),
      demoSession,
      rememberMe,
    );
  }

  if (lastUpstreamError) {
    return NextResponse.json(lastUpstreamError.data, {
      status: lastUpstreamError.status,
    });
  }

  return NextResponse.json(
    {
      error:
        'Authentication service unavailable. Start the API or retry after restart completes.',
    },
    {status: 502},
  );
}
