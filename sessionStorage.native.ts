import AsyncStorage from '@react-native-async-storage/async-storage';

type SessionPayload = {
  token: string;
  user: {
    id: number;
    name: string;
    email: string;
    role: 'admin' | 'user';
  };
};

const SESSION_KEY = 'isavecloudapp.session.v1';

export async function loadSessionFromStorage(): Promise<SessionPayload | null> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as SessionPayload) : null;
  } catch (_error) {
    return null;
  }
}

export async function persistSessionToStorage(payload: SessionPayload): Promise<void> {
  try {
    await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch (_error) {
    // Ignore storage write errors.
  }
}

export async function clearSessionStorage(): Promise<void> {
  try {
    await AsyncStorage.removeItem(SESSION_KEY);
  } catch (_error) {
    // Ignore storage removal errors.
  }
}
