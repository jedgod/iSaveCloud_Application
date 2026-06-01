declare module './sessionStorage' {
  export type SessionPayload = {
    token: string;
    user: {
      id: number;
      name: string;
      email: string;
      role: 'admin' | 'user';
    };
  };

  export function loadSessionFromStorage(): Promise<SessionPayload | null>;
  export function persistSessionToStorage(payload: SessionPayload): Promise<void>;
  export function clearSessionStorage(): Promise<void>;
}
