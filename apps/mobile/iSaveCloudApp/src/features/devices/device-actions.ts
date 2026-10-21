export type MobilePlan = 'trial' | 'basic' | 'pro' | 'enterprise';

export type MobileDeviceActions = {
  isSameDevice: boolean;
  canViewMap: boolean;
  canViewLastLocation: boolean;
  canReceiveSimChangeAlerts: boolean;
  canReceiveNetworkAlerts: boolean;
  canReceiveTamperAlerts: boolean;
  canStorePhoneData: boolean;
  canStoreData: boolean;
  canLocate: boolean;
  canLock: boolean;
  canLostMode: boolean;
  canPlayAlarm: boolean;
  canBackup: boolean;
  canNotifyContacts: boolean;
  canGenerateRecoveryCase: boolean;
  disabledReason: string | null;
};

export function normalizeMobilePlan(plan?: string | null): MobilePlan {
  const normalized = String(plan || '').trim().toLowerCase();
  if (normalized.includes('enterprise')) return 'enterprise';
  if (normalized.includes('pro') || normalized.includes('professional')) return 'pro';
  if (normalized.includes('basic') || normalized.includes('personal')) return 'basic';
  return 'trial';
}

export function getMobileDeviceActions({
  currentDeviceId,
  targetDeviceId,
  plan,
}: {
  currentDeviceId: string;
  targetDeviceId: string;
  plan: MobilePlan;
}): MobileDeviceActions {
  const isSameDevice = Boolean(currentDeviceId) && currentDeviceId === targetDeviceId;
  const isPaidPlan = plan !== 'trial';
  const hasBackupPlan = ['basic', 'pro', 'enterprise'].includes(plan);

  return {
    isSameDevice,
    canViewMap: true,
    canViewLastLocation: true,
    canReceiveSimChangeAlerts: true,
    canReceiveNetworkAlerts: true,
    canReceiveTamperAlerts: true,
    canStorePhoneData: isSameDevice || hasBackupPlan,
    canStoreData: isSameDevice || hasBackupPlan,

    canLocate: !isSameDevice,
    canLock: !isSameDevice && isPaidPlan,
    canLostMode: !isSameDevice && isPaidPlan,
    canPlayAlarm: !isSameDevice && isPaidPlan,
    canBackup: !isSameDevice && hasBackupPlan,
    canNotifyContacts: !isSameDevice && isPaidPlan,
    canGenerateRecoveryCase: !isSameDevice,

    disabledReason: isSameDevice
      ? 'Remote actions cannot be performed on this same mobile device.'
      : !isPaidPlan
        ? 'Upgrade required to use this remote security action.'
        : null,
  };
}
