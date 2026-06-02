import {sessionStore} from './auth';

export async function registerUser(payload: {
  fullName: string;
  email: string;
  password: string;
}) {
  const response = await fetch('/api/auth/register', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || data.message || 'Registration failed');
  }
  return data;
}

export async function loginUser(payload: {email: string; password: string}) {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || data.message || 'Login failed');
  }

  const token = data.accessToken || data.token;
  if (token) {
    sessionStore.save(
      {
        accessToken: token,
        refreshToken: data.refreshToken,
        user: data.user,
      },
      'local',
    );
  }
  return data;
}

export async function verifyEmail(token: string) {
  const response = await fetch(
    `/api/auth/verify-email?token=${encodeURIComponent(token)}`,
    {
      cache: 'no-store',
    },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || data.message || 'Email verification failed');
  }
  return data;
}
