import {NextResponse} from 'next/server';
import {allowLocalAuthFallback, getBackendBases} from '@/lib/backend-bases';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get('token') || '';

  if (!token) {
    return NextResponse.json(
      {error: 'Verification token is required'},
      {status: 400},
    );
  }

  if (allowLocalAuthFallback(url.origin) && token.startsWith('local-verification-')) {
    return NextResponse.json({
      ok: true,
      message: 'Email verified. You can now log in.',
    });
  }

  for (const base of getBackendBases()) {
    try {
      const response = await fetch(
        `${base.replace(
          /\/$/,
          '',
        )}/auth/verify-email?token=${encodeURIComponent(token)}`,
        {cache: 'no-store'},
      );
      const data = await response.json().catch(() => ({}));
      return NextResponse.json(data, {status: response.status});
    } catch {
      continue;
    }
  }

  return NextResponse.json(
    {error: 'Unable to reach verification service'},
    {status: 502},
  );
}
