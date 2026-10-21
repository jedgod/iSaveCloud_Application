export interface AuthSession {
  token: string;
  accessToken: string;
  refreshToken?: string;
  sessionId?: string;
  accessTokenExpiresAt?: string;
  refreshTokenExpiresAt?: string;
  userId: string;
  role: string;
  user: AuthUser;
}

export interface AuthUser {
  id: string;
  userId?: string;
  name: string;
  fullName?: string;
  email: string;
  role: string;
  planId?: string;
  tier?: string;
  planName?: string;
  subscriptionStatus?: string;
  limits?: {
    storageGb?: number;
    devices?: number;
    recoveryCases?: number;
    evidenceExport?: string;
  };
}
