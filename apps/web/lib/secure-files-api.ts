import {authSessionStore} from '@/lib/auth-client';
import {
  buildLiveApiUrl,
  buildLiveEventStreamUrl,
  getCurrentUserId,
  getLiveAccessToken,
} from '@/lib/live-api-client';
import {getCurrentUser} from '@/lib/current-user';
import {emitModuleSync} from '@/lib/module-sync-bus';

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
  const user = getCurrentUser();

  return {
    'Content-Type': 'application/json',
    'x-user-id': userId,
    'x-user-name': user.fullName,
    'x-user-email': user.email,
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

export async function getFiles(params?: {
  q?: string;
  folder?: string;
  sensitivity?: string;
}) {
  const query = new URLSearchParams();

  if (params?.q) {
    query.set('q', params.q);
  }
  if (params?.folder) {
    query.set('folder', params.folder);
  }
  if (params?.sensitivity) {
    query.set('sensitivity', params.sensitivity);
  }

  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request<any[]>(`/secure-files${suffix}`);
}

export async function getFileActivity() {
  return request<any[]>('/secure-files/activity');
}

export async function uploadSecureFile(payload: any) {
  const created = await request<any>('/secure-files/upload', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  emitModuleSync({
    topic: 'files',
    action: 'uploaded',
    source: 'secure-files-api',
    payload: {id: created?.id},
  });

  return created;
}

export async function shareFile(id: string) {
  const shared = await request<any>(`/secure-files/${id}/share`, {
    method: 'PATCH',
  });

  emitModuleSync({
    topic: 'files',
    action: 'shared',
    source: 'secure-files-api',
    payload: {id},
  });

  return shared;
}

export async function restoreVersion(id: string) {
  const restored = await request<any>(`/secure-files/${id}/restore-version`, {
    method: 'PATCH',
  });

  emitModuleSync({
    topic: 'files',
    action: 'restored',
    source: 'secure-files-api',
    payload: {id},
  });

  return restored;
}

export async function deleteFile(id: string) {
  const deleted = await request<any>(`/secure-files/${id}`, {
    method: 'DELETE',
  });

  emitModuleSync({
    topic: 'files',
    action: 'deleted',
    source: 'secure-files-api',
    payload: {id},
  });

  return deleted;
}

export async function fetchFileContent(id: string) {
  const res = await fetch(buildLiveApiUrl(`/secure-files/${id}/content`), {
    cache: 'no-store',
    headers: authHeaders(),
  });

  if (!res.ok) {
    throw new Error(await res.text());
  }

  return {
    blob: await res.blob(),
    contentType: res.headers.get('content-type') || '',
    isPlaceholder: res.headers.get('x-preview-placeholder') === '1',
  };
}

export function subscribeFileLive(onMessage: (data: any) => void) {
  const userId = getCurrentUserId();
  const url = buildLiveEventStreamUrl('/secure-files/live', {userId});

  const source = new EventSource(url);

  source.onmessage = event => {
    try {
      onMessage(JSON.parse(event.data));
    } catch {
      // Keep stream alive on malformed events.
    }
  };

  return () => source.close();
}
