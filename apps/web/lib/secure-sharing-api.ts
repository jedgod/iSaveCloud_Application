import {authSessionStore} from '@/lib/auth-client';
import {
  buildLiveApiUrl,
  buildLiveEventStreamUrl,
  getCurrentUserId,
  getLiveAccessToken,
} from '@/lib/live-api-client';
import {emitModuleSync, subscribeModuleSync} from '@/lib/module-sync-bus';

function emitShareSync(event: string, payload?: Record<string, unknown>) {
  emitModuleSync({
    topic: 'sharing',
    action: event,
    source: 'secure-sharing-api',
    payload,
  });
}

function getAccessToken(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const sessionToken = authSessionStore.read()?.accessToken;
  if (sessionToken) {
    return sessionToken;
  }
  return getLiveAccessToken();
}

function authHeaders(): Record<string, string> {
  const token = getAccessToken();
  const userId = getCurrentUserId();

  return {
    'Content-Type': 'application/json',
    'x-user-id': userId,
    ...(token ? {Authorization: `Bearer ${token}`} : {}),
  };
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(buildLiveApiUrl(path), {
    cache: 'no-store',
    ...options,
    headers: {
      ...authHeaders(),
      ...(options?.headers ?? {}),
    },
  });

  if (!res.ok) {
    throw new Error(await res.text());
  }

  return (await res.json()) as T;
}

export async function getShares() {
  return request<any[]>('/secure-sharing');
}

export async function createShare(payload: any) {
  const created = await request<any>('/secure-sharing', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  emitShareSync('created', {id: created?.id});
  return created;
}

export async function revokeShare(id: string) {
  const result = await request<any>(`/secure-sharing/${id}/revoke`, {
    method: 'PATCH',
  });

  emitShareSync('revoked', {id});
  return result;
}

export async function extendShare(id: string) {
  const result = await request<any>(`/secure-sharing/${id}/extend`, {
    method: 'PATCH',
    body: JSON.stringify({hours: 48}),
  });

  emitShareSync('extended', {id});
  return result;
}

export function subscribeShareLive(onMessage: (data: any) => void) {
  const userId = getCurrentUserId();
  const url = buildLiveEventStreamUrl('/secure-sharing/live', {userId});

  const source = new EventSource(url);

  source.onmessage = event => {
    try {
      onMessage(JSON.parse(event.data));
    } catch {
      // Keep stream running on malformed payloads.
    }
  };

  return () => source.close();
}

export function subscribeShareSync(onSync: (message: any) => void) {
  return subscribeModuleSync(event => {
    if (event.topic !== 'sharing' && event.topic !== 'access-policy') {
      return;
    }
    onSync(event);
  });
}
