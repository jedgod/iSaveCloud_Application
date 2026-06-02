import {NextResponse} from 'next/server';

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

export async function POST(req: Request) {
  const body = await req.json();
  const requestOrigin = new URL(req.url).origin;

  if (!body.email || !body.password) {
    return NextResponse.json({error: 'Missing required fields'}, {status: 400});
  }

  for (const base of backendBases()) {
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/auth/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          ...body,
          fullName:
            body.fullName ||
            [body.firstName, body.lastName].filter(Boolean).join(' ').trim() ||
            body.name,
        }),
        cache: 'no-store',
      });

      const data = await response.json().catch(() => ({}));
      if (response.status >= 500) {
        continue;
      }
      const verificationUrl =
        typeof data.verificationUrl === 'string'
          ? data.verificationUrl.replace(
              /^https?:\/\/localhost:\d+/,
              requestOrigin,
            )
          : data.verificationUrl;

      return NextResponse.json(
        {...data, verificationUrl},
        {status: response.status},
      );
    } catch {
      continue;
    }
  }

  if (!ALLOW_LOCAL_DEMO_AUTH) {
    return NextResponse.json(
      {error: 'Registration service unavailable'},
      {status: 502},
    );
  }

  const now = Date.now();
  const fullName =
    [body.firstName, body.lastName].filter(Boolean).join(' ').trim() ||
    body.name ||
    'iSaveCloud User';
  const userId =
    body.userId || `ISAVE-${new Date().getFullYear()}-${String(now).slice(-6)}`;

  return NextResponse.json({
    ok: true,
    message:
      'Your free iSaveCloud account is ready. Verify your email, then sign in.',
    verificationUrl: `${requestOrigin}/verify-email?token=local-verification-${now}`,
    user: {
      id: `usr_${now}`,
      userId,
      fullName,
      name: fullName,
      email: body.email,
      phone: body.phone,
      country: body.country,
      role: 'user',
      emailVerified: false,
      planId: 'free',
      tier: 'FREE',
      subscriptionStatus: 'active',
      limits: {
        storageGb: 3,
        devices: 1,
        recoveryCases: 1,
        evidenceExport: 'Basic',
      },
      twoFactorEnabled: body.enable2FA,
    },
  });
}
