import {SecureStorage} from '../datasources/local/SecureStorage';
import {AuthApi} from '../datasources/remote/AuthApi';
import type {IAuthRepository} from '../../domain/contracts/IAuthRepository';

export class AuthRepository implements IAuthRepository {
  async signIn(email: string, password: string) {
    const payload = await AuthApi.signIn(email, password);
    await SecureStorage.setSession(payload.token, payload.user);
    return {token: payload.token, user: payload.user};
  }

  async signUp(name: string, email: string, password: string) {
    const payload = await AuthApi.signUp(name, email, password);
    await SecureStorage.setSession(payload.token, payload.user);
    return {token: payload.token, user: payload.user};
  }

  async restoreSession() {
    const session = await SecureStorage.getSession();
    if (!session?.token) {
      return null;
    }

    const profile = await AuthApi.me(session.token);
    await SecureStorage.setSession(session.token, profile.user);
    return {token: session.token, user: profile.user};
  }

  async signOut(token: string) {
    await AuthApi.signOut(token);
    await SecureStorage.clearSession();
  }
}
