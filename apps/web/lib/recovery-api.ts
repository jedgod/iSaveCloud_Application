import {
  buildLiveApiUrl,
  buildLiveEventStreamUrl,
} from '@/lib/live-api-client';

export async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(buildLiveApiUrl(path), {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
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
  const url = buildLiveEventStreamUrl(`/recovery/cases/${caseId}/live`);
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
