import {NextResponse} from 'next/server';
import {allowLocalAuthFallback, getBackendBases} from '@/lib/backend-bases';

export async function POST(req: Request) {
  const body = await req.json();
  const requestOrigin = new URL(req.url).origin;

  if (!body.email || !body.password) {
    return NextResponse.json({error: 'Missing required fields'}, {status: 400});
  }

  for (const base of getBackendBases()) {
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/auth/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'x-client-kind': 'web'}, // the server records the client kind; sensitive actions treat web and mobile differently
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

  if (!allowLocalAuthFallback(requestOrigin)) {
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
