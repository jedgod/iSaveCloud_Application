import {NextResponse} from 'next/server';
import {setSessionCookies} from '@/lib/auth-cookies';

const DEMO_EMAIL = 'jwonder@isavecloud.com';
const PRIMARY_BACKEND_BASE =
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PRIVATE_API_BASE_URL ||
  'http://localhost:4000/api';
const SECONDARY_BACKEND_BASE = 'http://localhost:3801/api';
const ALLOW_LOCAL_BACKEND_FALLBACK =
  process.env.NODE_ENV !== 'production' &&
  process.env.ALLOW_LOCAL_BACKEND_FALLBACK === 'true';
const ALLOW_LOCAL_DEMO_AUTH =
  process.env.NODE_ENV !== 'production' &&
  process.env.NEXT_PUBLIC_ALLOW_DEMO === 'true';

function backendBases() {
  return [
    PRIMARY_BACKEND_BASE,
    ALLOW_LOCAL_BACKEND_FALLBACK ? SECONDARY_BACKEND_BASE : '',
  ].filter((base, index, all) => all.indexOf(base) === index);
}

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

  for (const base of backendBases()) {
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

  if (ALLOW_LOCAL_DEMO_AUTH) {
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
        'Authentication service unavailable. Confirm the API is running on port 4000.',
    },
    {status: 502},
  );
}
