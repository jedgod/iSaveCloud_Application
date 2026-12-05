import {NextResponse} from 'next/server';
import {createHmac} from 'node:crypto';
import {setSessionCookies} from '@/lib/auth-cookies';
import {allowLocalAuthFallback, getBackendBases} from '@/lib/backend-bases';

const DEMO_EMAIL = String(process.env.DEMO_EMAIL || '')
  .trim()
  .toLowerCase();
const DEMO_PASSWORD = String(process.env.DEMO_PASSWORD || '');

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function buildSession(email: string) {
  const now = Date.now();
  const localPart = email.split('@')[0] || 'user';
  const accessToken = buildSignedDevelopmentToken(email);

  return {
    accessToken,
    refreshToken: `local-refresh-${now}`,
    user: {
      id: 'local-demo-user',
      name: email === DEMO_EMAIL ? 'Jerry Wonder' : localPart,
      email,
      role: 'user',
      planId: 'free',
      tier: 'FREE',
      planName: 'Free',
      subscriptionStatus: 'active',
      limits: {
        storageGb: 0.5,
        devices: 1,
        recoveryCases: 1,
        evidenceExport: 'Basic',
      },
    },
  };
}

function buildSignedDevelopmentToken(email: string): string {
  const secret = process.env.JWT_SECRET || process.env.AUTH_TOKEN_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is required for local development tokens');
  }
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'local-demo-user',
      email,
      planId: 'free',
      tier: 'FREE',
      demo: true,
      exp: Math.floor(Date.now() / 1000) + 15 * 60,
    }),
  ).toString('base64url');
  const signature = createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
}

function canUseLocalAccountFallback(
  email: string,
  password: string,
  requestOrigin?: string,
): boolean {
  return (
    allowLocalAuthFallback(requestOrigin) &&
    DEMO_EMAIL.length > 3 &&
    DEMO_PASSWORD.length >= 12 &&
    email === DEMO_EMAIL &&
    password === DEMO_PASSWORD
  );
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const requestOrigin = new URL(req.url).origin;
  const email = String(body?.email || '')
    .trim()
    .toLowerCase();
  const password = String(body?.password || '');
  const rememberMe = body?.rememberMe !== false;
  const contextHeaders: Record<string, string> = {};
  const contextKey = process.env.AUTH_CONTEXT_PROXY_SECRET;
  if (contextKey && process.env.AUTH_TRUST_INGRESS_HEADERS === 'true') {
    const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
    const country = (req.headers.get('x-vercel-ip-country') || req.headers.get('cf-ipcountry') || '').toUpperCase();
    const timestamp = String(Date.now());
    contextHeaders['x-auth-client-ip'] = ip;
    contextHeaders['x-auth-client-country'] = country;
    contextHeaders['x-auth-context-time'] = timestamp;
    contextHeaders['x-auth-context-proof'] = createHmac('sha256', contextKey).update(JSON.stringify({email, ip, country, timestamp})).digest('hex');
  }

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
        headers: {'Content-Type': 'application/json', ...contextHeaders},
        body: JSON.stringify({email, password, deviceFingerprintHash: typeof body?.deviceFingerprintHash === 'string' ? body.deviceFingerprintHash.slice(0,128) : undefined}),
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
      if (response.status < 500) {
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

  if (canUseLocalAccountFallback(email, password, requestOrigin)) {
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
