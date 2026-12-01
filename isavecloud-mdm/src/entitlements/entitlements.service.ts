import {ForbiddenException, HttpException, Injectable} from '@nestjs/common';

/** 402 is the platform's existing "upgrade required" contract (see the API's DEVICE_LIMIT_REACHED). */
const paymentRequired = (body: Record<string, unknown>) => new HttpException(body, 402);
import {PrismaService} from '../common/prisma.service';

export type PlanId = 'free' | 'basic' | 'pro' | 'enterprise';

/** Features that remain available when a subscription has lapsed: a customer can always see, export and recover their own data. */
export const ALWAYS_ALLOWED = new Set(['device.inventory.read', 'device.support.export', 'device.recovery.read', 'billing.manage']);

/**
 * Plan -> MDM features. Plan ids and device limits mirror the platform's own catalog (web lib/plan-catalog.ts, api lib/entitlements.js);
 * the plan itself is read from the canonical public.users row on every call, never from the token or a copy in this service.
 */
export const PLAN_FEATURES: Record<PlanId, string[]> = {
  free: ['device.inventory', 'device.inventory.read', 'device.enrollment.personal', 'device.support.export', 'device.recovery.read'],
  basic: ['device.inventory', 'device.inventory.read', 'device.enrollment.personal', 'device.policy.basic', 'device.support.export', 'device.recovery.read'],
  pro: [
    'device.inventory', 'device.inventory.read', 'device.enrollment.personal', 'device.enrollment.company', 'device.policy.basic', 'device.policy.advanced',
    'device.remote_lock', 'device.lost_mode', 'device.audit', 'device.support.export', 'device.recovery.read',
  ],
  enterprise: ['*'],
};

export type AccountEntitlement = {
  found: boolean;
  planId: PlanId;
  status: string;
  /** True when the plan is paid but the subscription is not active, or the free trial has run out. Management features are then read-only. */
  lapsed: boolean;
  maxDevices: number | null;
  trialEndsAt: Date | null;
};

const DEFAULT_MAX_DEVICES: Record<PlanId, number | null> = {free: 1, basic: 5, pro: 25, enterprise: null};
const ACTIVE = new Set(['active', 'trialing']);

export function normalizePlanId(planId: unknown): PlanId {
  const value = String(planId || '').toLowerCase();
  if (value === 'enterprise') return 'enterprise';
  if (value === 'pro' || value === 'professional') return 'pro';
  if (value === 'basic' || value === 'personal') return 'basic';
  return 'free'; // unknown plan ids fail closed to the lowest tier
}

@Injectable()
export class EntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  async load(userId: string): Promise<AccountEntitlement> {
    // Trial expiry is decided by PostgreSQL (the platform's timestamps are `timestamp without time zone`; reading them in JS would assume UTC).
    const rows = await this.prisma.$queryRaw<{plan_id: string | null; status: string | null; max_devices: number | null; trial_end: Date | null; trial_expired: boolean | null}[]>`
      SELECT COALESCE(plan_id, plan, 'free') AS plan_id, subscription_status AS status, max_devices,
             COALESCE(trial_expires_at, trial_end) AS trial_end,
             (COALESCE(trial_expires_at, trial_end) < now()) AS trial_expired
        FROM users WHERE id = ${userId} AND account_deleted_at IS NULL LIMIT 1`;
    const row = rows[0];
    if (!row) return {found: false, planId: 'free', status: 'none', lapsed: true, maxDevices: 0, trialEndsAt: null};
    const planId = normalizePlanId(row.plan_id);
    const status = String(row.status || 'active').toLowerCase();
    const trialExpired = planId === 'free' && row.trial_expired === true && status === 'trialing';
    const lapsed = (planId !== 'free' && !ACTIVE.has(status)) || trialExpired;
    return {found: true, planId, status, lapsed, maxDevices: row.max_devices == null ? DEFAULT_MAX_DEVICES[planId] : Number(row.max_devices), trialEndsAt: row.trial_end};
  }

  hasFeature(ent: AccountEntitlement, feature: string): boolean {
    if (!ent.found) return false;
    if (ALWAYS_ALLOWED.has(feature)) return true;
    if (ent.lapsed) return false;
    const features = PLAN_FEATURES[ent.planId];
    return features.includes('*') || features.includes(feature);
  }

  /** Throws a 403 (lapsed) or 402 (plan too low, the platform's "upgrade required" contract). Called at queue time AND again at dispatch time. */
  async assertFeature(userId: string, feature: string): Promise<AccountEntitlement> {
    const ent = await this.load(userId);
    if (!ent.found) throw new ForbiddenException({code: 'ACCOUNT_NOT_FOUND', message: 'No active iSaveCloud account'});
    if (ALWAYS_ALLOWED.has(feature)) return ent;
    if (ent.lapsed) throw new ForbiddenException({code: 'SUBSCRIPTION_INACTIVE', message: 'Your subscription is not active. You can still view and export your data.', currentPlan: ent.planId});
    if (!this.hasFeature(ent, feature)) throw paymentRequired({code: 'PLAN_UPGRADE_REQUIRED', message: `Your plan does not include ${feature}`, currentPlan: ent.planId, feature});
    return ent;
  }

  /** Managed devices count against the same per-plan device limit as registered devices. */
  async assertDeviceCapacity(userId: string, currentCount: number): Promise<void> {
    const ent = await this.load(userId);
    if (ent.maxDevices != null && currentCount >= ent.maxDevices) {
      throw paymentRequired({code: 'DEVICE_LIMIT_REACHED', message: 'Device limit reached for your plan', currentPlan: ent.planId, upgradeRequired: true});
    }
  }
}
