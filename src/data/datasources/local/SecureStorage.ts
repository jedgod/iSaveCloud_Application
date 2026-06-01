import {
  clearSessionStorage,
  loadSessionFromStorage,
  persistSessionToStorage,
} from '../../../../sessionStorage';
import type {User} from '../../models/User';

export const SecureStorage = {
  async getSession() {
    return loadSessionFromStorage();
  },
  async setSession(token: string, user: User) {
    await persistSessionToStorage({token, user});
  },
  async clearSession() {
    await clearSessionStorage();
  },
};
