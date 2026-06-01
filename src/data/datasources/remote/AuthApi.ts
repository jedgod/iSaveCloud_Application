import {http} from '../../../services/api/http';
import type {User} from '../../models/User';

export type AuthPayload = {
  token: string;
  user: User;
  expiresAt?: string;
};

export const AuthApi = {
  async signIn(email: string, password: string): Promise<AuthPayload> {
    return http.post<AuthPayload>('/api/auth/login', {email, password});
  },
  async signUp(name: string, email: string, password: string): Promise<AuthPayload> {
    return http.post<AuthPayload>('/api/auth/register', {name, email, password});
  },
  async me(token: string): Promise<{user: User}> {
    return http.get<{user: User}>('/api/auth/me', token);
  },
  async signOut(token: string): Promise<void> {
    await http.post('/api/auth/logout', undefined, token);
  },
};
