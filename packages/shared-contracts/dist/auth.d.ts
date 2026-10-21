export type AuthenticatedUser = {
    id: string;
    email: string;
    displayName: string | null;
    emailVerified: boolean;
    phoneVerified: boolean;
};
export type AuthSession = {
    accessToken: string;
    refreshToken: string;
    user: AuthenticatedUser;
};
export type RuntimeInfo = {
    environment: string;
    apiInstance: string;
    databaseFingerprint: string;
    contractVersion: string;
};
//# sourceMappingURL=auth.d.ts.map