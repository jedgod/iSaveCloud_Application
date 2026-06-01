export type EntitlementsResponse = {
  user: {
    id: string;
    email: string;
    fullName: string;
  };
  plan: {
    id: string;
    tier: string;
    subscriptionStatus: string;
    trialEnd?: string;
  };
  features: string[];
};

export type SubscriptionPlanLevel = 'trial' | 'basic' | 'pro' | 'enterprise';

const PLAN_RANK: Record<SubscriptionPlanLevel, number> = {
  trial: 0,
  basic: 1,
  pro: 2,
  enterprise: 3,
};

function getToken() {
  if (typeof window === 'undefined') return null;
  return (
    localStorage.getItem('isavecloud_token') ||
    localStorage.getItem('isavecloud.accessToken') ||
    sessionStorage.getItem('isavecloud.accessToken')
  );
}

export async function getEntitlements(): Promise<EntitlementsResponse> {
  const token = getToken();
  const response = await fetch('/api/me/entitlements', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
  });

  if (!response.ok) {
    if (process.env.NODE_ENV !== 'production') {
      return {
        user: {
          id: 'local-user',
          email: 'jwonder@isavecloud.com',
          fullName: 'Jerry Wonder',
        },
        plan: {
          id: 'basic_trial',
          tier: 'BASIC',
          subscriptionStatus: 'trialing',
          trialEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        },
        features: [
          'dashboard',
          'devices:read',
          'devices:create:1',
          'recovery-cases:read',
          'recovery-cases:create:1',
          'evidence:basic',
          'reports:basic',
          'storage:3gb',
        ],
      };
    }
    throw new Error('Failed to load entitlements');
  }

  return response.json();
}

export function canAccess(features: string[], feature: string) {
  return features.includes('*') || features.includes(feature);
}

export function normalizePlanId(planId?: string | null): SubscriptionPlanLevel {
  const normalized = String(planId || '').toLowerCase();

  if (normalized === 'enterprise') return 'enterprise';
  if (normalized === 'pro' || normalized === 'professional') return 'pro';
  if (normalized === 'basic' || normalized === 'personal') return 'basic';
  return 'trial';
}

export function hasMinimumPlan(planId: string | undefined, minimumPlan: SubscriptionPlanLevel) {
  return PLAN_RANK[normalizePlanId(planId)] >= PLAN_RANK[minimumPlan];
}

export function getDashboardVariant(planId?: string | null) {
  const normalizedPlan = normalizePlanId(planId);

  if (normalizedPlan === 'enterprise') {
    return {
      eyebrow: 'Agency Dashboard',
      title: 'Enterprise agency workspace enabled',
      description: 'Your organization can use enterprise-grade agency controls, compliance, and high-volume recovery operations.',
    };
  }

  if (normalizedPlan === 'pro') {
    return {
      eyebrow: 'Team / Pro Dashboard',
      title: 'Pro collaboration tools enabled',
      description: 'Team workflows, analytics, secure sharing, and backup controls are available on this account.',
    };
  }

  if (normalizedPlan === 'basic') {
    return {
      eyebrow: 'Personal Dashboard',
      title: 'Personal recovery workspace enabled',
      description: 'Your account can manage personal devices, files, vault records, and recovery cases from this dashboard.',
    };
  }

  return {
    eyebrow: 'Basic Dashboard',
    title: 'Trial access is limited to the basic dashboard',
    description: 'Upgrade to Basic or Pro to unlock personal tools, and move to Enterprise for agency controls.',
  };
}
