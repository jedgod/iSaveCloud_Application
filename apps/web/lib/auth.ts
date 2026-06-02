import {postJson} from './api';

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
  accessToken: string;
  refreshToken?: string;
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

const ACCESS_KEY = 'isavecloud.accessToken';
const REFRESH_KEY = 'isavecloud.refreshToken';
const USER_KEY = 'isavecloud.user';

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

function normalizeSession(
  payload: LoginResponse | RegisterResponse,
): AuthSession {
  const accessToken = payload.accessToken || payload.token;
  if (!accessToken) {
    throw new Error(
      'Authentication succeeded but no access token was returned',
    );
  }

  return {
    accessToken,
    refreshToken: payload.refreshToken,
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

    inactiveStorage.removeItem(ACCESS_KEY);
    inactiveStorage.removeItem(REFRESH_KEY);
    inactiveStorage.removeItem(USER_KEY);

    activeStorage.setItem(ACCESS_KEY, session.accessToken);
    activeStorage.setItem('isavecloud_token', session.accessToken);
    if (session.refreshToken) {
      activeStorage.setItem(REFRESH_KEY, session.refreshToken);
    }
    if (session.user) {
      activeStorage.setItem(USER_KEY, JSON.stringify(session.user));
    }
  },

  getAccessToken(): string | null {
    if (!isBrowser()) {
      return null;
    }
    return (
      localStorage.getItem(ACCESS_KEY) ||
      sessionStorage.getItem(ACCESS_KEY) ||
      null
    );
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
      credentials: 'same-origin',
      keepalive: true,
    });
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem('isavecloud_token');
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(ACCESS_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(USER_KEY);
  },
};
