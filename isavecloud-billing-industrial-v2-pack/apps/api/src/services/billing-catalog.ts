export type BillingPlan = {
  id: 'free' | 'basic' | 'pro' | 'enterprise';
  name: string;
  subtitle: string;
  monthlyUsd: number;
  storageGb: number;
  recoveryCasesLimit: number | null;
  deviceTrackingLimit: number | null;
  evidenceExportTier: string;
  cloudBackupGb: number;
  prioritySupport: boolean;
  apiAccess: boolean;
  analytics: boolean;
  customIntegrations: boolean;
  revenueCatEntitlement: string;
  revenueCatProductId: string;
  isPopular: boolean;
  cta: string;
};

export const DEFAULT_BILLING_PLANS: BillingPlan[] = [
  {
    id: 'free',
    name: 'Free',
    subtitle: 'For individuals getting started',
    monthlyUsd: 0,
    storageGb: 3,
    recoveryCasesLimit: 1,
    deviceTrackingLimit: 1,
    evidenceExportTier: 'Basic',
    cloudBackupGb: 0,
    prioritySupport: false,
    apiAccess: false,
    analytics: false,
    customIntegrations: false,
    revenueCatEntitlement: 'free',
    revenueCatProductId: 'isave_free',
    isPopular: false,
    cta: 'Current Plan',
  },
  {
    id: 'basic',
    name: 'Basic',
    subtitle: 'For personal use',
    monthlyUsd: 9.99,
    storageGb: 10,
    recoveryCasesLimit: 5,
    deviceTrackingLimit: 5,
    evidenceExportTier: 'Standard',
    cloudBackupGb: 1,
    prioritySupport: false,
    apiAccess: false,
    analytics: false,
    customIntegrations: false,
    revenueCatEntitlement: 'basic',
    revenueCatProductId: 'isave_basic_monthly',
    isPopular: false,
    cta: 'Choose Basic',
  },
  {
    id: 'pro',
    name: 'Pro',
    subtitle: 'For professionals & small teams',
    monthlyUsd: 29.99,
    storageGb: 20,
    recoveryCasesLimit: 25,
    deviceTrackingLimit: 25,
    evidenceExportTier: 'Advanced',
    cloudBackupGb: 50,
    prioritySupport: true,
    apiAccess: true,
    analytics: true,
    customIntegrations: false,
    revenueCatEntitlement: 'pro',
    revenueCatProductId: 'isave_pro_monthly',
    isPopular: true,
    cta: 'Choose Pro',
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    subtitle: 'For agencies & organizations',
    monthlyUsd: 99.99,
    storageGb: 110,
    recoveryCasesLimit: null,
    deviceTrackingLimit: null,
    evidenceExportTier: 'Forensic',
    cloudBackupGb: 500,
    prioritySupport: true,
    apiAccess: true,
    analytics: true,
    customIntegrations: true,
    revenueCatEntitlement: 'enterprise',
    revenueCatProductId: 'isave_enterprise_monthly',
    isPopular: false,
    cta: 'Contact Sales',
  },
];

export const PAID_PLAN_BENEFITS = [
  { title: 'End-to-End Encryption', description: 'Military-grade encryption for all data' },
  { title: 'Secure Evidence Chain', description: 'Tamper-proof evidence handling' },
  { title: 'Court-Admissible Reports', description: 'Legally compliant documentation' },
  { title: 'Automatic Sync', description: 'Real-time data synchronization' },
  { title: 'Global Data Compliance', description: 'GDPR, CCPA & local laws compliant' },
];
