export const ACCESS_TOKEN_COOKIE = 'isavecloud_accessToken';
export const REFRESH_TOKEN_COOKIE = 'isavecloud_refreshToken';
export const SESSION_ID_COOKIE = 'isavecloud_sessionId';

function baseCookieOptions(maxAge?: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    ...(typeof maxAge === 'number' ? {maxAge} : {}),
  };
}

export function setSessionCookies<
  T extends {
    cookies: {
      set: (
        name: string,
        value: string,
        options: Record<string, unknown>,
      ) => void;
    };
  },
>(
  response: T,
  payload: {
    accessToken?: string;
    token?: string;
    refreshToken?: string;
    sessionId?: string;
  },
  rememberMe = true,
): T {
  const accessToken = payload.accessToken || payload.token;
  const maxAge = rememberMe ? 60 * 60 * 24 * 7 : undefined;

  if (accessToken) {
    response.cookies.set(
      ACCESS_TOKEN_COOKIE,
      accessToken,
      baseCookieOptions(maxAge),
    );
  }

  if (payload.refreshToken) {
    response.cookies.set(
      REFRESH_TOKEN_COOKIE,
      payload.refreshToken,
      baseCookieOptions(maxAge),
    );
  }

  if (payload.sessionId) {
    response.cookies.set(
      SESSION_ID_COOKIE,
      payload.sessionId,
      baseCookieOptions(maxAge),
    );
  }

  return response;
}

export function clearSessionCookies<
  T extends {
    cookies: {
      set: (
        name: string,
        value: string,
        options: Record<string, unknown>,
      ) => void;
    };
  },
>(response: T): T {
  response.cookies.set(ACCESS_TOKEN_COOKIE, '', baseCookieOptions(0));
  response.cookies.set(REFRESH_TOKEN_COOKIE, '', baseCookieOptions(0));
  response.cookies.set(SESSION_ID_COOKIE, '', baseCookieOptions(0));
  return response;
}

export function getAccessTokenFromCookies(source: {
  get: (name: string) => {value?: string} | undefined;
}) {
  return source.get(ACCESS_TOKEN_COOKIE)?.value || null;
}
