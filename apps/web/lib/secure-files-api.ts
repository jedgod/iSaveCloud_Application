import {
  buildLiveApiUrl,
  buildLiveEventStreamUrl,
} from '@/lib/live-api-client';
import {getCurrentUser} from '@/lib/current-user';
import {emitModuleSync} from '@/lib/module-sync-bus';

function authHeaders(): Record<string, string> {
  const user = getCurrentUser();

  return {
    'Content-Type': 'application/json',
    'x-user-name': user.fullName,
    'x-user-email': user.email,
  };
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(buildLiveApiUrl(path), {
    cache: 'no-store',
    credentials: 'same-origin',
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

export async function getFileSummary() {
  return request<any>('/secure-files/summary');
}

export async function getFileFolders() {
  return request<string[]>('/secure-files/folders');
}

export async function createFileFolder(name: string) {
  const created = await request<{name: string}>('/secure-files/folders', {
    method: 'POST',
    body: JSON.stringify({name}),
  });
  emitModuleSync({
    topic: 'files',
    action: 'folder-created',
    source: 'secure-files-api',
    payload: created,
  });
  return created;
}

export async function requestSecureFiles(payload: {
  recipientEmail: string;
  message?: string;
}) {
  return request<{id: string; recipientEmail: string; status: string}>(
    '/secure-files/requests',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function scanSecureFiles() {
  const result = await request<{
    ok: boolean;
    scannedFiles: number;
    threatsFound: number;
  }>('/secure-files/scan', {method: 'POST', body: '{}'});
  emitModuleSync({
    topic: 'files',
    action: 'scan-completed',
    source: 'secure-files-api',
    payload: result,
  });
  return result;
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

export async function shareFile(
  id: string,
  payload: Record<string, unknown> = {},
) {
  const shared = await request<any>(`/secure-files/${id}/share`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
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
    credentials: 'same-origin',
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
  const controller = new AbortController();
  const url = buildLiveEventStreamUrl('/secure-files/live');
  void (async () => {
    try {
      const response = await fetch(url, {
        headers: authHeaders(),
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      while (!controller.signal.aborted) {
        const {done, value} = await reader.read();
        if (done) break;
        pending += decoder.decode(value, {stream: true});
        const events = pending.split('\n\n');
        pending = events.pop() || '';
        events.forEach(event => {
          const data = event
            .split('\n')
            .find(line => line.startsWith('data: '))
            ?.slice(6);
          if (!data) return;
          try {
            onMessage(JSON.parse(data));
          } catch {
            /* Keep stream alive on malformed events. */
          }
        });
      }
    } catch {
      // Polling on the page remains the fallback when the live stream is unavailable.
    }
  })();
  return () => controller.abort();
}
