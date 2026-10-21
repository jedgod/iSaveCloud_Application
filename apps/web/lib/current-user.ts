import {authSessionStore} from '@/lib/auth-client';
import {sessionStore} from '@/lib/auth';

export type CurrentUser = {
  fullName: string;
  email: string;
  role: string;
};

const FALLBACK_USER: CurrentUser = {
  fullName: '',
  email: '',
  role: 'user',
};

export function getCurrentUser(): CurrentUser {
  if (typeof window === 'undefined') {
    return FALLBACK_USER;
  }

  const authUser = sessionStore.getUser();
  if (authUser?.name?.trim() && authUser?.email?.trim()) {
    return {
      fullName: authUser.name.trim(),
      email: authUser.email.trim(),
      role: authUser.role || 'user',
    };
  }

  const session = authSessionStore.read();
  const name = session?.user?.fullName?.trim();
  const email = session?.user?.email?.trim();

  if (!name || !email) {
    return FALLBACK_USER;
  }

  return {
    fullName: name,
    email,
    role: 'user',
  };
}
