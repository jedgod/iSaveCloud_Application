export type BackupStatus = 'NOT_CONFIGURED' | 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
export type BackupSummary = {
    deviceId: string;
    status: BackupStatus;
    lastBackupAt: string | null;
    bytesStored: number;
};
//# sourceMappingURL=backups.d.ts.map