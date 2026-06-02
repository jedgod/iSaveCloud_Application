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

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get('token') || '';

  if (!token) {
    return NextResponse.json(
      {error: 'Verification token is required'},
      {status: 400},
    );
  }

  if (ALLOW_LOCAL_DEMO_AUTH && token.startsWith('local-verification-')) {
    return NextResponse.json({
      ok: true,
      message: 'Email verified. You can now log in.',
    });
  }

  for (const base of backendBases()) {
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
