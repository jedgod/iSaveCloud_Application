import {authSessionStore} from '@/lib/auth-client';
import {
  buildLiveApiUrl,
  buildLiveEventStreamUrl,
  getCurrentUserId,
  getLiveAccessToken,
} from '@/lib/live-api-client';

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

export async function apiGet<T>(path: string): Promise<T> {
  const token = getAccessToken();
  const userId = getCurrentUserId();

  const response = await fetch(buildLiveApiUrl(path), {
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': userId,
      ...(token ? {Authorization: `Bearer ${token}`} : {}),
    },
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  return (await response.json()) as T;
}

export function subscribeCaseLive(
  caseId: string,
  onMessage: (data: unknown) => void,
): () => void {
  const userId = getCurrentUserId();
  const url = buildLiveEventStreamUrl(`/recovery/cases/${caseId}/live`, {
    userId,
  });
  const source = new EventSource(url);

  source.onmessage = event => {
    try {
      onMessage(JSON.parse(event.data));
    } catch {
      // Ignore malformed messages to keep stream alive.
    }
  };

  return () => source.close();
}
