import type {EnrollmentState, ManagedDevice} from '../../generated/client';
import type {AmapiDevice} from './amapi.port';

/**
 * Baseline Android Enterprise policies. They differ by ownership on purpose:
 *  - work profile (BYOD): scoped to the PROFILE. Nothing here touches personal apps, the factory reset switch or device-wide settings.
 *  - fully managed (company): device-wide controls, including blocking a factory reset from Settings.
 * A factory-reset block is a device-owner control, not theft-proof (recovery mode, OEM tools and hardware resets can bypass it); it is never described as such.
 */
export function baselinePolicy(kind: 'ANDROID_WORK_PROFILE' | 'ANDROID_FULLY_MANAGED' | 'ANDROID_DEDICATED'): Record<string, unknown> {
  if (kind === 'ANDROID_WORK_PROFILE') {
    return {
      passwordRequirements: {passwordScope: 'SCOPE_PROFILE', passwordQuality: 'NUMERIC_COMPLEX', passwordMinimumLength: 6},
      // Personal side stays the owner's: no restrictions on personal apps, accounts or location.
      personalUsagePolicies: {accountTypesWithManagementDisabled: [], maxDaysWithWorkOff: 30},
      shareLocationDisabled: false,
      statusReportingSettings: {applicationReportsEnabled: false, deviceSettingsEnabled: true, softwareInfoEnabled: true, hardwareStatusEnabled: false, networkInfoEnabled: false, memoryInfoEnabled: false, displayInfoEnabled: false, powerManagementEventsEnabled: false, commonCriteriaModeEnabled: false},
    };
  }
  return {
    passwordRequirements: {passwordQuality: 'NUMERIC_COMPLEX', passwordMinimumLength: 6},
    factoryResetDisabled: true,
    safeBootDisabled: true,
    advancedSecurityOverrides: {untrustedAppsPolicy: 'DISALLOW_INSTALL', developerSettings: 'DEVELOPER_SETTINGS_DISABLED'},
    statusReportingSettings: {applicationReportsEnabled: false, deviceSettingsEnabled: true, softwareInfoEnabled: true, hardwareStatusEnabled: true, networkInfoEnabled: false, memoryInfoEnabled: false, displayInfoEnabled: false},
  };
}

export const POLICY_IDS = {ANDROID_WORK_PROFILE: 'isavecloud-work-profile', ANDROID_FULLY_MANAGED: 'isavecloud-fully-managed', ANDROID_DEDICATED: 'isavecloud-dedicated'} as const;

/** The only provider fields that are ever stored, and only these. Personal-device network, memory, application and location data is never read into the database. */
export type SafeProviderState = {state?: string; managementMode?: string; appliedPolicyName?: string; appliedPolicyVersion?: string; policyCompliant?: boolean; androidVersion?: string};

export function safeProviderState(device: AmapiDevice): SafeProviderState {
  return {state: device.state, managementMode: device.managementMode, appliedPolicyName: device.appliedPolicyName, appliedPolicyVersion: device.appliedPolicyVersion, policyCompliant: device.policyCompliant, androidVersion: device.softwareInfo?.androidVersion};
}

export type Reconciled = {
  enrollmentState: EnrollmentState;
  status: ManagedDevice['status'];
  /** A mismatch between what the person/organisation chose and what the device reports. Must block control actions and be audited. */
  mismatch?: string;
};

/**
 * Enrollment is a state machine driven by provider READBACK, never by a claim: not enrolled -> provisioning pending -> owner verified ->
 * policy pending -> policy verified, with degraded and revoked on the way out.
 */
export function reconcileState(device: Pick<ManagedDevice, 'enrollmentType' | 'ownership'>, remote: AmapiDevice, desiredPolicy: {name: string; version?: string} | null): Reconciled {
  if (remote.state === 'DELETED') return {enrollmentState: 'REVOKED', status: 'RETIRED'};
  if (remote.state === 'PROVISIONING') return {enrollmentState: 'PROVISIONING_PENDING', status: 'ENROLLING'};
  if (remote.state === 'DISABLED') return {enrollmentState: 'DEGRADED', status: 'BLOCKED'};

  const expectedMode = device.enrollmentType === 'ANDROID_WORK_PROFILE' ? 'PROFILE_OWNER' : 'DEVICE_OWNER';
  const expectedOwnership = device.ownership === 'PERSONAL' ? 'PERSONALLY_OWNED' : 'COMPANY_OWNED';
  if (remote.managementMode !== expectedMode) return {enrollmentState: 'DEGRADED', status: 'BLOCKED', mismatch: `Expected ${expectedMode} but the device reports ${remote.managementMode ?? 'none'}`};
  // A device that says it is personally owned can never be treated as company-owned (and the reverse): the claim made at enrollment must match the device.
  if (remote.ownership && remote.ownership !== expectedOwnership) return {enrollmentState: 'DEGRADED', status: 'BLOCKED', mismatch: `Ownership claimed ${device.ownership} but the device reports ${remote.ownership}`};

  const status: ManagedDevice['status'] = remote.state === 'LOST' ? 'LOST' : remote.policyCompliant === false ? 'NONCOMPLIANT' : 'ACTIVE';
  const applied = remote.appliedPolicyName && desiredPolicy && remote.appliedPolicyName === desiredPolicy.name && (!desiredPolicy.version || Number(remote.appliedPolicyVersion) >= Number(desiredPolicy.version));
  if (!applied) return {enrollmentState: 'POLICY_PENDING', status};
  return {enrollmentState: remote.policyCompliant === false ? 'DEGRADED' : 'POLICY_VERIFIED', status};
}
