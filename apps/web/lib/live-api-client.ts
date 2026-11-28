import {authSessionStore} from '@/lib/auth-client';

const DEFAULT_API_URL = '/api';
let refreshPromise: Promise<boolean> | null = null;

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
  return null;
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
  const request = () => fetch(buildLiveApiUrl(path), {
    ...options,
    credentials: 'same-origin',
    headers: {
      ...(options?.body == null || (typeof FormData !== 'undefined' && options.body instanceof FormData) ? {} : {'Content-Type': 'application/json'}),
      ...(options?.headers ?? {}),
    },
  });

  let response = await request();

  if (response.status === 401) {
    if (!refreshPromise) {
      refreshPromise = refreshLiveSession().finally(() => {
        refreshPromise = null;
      });
    }
    const refreshed = await refreshPromise;
    if (refreshed) {
      response = await request();
    }
  }

  if (!response.ok) {
    throw new Error(await response.text());
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

async function refreshLiveSession(): Promise<boolean> {
  const response = await fetch('/api/auth/refresh', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: '{}',
    credentials: 'same-origin',
  });

  if (!response.ok) {
    return false;
  }

  const payload = await response.json().catch(() => null);
  const modernSession = authSessionStore.read();
  if (modernSession?.user) {
    authSessionStore.save({
      ...modernSession,
      sessionId:
        typeof payload?.sessionId === 'string'
          ? payload.sessionId
          : modernSession.sessionId,
    });
  }

  return true;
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
