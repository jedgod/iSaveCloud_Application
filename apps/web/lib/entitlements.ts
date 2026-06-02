import {authSessionStore} from './auth-client';
import {sessionStore} from './auth';
import {
  getPlanDefinition,
  normalizePlanId as normalizePlanIdFromCatalog,
  type SubscriptionPlanLevel,
} from './plan-catalog';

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
  };
  trial?: {
    trialDays: number;
    trialStartedAt: string | null;
    trialExpiresAt: string | null;
    daysRemaining: number | null;
    expired: boolean;
    cardOnFile: boolean;
    paymentActivationUrl: string;
  };
  billing?: {
    cardOnFile: boolean;
    paymentActivationUrl: string;
  };
  limits?: {
    storageGb?: number;
    devices?: number | null;
    recoveryCases?: number | null;
  };
  features: string[];
};

const PLAN_RANK: Record<SubscriptionPlanLevel, number> = {
  free: 0,
  basic: 1,
  pro: 2,
  enterprise: 3,
};

function getToken() {
  if (typeof window === 'undefined') {
    return null;
  }
  return authSessionStore.read()?.accessToken || sessionStore.getAccessToken();
}

function getLocalUserPlan(): SubscriptionPlanLevel {
  if (typeof window === 'undefined') {
    return 'free';
  }

  const raw =
    localStorage.getItem('isavecloud.user') ||
    sessionStorage.getItem('isavecloud.user');
  if (!raw) {
    return 'free';
  }

  try {
    const user = JSON.parse(raw) as {
      plan?: string;
      planId?: string;
      tier?: string;
    };
    return normalizePlanId(user.plan || user.planId || user.tier || null);
  } catch {
    return 'free';
  }
}

export async function getEntitlements(): Promise<EntitlementsResponse> {
  const token = getToken();
  const response = await fetch('/api/me/entitlements', {
    headers: token ? {Authorization: `Bearer ${token}`} : {},
    cache: 'no-store',
  });

  if (!response.ok) {
    if (process.env.NODE_ENV !== 'production') {
      const plan = getLocalUserPlan();
      return {
        user: {
          id: 'local-user',
          email: 'jwonder@isavecloud.com',
          fullName: 'Jerry Wonder',
        },
        plan: {
          id: plan,
          tier: plan.toUpperCase(),
          subscriptionStatus: 'trialing',
        },
        trial: {
          trialDays: 30,
          trialStartedAt: null,
          trialExpiresAt: null,
          daysRemaining: null,
          expired: false,
          cardOnFile: false,
          paymentActivationUrl: '/billing?activatePayment=1&plan=basic',
        },
        billing: {
          cardOnFile: false,
          paymentActivationUrl: '/billing?activatePayment=1&plan=basic',
        },
        limits: {
          storageGb: getPlanDefinition(plan).storageGb,
          devices: getPlanDefinition(plan).devices,
          recoveryCases: getPlanDefinition(plan).recoveryCases,
        },
        features: getPlanDefinition(plan).features,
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
  return normalizePlanIdFromCatalog(planId);
}

export function hasMinimumPlan(
  planId: string | undefined,
  minimumPlan: SubscriptionPlanLevel,
) {
  return PLAN_RANK[normalizePlanId(planId)] >= PLAN_RANK[minimumPlan];
}

export function getDashboardVariant(planId?: string | null) {
  const normalizedPlan = normalizePlanId(planId);

  if (normalizedPlan === 'enterprise') {
    return {
      eyebrow: 'Agency Dashboard',
      title: 'Enterprise agency workspace enabled',
      description:
        'Your organization can use enterprise-grade agency controls, compliance, and high-volume recovery operations.',
    };
  }

  if (normalizedPlan === 'pro') {
    return {
      eyebrow: 'Team / Pro Dashboard',
      title: 'Pro collaboration tools enabled',
      description:
        'Team workflows, analytics, secure sharing, and backup controls are available on this account.',
    };
  }

  if (normalizedPlan === 'basic') {
    return {
      eyebrow: 'Personal Dashboard',
      title: 'Personal recovery workspace enabled',
      description:
        'Your account can manage personal devices, files, vault records, and recovery cases from this dashboard.',
    };
  }

  return {
    eyebrow: 'Free Dashboard',
    title: 'Free plan with starter limits',
    description:
      'You can use core features with free limits and upgrade anytime for higher capacity and advanced controls.',
  };
}
