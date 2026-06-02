import {authSessionStore} from '@/lib/auth-client';
import {sessionStore} from '@/lib/auth';

const DEFAULT_API_URL = '/api';

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function getLiveApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    const normalized = trimTrailingSlash(configured);
    if (!normalized) {
      return '/api';
    }

    if (/^https?:\/\//i.test(normalized)) {
      try {
        const parsed = new URL(normalized);
        if (!parsed.pathname || parsed.pathname === '/') {
          parsed.pathname = '/api';
        }
        return trimTrailingSlash(parsed.toString());
      } catch {
        return normalized;
      }
    }

    return normalized;
  }
  return DEFAULT_API_URL;
}

export function getLiveAccessToken(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const sessionToken = authSessionStore.read()?.accessToken;
  if (sessionToken) {
    return sessionToken;
  }
  return sessionStore.getAccessToken();
}

export function getCurrentUserId(): string {
  if (typeof window === 'undefined') {
    return 'local-user';
  }

  try {
    const session = authSessionStore.read();
    return session?.user?.id || session?.user?.userId || 'local-user';
  } catch {
    return 'local-user';
  }
}

export function buildLiveApiUrl(path: string): string {
  const base = getLiveApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export async function liveRequest<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const token = getLiveAccessToken();
  const userId = getCurrentUserId();

  const response = await fetch(buildLiveApiUrl(path), {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': userId,
      ...(token ? {Authorization: `Bearer ${token}`} : {}),
      ...(options?.headers ?? {}),
    },
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function buildLiveEventStreamUrl(
  path: string,
  params?: Record<string, string>,
): string {
  const target = buildLiveApiUrl(path);
  const url = /^https?:\/\//i.test(target)
    ? new URL(target)
    : new URL(
        target,
        typeof window !== 'undefined'
          ? window.location.origin
          : 'http://localhost',
      );
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });
  }
  return url.toString();
}
