import { ForbiddenException } from '@nestjs/common';
import { DeviceActionPolicyService } from '../src/remote-protection/policy/device-action-policy.service';
import { ManagedDevice } from '../src/remote-protection/interfaces/ports';

describe('DeviceActionPolicyService', () => {
  const policy = new DeviceActionPolicyService();
  const base: ManagedDevice = {
    id: 'd1', tenantId: 't1', userId: 'u1', platform: 'ANDROID',
    ownership: 'CORPORATE_OWNED', enrollmentMode: 'ANDROID_FULLY_MANAGED',
    enrollmentActive: true, supervised: false, riskScore: 10,
    lostModeActive: false, capabilities: [],
  };

  it('refuses remote lock on BYOD', () => {
    expect(() => policy.assertAllowed({ ...base, ownership: 'PERSONAL_BYOD' }, 'LOCK'))
      .toThrow(ForbiddenException);
  });

  it('allows eligible fully managed corporate Android Lost Mode', () => {
    expect(() => policy.assertAllowed(base, 'ENABLE_LOST_MODE')).not.toThrow();
  });

  it('refuses iOS Lost Mode on unsupervised enrollment', () => {
    expect(() => policy.assertAllowed({
      ...base, platform: 'APPLE', enrollmentMode: 'APPLE_DEVICE_ENROLLMENT', supervised: false,
    }, 'ENABLE_LOST_MODE')).toThrow(ForbiddenException);
  });

  it('blocks high-risk account actions at risk score 80 or higher', () => {
    expect(() => policy.assertAllowed({ ...base, riskScore: 80 }, 'ERASE_DEVICE'))
      .toThrow(ForbiddenException);
  });

  it('allows disabling an already active Lost Mode even when risk is high', () => {
    expect(() => policy.assertAllowed({ ...base, riskScore: 95, lostModeActive: true }, 'DISABLE_LOST_MODE'))
      .not.toThrow();
  });

  it('refuses reset hardening for personal Work Profile devices', () => {
    expect(() => policy.assertAllowed({
      ...base, ownership: 'PERSONAL_BYOD', enrollmentMode: 'ANDROID_WORK_PROFILE',
    }, 'APPLY_RESET_HARDENING')).toThrow(ForbiddenException);
  });
});
