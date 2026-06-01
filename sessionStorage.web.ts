const SESSION_KEY = 'isavecloudapp.session.v1';

type SessionPayload = {
  token: string;
  user: {
    id: number;
    name: string;
    email: string;
    role: 'admin' | 'user';
  };
};

export async function loadSessionFromStorage(): Promise<SessionPayload | null> {
  try {
    const raw = globalThis.localStorage?.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as SessionPayload) : null;
  } catch (_error) {
    return null;
  }
}

export async function persistSessionToStorage(payload: SessionPayload): Promise<void> {
  try {
    globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch (_error) {
    // Ignore storage write errors.
  }
}

export async function clearSessionStorage(): Promise<void> {
  try {
    globalThis.localStorage?.removeItem(SESSION_KEY);
  } catch (_error) {
    // Ignore storage removal errors.
  }
}
