// Expo web policy: never persist access or refresh tokens in localStorage, sessionStorage, IndexedDB, or AsyncStorage.
// Backend must issue Secure; HttpOnly; SameSite=Lax (or Strict) cookies, with CSRF/Origin protection.
export async function webSessionFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (typeof window === 'undefined') throw new Error('Browser-only session transport');
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Relative same-origin path required');
  return fetch(path, { ...init, credentials: 'same-origin', cache: 'no-store', headers: { ...init.headers } });
}
export function rejectWebTokenPersistence(): never {
  throw new Error('Web tokens must not be persisted in browser storage');
}
