export type SubscriptionPlanLevel = 'free' | 'basic' | 'pro' | 'enterprise';

export type PlanDefinition = {
  id: SubscriptionPlanLevel;
  name: string;
  subtitle: string;
  monthlyUsd: number;
  storageGb: number;
  devices: number | null;
  recoveryCases: number | null;
  evidenceExport: 'Basic' | 'Standard' | 'Advanced' | 'Forensic';
  teamMembers: boolean;
  apiAccess: boolean;
  agencyDashboard: boolean;
  complianceCenter: boolean;
  prioritySupport: false | 'Email' | 'Priority' | '24/7';
  features: string[];
  isPopular?: boolean;
};

const FREE_FEATURES = [
  'dashboard',
  'billing',
  'devices:read',
  'files:read',
  'files:upload',
  'recovery:read',
  'recovery-cases:read',
  'evidence:basic',
  'reports:basic',
  'devices:create:1',
  'recovery:create:1',
  'recovery-cases:create:1',
  'storage:3gb',
];

const BASIC_FEATURES = [
  ...FREE_FEATURES,
  'backup',
  'backup:basic',
  'analytics:basic',
  'personal-dashboard',
  'priority-support:email',
  'devices:create:5',
  'recovery:create:5',
  'recovery-cases:create:5',
  'evidence:standard',
  'reports:standard',
  'storage:10gb',
];

const PRO_FEATURES = [
  ...BASIC_FEATURES,
  'team-members',
  'teams',
  'api-access',
  'api:read',
  'sharing',
  'sharing:basic',
  'sharing:team',
  'backup:team',
  'analytics:advanced',
  'professional-dashboard',
  'priority-support:priority',
  'devices:create:25',
  'recovery:create:25',
  'recovery-cases:create:25',
  'evidence:advanced',
  'reports:advanced',
  'storage:20gb',
];

const ENTERPRISE_FEATURES = [
  ...PRO_FEATURES,
  'agency-dashboard',
  'agency-workspaces',
  'sharing:agency',
  'backup:agency',
  'compliance',
  'compliance-center',
  'chain-of-custody',
  'officer-management',
  'api:webhooks',
  'api:audit',
  'sso',
  'webhooks',
  'analytics:enterprise',
  'enterprise-dashboard',
  'priority-support:24-7',
  'devices:create:unlimited',
  'recovery:create:unlimited',
  'recovery-cases:create:unlimited',
  'evidence:forensic',
  'storage:110gb',
];

export const PLAN_CATALOG: Record<SubscriptionPlanLevel, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    subtitle: 'Starter account for personal protection',
    monthlyUsd: 0,
    storageGb: 3,
    devices: 1,
    recoveryCases: 1,
    evidenceExport: 'Basic',
    teamMembers: false,
    apiAccess: false,
    agencyDashboard: false,
    complianceCenter: false,
    prioritySupport: false,
    features: FREE_FEATURES,
  },
  basic: {
    id: 'basic',
    name: 'Basic',
    subtitle: 'For personal protection',
    monthlyUsd: 19.99,
    storageGb: 10,
    devices: 5,
    recoveryCases: 5,
    evidenceExport: 'Standard',
    teamMembers: false,
    apiAccess: false,
    agencyDashboard: false,
    complianceCenter: false,
    prioritySupport: 'Email',
    features: BASIC_FEATURES,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    subtitle: 'For advanced response teams',
    monthlyUsd: 29.99,
    storageGb: 20,
    devices: 25,
    recoveryCases: 25,
    evidenceExport: 'Advanced',
    teamMembers: true,
    apiAccess: true,
    agencyDashboard: false,
    complianceCenter: false,
    prioritySupport: 'Priority',
    features: PRO_FEATURES,
    isPopular: true,
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    subtitle: 'For organizations and government',
    monthlyUsd: 99.99,
    storageGb: 110,
    devices: null,
    recoveryCases: null,
    evidenceExport: 'Forensic',
    teamMembers: true,
    apiAccess: true,
    agencyDashboard: true,
    complianceCenter: true,
    prioritySupport: '24/7',
    features: ENTERPRISE_FEATURES,
  },
};

export function normalizePlanId(planId?: string | null): SubscriptionPlanLevel {
  const normalized = String(planId || '').toLowerCase();

  if (
    normalized === 'free' ||
    normalized === 'trial' ||
    normalized === 'basic_trial'
  ) {
    return 'free';
  }
  if (normalized === 'enterprise') {
    return 'enterprise';
  }
  if (normalized === 'pro' || normalized === 'professional') {
    return 'pro';
  }
  if (normalized === 'basic' || normalized === 'personal') {
    return 'basic';
  }
  return 'free';
}

export function getPlanDefinition(planId?: string | null): PlanDefinition {
  return PLAN_CATALOG[normalizePlanId(planId)];
}
