export type DevicePlatform = 'ios' | 'android';
export type DeviceRegistrationStatus = 'DRAFT' | 'PENDING_OWNERSHIP_VERIFICATION' | 'UNDER_REVIEW' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'REMOVED';
export type DeviceOwnershipType = 'PERSONAL' | 'BUSINESS' | 'FAMILY';
export type DeviceConnectionStatus = 'ONLINE' | 'OFFLINE' | 'UNKNOWN';
export type DeviceRegistrationMetadata = {
    registrationStatus: DeviceRegistrationStatus;
    ownershipScore: number | null;
    ownershipType: DeviceOwnershipType | null;
    purchaseDate: string | null;
    purchaseCountry: string | null;
    carrier: string | null;
    deviceColor: string | null;
    purchasedCapacity: string | null;
    serialNumberMasked: string | null;
    imei1Masked: string | null;
    imei2Masked: string | null;
    eidMasked: string | null;
    iccidMasked: string | null;
    ownershipVerifiedAt: string | null;
    registrationCertificateAvailable: boolean;
};
export type DeviceSummary = {
    id: string;
    uniqueDeviceId: string;
    displayName: string;
    platform: DevicePlatform;
    brand: string | null;
    model: string | null;
    modelNumber: string | null;
    status: DeviceConnectionStatus;
    lastSeenAt: string | null;
    registrationMetadata: DeviceRegistrationMetadata | null;
};
export type DeviceDetails = DeviceSummary & {
    osVersion: string | null;
    appVersion: string | null;
    batteryLevel: number | null;
    charging: boolean | null;
    storageAvailableBytes: number | null;
    storageTotalBytes: number | null;
    networkType: string | null;
    notificationStatus: string | null;
    backupStatus: string | null;
};
//# sourceMappingURL=devices.d.ts.map