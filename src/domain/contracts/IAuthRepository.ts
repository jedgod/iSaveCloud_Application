import type {User} from '../../data/models/User';

export interface IAuthRepository {
  signIn(email: string, password: string): Promise<{token: string; user: User}>;
  signUp(name: string, email: string, password: string): Promise<{token: string; user: User}>;
  restoreSession(): Promise<{token: string; user: User} | null>;
  signOut(token: string): Promise<void>;
}
