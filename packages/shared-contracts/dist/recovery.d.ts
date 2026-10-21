export type RecoveryReadiness = {
    score: number;
    ready: boolean;
    checks: {
        recoveryPin: boolean;
        biometrics: boolean;
        trustedContacts: boolean;
        locationPermission: boolean;
        notificationPermission: boolean;
        backupEnabled: boolean;
        simChangeAlerts: boolean;
        offlineAlerts: boolean;
        pushMfa: boolean;
        recoverySecretSaved: boolean;
    };
};
//# sourceMappingURL=recovery.d.ts.map