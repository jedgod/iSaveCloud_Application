export type AuthSession = {
  accessToken?: string;
  refreshToken?: string;
  sessionId?: string;
  user: {
    id: string;
    userId: string;
    fullName: string;
    email: string;
    plan: 'FREE' | 'PRO' | 'BUSINESS';
    mfaEnabled: boolean;
  };
};

export type RegisterPayload = {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  country: string;
  password: string;
  enable2FA: boolean;
  trustedDevice: boolean;
  deviceName: string;
  platform: string;
  acceptTerms: boolean;
};

const SESSION_KEY = 'isavecloud.session.v1';

type StoredAuthSession = Omit<AuthSession, 'accessToken' | 'refreshToken'>;

export const authSessionStore = {
  save(session: AuthSession, remember = true): void {
    const storage = remember ? window.localStorage : window.sessionStorage;
    const persisted: StoredAuthSession = {
      user: session.user,
      sessionId: session.sessionId,
    };
    storage.setItem(SESSION_KEY, JSON.stringify(persisted));
  },
  read(): StoredAuthSession | null {
    const raw =
      window.localStorage.getItem(SESSION_KEY) ??
      window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as StoredAuthSession;
    } catch {
      return null;
    }
  },
  clear(): void {
    window.localStorage.removeItem(SESSION_KEY);
    window.sessionStorage.removeItem(SESSION_KEY);
  },
};

async function postJson<T>(url: string, payload: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.message ?? 'Request failed. Please try again.');
  }

  return data as T;
}

export async function loginWithPassword(
  email: string,
  password: string,
): Promise<AuthSession> {
  return postJson<AuthSession>('/api/auth/login', {email, password});
}

export async function registerAccount(
  payload: RegisterPayload,
): Promise<AuthSession> {
  if (!payload.acceptTerms) {
    throw new Error(
      'Accept the iSaveCloud security and privacy terms to continue.',
    );
  }
  return postJson<AuthSession>('/api/auth/register', payload);
}

export function generateUserId(): string {
  const year = new Date().getFullYear();
  const segment = crypto
    .getRandomValues(new Uint32Array(1))[0]
    .toString(36)
    .slice(0, 6)
    .toUpperCase();
  return `ISAVE-${year}-${segment}`;
}

