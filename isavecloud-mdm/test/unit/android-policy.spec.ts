import {baselinePolicy, reconcileState, safeProviderState} from '../../src/mdm/android/android-policy';
import type {AmapiDevice} from '../../src/mdm/android/amapi.port';

const desired = {name: 'enterprises/E/policies/isavecloud-fully-managed', version: '3'};
const company = {enrollmentType: 'ANDROID_FULLY_MANAGED', ownership: 'COMPANY'} as const;
const byod = {enrollmentType: 'ANDROID_WORK_PROFILE', ownership: 'PERSONAL'} as const;
const remote = (over: Partial<AmapiDevice> = {}): AmapiDevice => ({name: 'enterprises/E/devices/D', state: 'ACTIVE', managementMode: 'DEVICE_OWNER', ownership: 'COMPANY_OWNED', policyCompliant: true, securityPosture: {devicePosture: 'SECURE'}, appliedPolicyName: desired.name, appliedPolicyVersion: '3', ...over});

describe('Android enrollment state machine is driven by provider readback', () => {
  it('provisioning -> owner verified -> policy pending -> policy verified', () => {
    expect(reconcileState(company, remote({state: 'PROVISIONING'}), desired).enrollmentState).toBe('PROVISIONING_PENDING');
    expect(reconcileState(company, remote({appliedPolicyName: undefined}), desired)).toMatchObject({enrollmentState: 'POLICY_PENDING', status: 'ACTIVE'});
    expect(reconcileState(company, remote({appliedPolicyVersion: '2'}), desired).enrollmentState).toBe('POLICY_PENDING');
    expect(reconcileState(company, remote(), desired)).toMatchObject({enrollmentState: 'POLICY_VERIFIED', status: 'ACTIVE'});
  });

  it('a non-compliant device is degraded, not verified', () => {
    expect(reconcileState(company, remote({policyCompliant: false}), desired)).toMatchObject({enrollmentState: 'DEGRADED', status: 'NONCOMPLIANT'});
  });

  it('wrong management mode is a mismatch: a "fully managed" claim on a work-profile device is blocked', () => {
    const result = reconcileState(company, remote({managementMode: 'PROFILE_OWNER'}), desired);
    expect(result.enrollmentState).toBe('DEGRADED');
    expect(result.status).toBe('BLOCKED');
    expect(result.mismatch).toMatch(/Expected DEVICE_OWNER/);
    expect(reconcileState(company, remote({managementMode: undefined}), desired).mismatch).toMatch(/none/);
  });

  it('ownership claimed at enrollment must match what the device reports', () => {
    // Someone enrolled a personally owned phone but claimed COMPANY ownership.
    const claimedCompany = reconcileState(company, remote({ownership: 'PERSONALLY_OWNED'}), desired);
    expect(claimedCompany).toMatchObject({status: 'BLOCKED', enrollmentState: 'DEGRADED'});
    expect(claimedCompany.mismatch).toMatch(/Ownership claimed COMPANY/);
    const claimedPersonal = reconcileState(byod, remote({managementMode: 'PROFILE_OWNER', ownership: 'COMPANY_OWNED'}), {name: 'p'});
    expect(claimedPersonal.mismatch).toMatch(/Ownership claimed PERSONAL/);
  });

  it('deleted devices are revoked and retired; disabled devices are blocked', () => {
    expect(reconcileState(company, remote({state: 'DELETED'}), desired)).toEqual({enrollmentState: 'REVOKED', status: 'RETIRED'});
    expect(reconcileState(company, remote({state: 'DISABLED'}), desired)).toMatchObject({status: 'BLOCKED'});
  });

  it('LOST is reflected in status', () => {
    expect(reconcileState(company, remote({state: 'LOST'}), desired).status).toBe('LOST');
  });

  it('a work-profile device is verified as PROFILE_OWNER', () => {
    const result = reconcileState(byod, remote({managementMode: 'PROFILE_OWNER', ownership: 'PERSONALLY_OWNED', appliedPolicyName: 'p', appliedPolicyVersion: '1'}), {name: 'p', version: '1'});
    expect(result.enrollmentState).toBe('POLICY_VERIFIED');
  });
});

describe('Android policies and stored provider state', () => {
  it('BYOD work-profile policy never touches the factory-reset switch or personal side', () => {
    const policy = baselinePolicy('ANDROID_WORK_PROFILE');
    expect(policy).not.toHaveProperty('factoryResetDisabled');
    expect(JSON.stringify(policy)).toContain('SCOPE_PROFILE');
    const reporting = policy['statusReportingSettings'] as Record<string, boolean>;
    expect(reporting['applicationReportsEnabled']).toBe(false);
    expect(reporting['networkInfoEnabled']).toBe(false);
  });

  it('company policy blocks Settings factory reset but is not described as theft-proof', () => {
    const policy = baselinePolicy('ANDROID_FULLY_MANAGED');
    expect(policy['factoryResetDisabled']).toBe(true);
    expect(JSON.stringify(policy).toLowerCase()).not.toContain('theft');
  });

  it('only a small safe subset of the provider device resource is ever stored', () => {
    const noisy = {...remote(), networkInfo: {imei: '123'}, applicationReports: [{packageName: 'dating.app'}], memoryInfo: {}, userName: 'enterprises/E/users/1', lastKnownLocation: {lat: 1}, hardwareInfo: {serialNumber: 'SN'}} as AmapiDevice;
    const stored = safeProviderState(noisy);
    expect(Object.keys(stored).sort()).toEqual(['androidVersion', 'appliedPolicyName', 'appliedPolicyVersion', 'managementMode', 'policyCompliant', 'securityPosture', 'state']);
    expect(JSON.stringify(stored)).not.toMatch(/imei|dating|serial|lat/i);
  });
});
