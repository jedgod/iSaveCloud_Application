import {ForbiddenException, HttpException} from '@nestjs/common';
import {EntitlementsService, normalizePlanId, PLAN_FEATURES} from '../../src/entitlements/entitlements.service';

const service = (row: Record<string, unknown> | null) => new EntitlementsService({$queryRaw: async () => (row ? [row] : [])} as never);
const account = (over: Record<string, unknown> = {}) => ({plan_id: 'pro', status: 'active', max_devices: 25, trial_end: null, ...over});

describe('subscription enforcement (plan read from the platform account on every call)', () => {
  it('normalises plan ids and fails closed on unknown ones', () => {
    expect(normalizePlanId('Professional')).toBe('pro');
    expect(normalizePlanId('personal')).toBe('basic');
    expect(normalizePlanId('ENTERPRISE')).toBe('enterprise');
    expect(normalizePlanId('platinum-plus')).toBe('free');
    expect(normalizePlanId(undefined)).toBe('free');
  });

  it('free/basic can enroll personal devices and read inventory but not lock, lost mode or company enrollment', async () => {
    for (const plan_id of ['free', 'basic']) {
      const s = service(account({plan_id, max_devices: 1}));
      await expect(s.assertFeature('u', 'device.enrollment.personal')).resolves.toBeDefined();
      await expect(s.assertFeature('u', 'device.inventory')).resolves.toBeDefined();
      for (const feature of ['device.remote_lock', 'device.lost_mode', 'device.enrollment.company', 'device.erase']) {
        const error = await s.assertFeature('u', feature).catch(e => e);
        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(402);
        expect((error as HttpException).getResponse()).toMatchObject({code: 'PLAN_UPGRADE_REQUIRED'});
      }
    }
  });

  it('pro adds company enrollment, lock and lost mode; erase is enterprise only', async () => {
    const pro = service(account());
    for (const f of ['device.enrollment.company', 'device.remote_lock', 'device.lost_mode', 'device.audit']) await expect(pro.assertFeature('u', f)).resolves.toBeDefined();
    await expect(pro.assertFeature('u', 'device.erase')).rejects.toMatchObject({status: 402});
    await expect(service(account({plan_id: 'enterprise', max_devices: null})).assertFeature('u', 'device.erase')).resolves.toBeDefined();
  });

  it('a lapsed paid subscription keeps read/export/recovery access but loses management', async () => {
    const lapsed = service(account({status: 'past_due'}));
    for (const f of ['device.inventory.read', 'device.support.export', 'device.recovery.read']) await expect(lapsed.assertFeature('u', f)).resolves.toBeDefined();
    for (const f of ['device.remote_lock', 'device.lost_mode', 'device.enrollment.personal', 'device.inventory']) {
      await expect(lapsed.assertFeature('u', f)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('an expired free trial is treated as lapsed', async () => {
    const expired = service(account({plan_id: 'free', status: 'trialing', max_devices: 1, trial_end: new Date(Date.now() - 86400_000), trial_expired: true}));
    await expect(expired.assertFeature('u', 'device.enrollment.personal')).rejects.toMatchObject({status: 403});
    const trialing = service(account({plan_id: 'free', status: 'trialing', max_devices: 1, trial_end: new Date(Date.now() + 86400_000), trial_expired: false}));
    await expect(trialing.assertFeature('u', 'device.enrollment.personal')).resolves.toBeDefined();
  });

  it('an unknown or deleted account has no entitlement at all', async () => {
    await expect(service(null).assertFeature('u', 'device.inventory')).rejects.toMatchObject({status: 403});
  });

  it('enforces the per-plan device limit with the platform 402 contract', async () => {
    const s = service(account({plan_id: 'basic', max_devices: 5}));
    await expect(s.assertDeviceCapacity('u', 4)).resolves.toBeUndefined();
    const error = await s.assertDeviceCapacity('u', 5).catch(e => e);
    expect((error as HttpException).getStatus()).toBe(402);
    expect((error as HttpException).getResponse()).toMatchObject({code: 'DEVICE_LIMIT_REACHED', upgradeRequired: true});
    await expect(service(account({plan_id: 'enterprise', max_devices: null})).assertDeviceCapacity('u', 10_000)).resolves.toBeUndefined();
  });

  it('plan feature sets are strictly nested (a higher plan never loses a feature)', () => {
    const ids = ['free', 'basic', 'pro'] as const;
    for (let i = 0; i < ids.length - 1; i++) for (const f of PLAN_FEATURES[ids[i]]) expect(PLAN_FEATURES[ids[i + 1]]).toContain(f);
  });
});
