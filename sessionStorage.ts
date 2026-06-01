export type SessionPayload = {
  token: string;
  user: {
    id: number;
    name: string;
    email: string;
    role: 'admin' | 'user';
  };
};

export async function loadSessionFromStorage(): Promise<SessionPayload | null> {
  return null;
}

export async function persistSessionToStorage(_payload: SessionPayload): Promise<void> {
  return;
}

export async function clearSessionStorage(): Promise<void> {
  return;
}
