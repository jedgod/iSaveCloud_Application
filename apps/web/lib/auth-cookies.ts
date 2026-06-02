export const ACCESS_TOKEN_COOKIE = 'isavecloud_accessToken';
export const REFRESH_TOKEN_COOKIE = 'isavecloud_refreshToken';
const LEGACY_ACCESS_TOKEN_COOKIE = 'isavecloud.accessToken';
const LEGACY_REFRESH_TOKEN_COOKIE = 'isavecloud.refreshToken';

function baseCookieOptions(maxAge?: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    ...(typeof maxAge === 'number' ? {maxAge} : {}),
  };
}

export function setSessionCookies(
  response: {
    cookies: {
      set: (
        name: string,
        value: string,
        options: Record<string, unknown>,
      ) => void;
    };
  },
  payload: {accessToken?: string; token?: string; refreshToken?: string},
  rememberMe = true,
) {
  const accessToken = payload.accessToken || payload.token;
  const maxAge = rememberMe ? 60 * 60 * 24 * 7 : undefined;

  if (accessToken) {
    response.cookies.set(
      ACCESS_TOKEN_COOKIE,
      accessToken,
      baseCookieOptions(maxAge),
    );
    response.cookies.set(
      LEGACY_ACCESS_TOKEN_COOKIE,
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
    response.cookies.set(
      LEGACY_REFRESH_TOKEN_COOKIE,
      payload.refreshToken,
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
  response.cookies.set(LEGACY_ACCESS_TOKEN_COOKIE, '', baseCookieOptions(0));
  response.cookies.set(LEGACY_REFRESH_TOKEN_COOKIE, '', baseCookieOptions(0));
  return response;
}

export function getAccessTokenFromCookies(source: {
  get: (name: string) => {value?: string} | undefined;
}) {
  return (
    source.get(ACCESS_TOKEN_COOKIE)?.value ||
    source.get(LEGACY_ACCESS_TOKEN_COOKIE)?.value ||
    null
  );
}
