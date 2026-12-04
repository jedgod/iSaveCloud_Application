import {BYOD_INVENTORY_ALLOWLIST, DeviceFacts, evaluateAll, evaluateCapability, filterInventory, fullControl, inventoryQueries} from '../../src/mdm/domain/capabilities';
import {COMMAND_CATALOG, enrollmentAllowedFor, sanitizeParams} from '../../src/mdm/domain/command-catalog';

const fresh = new Date();
const base: DeviceFacts = {platform: 'IOS', ownership: 'COMPANY', status: 'ACTIVE', enrollmentState: 'POLICY_VERIFIED', isSupervised: true, capabilitiesAt: fresh};
const at = (facts: Partial<DeviceFacts>) => ({...base, ...facts});

describe('capabilities: honest, verified, ownership-aware', () => {
  it('a supervised company iPhone can lock, use Lost Mode and erase', () => {
    for (const c of ['DeviceLock', 'EnableLostMode', 'DisableLostMode', 'EraseDevice', 'RestartDevice']) expect(evaluateCapability(c, base).status).toBe('available');
  });

  it('BYOD: device-wide control is never available, whatever else is true', () => {
    for (const platform of ['IOS', 'ANDROID'] as const) {
      const facts = at({platform, ownership: 'PERSONAL', isSupervised: false, androidManagementMode: platform === 'ANDROID' ? 'PROFILE_OWNER' : null});
      for (const c of Object.keys(COMMAND_CATALOG).filter(name => COMMAND_CATALOG[name].scope === 'device' && COMMAND_CATALOG[name].platforms.includes(platform))) {
        expect(evaluateCapability(c, facts).status).toBe('blocked_byod');
      }
      expect(evaluateCapability('RetireDevice', facts).status).toBe('available'); // selective removal of managed data is the BYOD action
      expect(evaluateCapability('DeviceInformation', facts).status).toBe('available');
    }
  });

  it('a company Apple device that is not supervised cannot use Lost Mode', () => {
    expect(evaluateCapability('EnableLostMode', at({isSupervised: false}))).toMatchObject({status: 'enrollment_required'});
  });

  it('Android: full control needs a verified DEVICE_OWNER, not just a registered phone', () => {
    const android = at({platform: 'ANDROID', isSupervised: false});
    expect(evaluateCapability('EnableLostMode', android).status).toBe('enrollment_required');
    expect(evaluateCapability('EnableLostMode', {...android, androidManagementMode: 'PROFILE_OWNER'}).status).toBe('enrollment_required');
    expect(evaluateCapability('EnableLostMode', {...android, androidManagementMode: 'DEVICE_OWNER'}).status).toBe('available');
    expect(fullControl({...android, androidManagementMode: 'DEVICE_OWNER'})).toBe(true);
  });

  it('nothing beyond inventory is offered until management has been verified by the provider', () => {
    for (const enrollmentState of ['NOT_ENROLLED', 'PROVISIONING_PENDING', 'DEGRADED', 'REVOKED'] as const) {
      expect(evaluateCapability('DeviceLock', at({enrollmentState})).status).toBe('enrollment_required');
    }
  });

  it('stale facts must be refreshed before a high-impact command is offered', () => {
    const old = new Date(Date.now() - 48 * 3600_000);
    expect(evaluateCapability('DeviceLock', at({capabilitiesAt: old})).status).toBe('stale');
    expect(evaluateCapability('DeviceLock', at({capabilitiesAt: null})).status).toBe('stale');
    expect(evaluateCapability('DeviceInformation', at({capabilitiesAt: old})).status).toBe('available'); // refreshing is how staleness is fixed
  });

  it('retired, blocked or pending devices offer nothing', () => {
    for (const status of ['RETIRED', 'BLOCKED', 'PENDING', 'ENROLLING', 'RETIRING']) expect(evaluateCapability('DeviceInformation', at({status})).status).toBe('device_inactive');
  });

  it('Play Lost Mode Sound needs Lost Mode to be on, and is not an Android command', () => {
    expect(evaluateCapability('PlayLostModeSound', base).status).toBe('lost_mode_required');
    expect(evaluateCapability('PlayLostModeSound', at({inLostMode: true})).status).toBe('available');
    expect(evaluateCapability('PlayLostModeSound', at({platform: 'ANDROID'})).status).toBe('unsupported');
  });

  it('an unknown command is unsupported', () => {
    expect(evaluateCapability('rm -rf /', base).status).toBe('unsupported');
    expect(evaluateAll(base)).toHaveLength(Object.keys(COMMAND_CATALOG).length);
  });
});

describe('BYOD data minimisation', () => {
  it('queries only the minimal allow-list for personal devices and drops everything else on ingest', () => {
    expect(inventoryQueries('PERSONAL')).toEqual([...BYOD_INVENTORY_ALLOWLIST]);
    const reported = {OSVersion: '18.1', ModelName: 'iPhone', SerialNumber: 'X1', UDID: 'U', InstalledApps: ['Dating App'], Location: '1,2', DeviceName: "Sam's phone"};
    const kept = filterInventory('PERSONAL', reported);
    expect(Object.keys(kept).sort()).toEqual(['ModelName', 'OSVersion']);
    expect(kept).not.toHaveProperty('InstalledApps');
    expect(kept).not.toHaveProperty('Location');
    expect(kept).not.toHaveProperty('SerialNumber');
  });

  it('company devices may also report serial number and name, but never apps or location', () => {
    const kept = filterInventory('COMPANY', {SerialNumber: 'X1', DeviceName: 'Ops phone', InstalledApps: ['x'], Location: '1,2'});
    expect(Object.keys(kept).sort()).toEqual(['DeviceName', 'SerialNumber']);
  });
});

describe('enrollment type vs ownership', () => {
  it('personal devices cannot use device-wide enrollment, company devices cannot use BYOD enrollment', () => {
    expect(enrollmentAllowedFor('PERSONAL', 'APPLE_USER_ENROLLMENT', 'IOS')).toBeNull();
    expect(enrollmentAllowedFor('PERSONAL', 'ANDROID_WORK_PROFILE', 'ANDROID')).toBeNull();
    expect(enrollmentAllowedFor('PERSONAL', 'APPLE_ADE', 'IOS')).toMatch(/User Enrollment or a work profile/);
    expect(enrollmentAllowedFor('PERSONAL', 'APPLE_DEVICE_ENROLLMENT', 'IOS')).toMatch(/User Enrollment/);
    expect(enrollmentAllowedFor('PERSONAL', 'ANDROID_FULLY_MANAGED', 'ANDROID')).toMatch(/work profile/);
    expect(enrollmentAllowedFor('COMPANY', 'APPLE_USER_ENROLLMENT', 'IOS')).toMatch(/company-owned/i);
    expect(enrollmentAllowedFor('COMPANY', 'ANDROID_WORK_PROFILE', 'ANDROID')).toMatch(/company-owned/i);
    expect(enrollmentAllowedFor('COMPANY', 'ANDROID_FULLY_MANAGED', 'ANDROID')).toBeNull();
    expect(enrollmentAllowedFor('COMPANY', 'APPLE_ADE', 'IPADOS')).toBeNull();
  });
  it('rejects a platform/enrollment mismatch', () => {
    expect(enrollmentAllowedFor('COMPANY', 'APPLE_ADE', 'ANDROID')).toMatch(/match the device platform/);
    expect(enrollmentAllowedFor('COMPANY', 'ANDROID_FULLY_MANAGED', 'IOS')).toMatch(/match the device platform/);
  });
});

describe('command parameters are whitelisted', () => {
  const lost = COMMAND_CATALOG['EnableLostMode'];
  it('accepts only declared parameters', () => {
    expect(sanitizeParams(lost, {message: 'Call me', phoneNumber: '555'})).toEqual({message: 'Call me', phoneNumber: '555'});
    expect(() => sanitizeParams(lost, {message: 'x', shell: 'rm -rf /'})).toThrow('not allowed');
  });
  it('requires required parameters and enforces limits and character rules', () => {
    expect(() => sanitizeParams(lost, {})).toThrow('required');
    expect(() => sanitizeParams(lost, {message: 'x'.repeat(201)})).toThrow('too long');
    expect(() => sanitizeParams(lost, {message: '<script>'})).toThrow('not allowed');
    expect(() => sanitizeParams(lost, {message: 'line\u0000break'})).toThrow('not allowed');
    expect(() => sanitizeParams(lost, {message: 5 as unknown as string})).toThrow('must be text');
  });
  it('commands without parameters accept none', () => {
    expect(() => sanitizeParams(COMMAND_CATALOG['EraseDevice'], {anything: 'x'})).toThrow('not allowed');
  });
});
