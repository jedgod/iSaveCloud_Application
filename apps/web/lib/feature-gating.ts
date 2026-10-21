import {PLAN_CATALOG, normalizePlanId} from './plan-catalog';
import {sessionStore} from './auth';

export type Plan = 'free' | 'basic' | 'pro' | 'enterprise';

export function normalizePlan(plan: string | null | undefined): Plan {
  return normalizePlanId(plan);
}

const FEATURE_ALIASES: Record<string, string[]> = {
  devices: ['devices:read'],
  recovery: ['recovery:read', 'recovery-cases:read'],
  'recovery-cases:read': ['recovery:read'],
  'recovery:read': ['recovery-cases:read'],
  'recovery-cases:create:1': ['recovery:create:1'],
  'recovery-cases:create:5': ['recovery:create:5'],
  'recovery-cases:create:25': ['recovery:create:25'],
  'recovery-cases:create:unlimited': ['recovery:create:unlimited'],
  teams: ['team-members'],
  'team-members': ['teams'],
  'api:read': ['api-access'],
  'api-access': ['api:read'],
  'agency-workspaces': ['agency-dashboard'],
  'agency-dashboard': ['agency-workspaces'],
  compliance: ['compliance-center'],
  'compliance-center': ['compliance'],
};

export function canUseFeature(plan: Plan, feature: string): boolean {
  const features = PLAN_CATALOG[plan]?.features || PLAN_CATALOG.free.features;
  if (features.includes(feature)) {
    return true;
  }
  return (FEATURE_ALIASES[feature] || []).some(alias =>
    features.includes(alias),
  );
}

export function getPreferredPlanFromStorage(): Plan {
  const user = sessionStore.getUser();
  if (!user) {
    return 'free';
  }

  return normalizePlan(user.plan || user.planId || user.tier || null);
}
