import {postJson} from './api';
import {MfaRequiredError, readMfaChallenge} from './mfa-login';

export {MfaRequiredError} from './mfa-login';

export type AuthUser = {
  id: number | string;
  userId?: string;
  name: string;
  fullName?: string;
  email: string;
  role?: string;
  plan?: string;
  planId?: string;
  tier?: string;
  planName?: string;
  trialEnd?: string;
  subscriptionStatus?: string;
};

export type AuthSession = {
  accessToken?: string;
  refreshToken?: string;
  sessionId?: string;
  user?: AuthUser;
};

type LoginResponse = {
  token?: string;
  accessToken?: string;
  refreshToken?: string;
  user?: AuthUser;
};

type RegisterResponse = LoginResponse;

type StorageTarget = 'local' | 'session';

const USER_KEY = 'isavecloud.user';
const SESSION_META_KEY = 'isavecloud.sessionMeta';

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

function normalizeSession(
  payload: LoginResponse | RegisterResponse,
): AuthSession {
  return {
    accessToken: payload.accessToken || payload.token,
    refreshToken: payload.refreshToken,
    sessionId:
      typeof (payload as {sessionId?: unknown}).sessionId === 'string'
        ? (payload as {sessionId?: string}).sessionId
        : undefined,
    user: payload.user,
  };
}

export async function login(
  email: string,
  password: string,
): Promise<AuthSession> {
  const payload = await postJson<LoginResponse>('/api/auth/login', {
    email,
    password,
  });
  return normalizeSession(payload);
}

export async function loginWithPreference(
  email: string,
  password: string,
  rememberMe: boolean,
): Promise<AuthSession> {
  const payload = await postJson<LoginResponse>('/api/auth/login', {
    email,
    password,
    rememberMe,
  });
  const challenge = readMfaChallenge(payload);
  if (challenge) {
    // The account has a second factor: no session exists yet. The caller shows the code step.
    throw new MfaRequiredError(challenge);
  }
  return normalizeSession(payload);
}

export async function completeMfaLogin(
  challengeToken: string,
  code: string,
  rememberMe: boolean,
): Promise<AuthSession> {
  const payload = await postJson<LoginResponse>('/api/auth/mfa/verify', {
    challengeToken,
    code,
    rememberMe,
  });
  return normalizeSession(payload);
}

export async function register(
  name: string,
  email: string,
  password: string,
): Promise<AuthSession> {
  const payload = await postJson<RegisterResponse>('/api/auth/register', {
    name,
    email,
    password,
  });
  return normalizeSession(payload);
}

export const sessionStore = {
  save(session: AuthSession, target: StorageTarget = 'local'): void {
    if (!isBrowser()) {
      return;
    }

    const activeStorage = target === 'local' ? localStorage : sessionStorage;
    const inactiveStorage = target === 'local' ? sessionStorage : localStorage;

    inactiveStorage.removeItem(USER_KEY);
    inactiveStorage.removeItem(SESSION_META_KEY);

    if (session.user) {
      activeStorage.setItem(USER_KEY, JSON.stringify(session.user));
    }
    if (session.sessionId) {
      activeStorage.setItem(
        SESSION_META_KEY,
        JSON.stringify({sessionId: session.sessionId}),
      );
    }
  },

  getAccessToken(): string | null {
    // Access tokens are kept in httpOnly cookies only.
    return null;
  },

  getSessionId(): string | null {
    if (!isBrowser()) {
      return null;
    }

    const raw =
      localStorage.getItem(SESSION_META_KEY) ||
      sessionStorage.getItem(SESSION_META_KEY);
    if (!raw) {
      return null;
    }

    try {
      const parsed = JSON.parse(raw) as {sessionId?: string};
      return parsed.sessionId || null;
    } catch {
      return null;
    }
  },

  getUser(): AuthUser | null {
    if (!isBrowser()) {
      return null;
    }

    const raw =
      localStorage.getItem(USER_KEY) || sessionStorage.getItem(USER_KEY);
    if (!raw) {
      return null;
    }

    try {
      return JSON.parse(raw) as AuthUser;
    } catch {
      return null;
    }
  },

  clear(): void {
    if (!isBrowser()) {
      return;
    }
    void fetch('/api/auth/logout', {
      method: 'POST',
      // The middleware rejects non-JSON mutating requests with 415, which would leave the cookies in place.
      headers: {'Content-Type': 'application/json'},
      body: '{}',
      credentials: 'same-origin',
      keepalive: true,
    });
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(SESSION_META_KEY);
    sessionStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(SESSION_META_KEY);
  },
};
