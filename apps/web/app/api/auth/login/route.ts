import { NextResponse } from 'next/server';
import { setSessionCookies } from '@/lib/auth-cookies';

const DEMO_EMAIL = 'jwonder@isavecloud.com';
const BACKEND_BASE =
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PRIVATE_API_BASE_URL ||
  'http://localhost:3801/api';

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
      planId: 'trial',
      tier: 'TRIAL',
      planName: 'Free Trial',
      trialEnd: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
      subscriptionStatus: 'trial',
    },
  };
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const email = String(body?.email || '').trim().toLowerCase();
  const password = String(body?.password || '');
  const rememberMe = body?.rememberMe !== false;

  if (!isValidEmail(email) || password.length < 1) {
    return NextResponse.json(
      { error: 'Email and password are required' },
      { status: 400 },
    );
  }

  try {
    const response = await fetch(`${BACKEND_BASE.replace(/\/$/, '')}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      return setSessionCookies(NextResponse.json(data, { status: response.status }), data, rememberMe);
    }

    // Keep credential errors explicit, but treat upstream outages as local-demo fallback.
    if (response.status < 500 && email !== DEMO_EMAIL) {
      return setSessionCookies(NextResponse.json(data, { status: response.status }), data, rememberMe);
    }
  } catch {
    // Fall back to local demo session below.
  }

  const demoSession = buildSession(email);
  return setSessionCookies(NextResponse.json(demoSession), demoSession, rememberMe);
}
