import {NextResponse} from 'next/server';
import {
  getAccessTokenFromCookies,
  setSessionCookies,
} from '@/lib/auth-cookies';

const BACKEND_BASE =
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PRIVATE_API_BASE_URL ||
  'http://localhost:4000/api';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const incomingAuth = req.headers.get('authorization') || '';
  const cookieToken = getAccessTokenFromCookies({
    get: name => {
      const match = req.headers
        .get('cookie')
        ?.split(';')
        .map(value => value.trim())
        .find(value => value.startsWith(`${name}=`));
      return match ? {value: decodeURIComponent(match.split('=').slice(1).join('='))} : undefined;
    },
  });

  try {
    const response = await fetch(
      `${BACKEND_BASE.replace(/\/$/, '')}/billing/confirm-payment`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(incomingAuth
            ? {Authorization: incomingAuth}
            : cookieToken
            ? {Authorization: `Bearer ${cookieToken}`}
            : {}),
        },
        body: JSON.stringify(body || {}),
        cache: 'no-store',
      },
    );
    const data = await response.json().catch(() => ({}));
    const nextResponse = NextResponse.json(data, {status: response.status});

    if (response.ok) {
      return setSessionCookies(nextResponse, data, true);
    }

    return nextResponse;
  } catch {
    return NextResponse.json(
      {error: 'Payment service unavailable. Confirm the API is running on port 4000.'},
      {status: 502},
    );
  }
}
