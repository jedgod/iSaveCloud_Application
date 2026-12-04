import {PLAN_CATALOG} from './plan-catalog';
import {authSessionStore} from './auth-client';

export type BillingPlan = {
  id: 'free' | 'basic' | 'pro' | 'enterprise';
  name: string;
  subtitle: string;
  monthly_usd?: number;
  monthlyUsd?: number;
  storage_gb?: number;
  storageGb?: number;
  recovery_cases_limit?: number | null;
  device_tracking_limit?: number | null;
  evidence_export_tier?: string;
  cloud_backup_gb?: number;
  priority_support?: boolean | 'Email' | 'Priority' | '24/7';
  api_access?: boolean;
  team_members?: boolean;
  agency_dashboard?: boolean;
  compliance_center?: boolean;
  analytics?: boolean;
  custom_integrations?: boolean;
  is_popular?: boolean;
  price: {
    display: string;
    amount: number;
    currencyCode: string;
    monthlyUsd: number;
  };
};

export type BillingContext = {
  user: {id: string; name: string; role: string};
  region: {
    countryCode: string;
    countryName: string;
    currencyCode: string;
    currencySymbol: string;
    ip: string;
    detectedAutomatically: boolean;
  };
  currentPlanId: string;
  subscription: any;
  plans: BillingPlan[];
  paidPlanBenefits: {title: string; description: string}[];
  downloadablePacks: {
    id: string;
    title: string;
    description: string;
    file_name?: string;
    file_type?: string;
  }[];
  invoices: any[];
  guarantees: {title: string; description: string}[];
};

const API_BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ?? '/api';

const PACK_FILE_BY_ID: Record<string, string> = {
  'plan-comparison': 'isavecloud-plan-comparison.pdf',
  'pricing-guide': 'isavecloud-pricing-guide.pdf',
  'api-documentation': 'isavecloud-api-documentation.pdf',
  'security-whitepaper': 'isavecloud-security-whitepaper.pdf',
};

// Used only when the billing service cannot be reached. It names the signed-in user from the stored session; it never invents a person.
function fallbackUser(): BillingContext['user'] {
  try {
    if (typeof window !== 'undefined') {
      const user = authSessionStore.read()?.user as {id?: string; userId?: string; name?: string; email?: string} | undefined;
      const name = String(user?.name || user?.email || '').trim();
      if (name) return {id: String(user?.id || user?.userId || 'session-user'), name, role: 'Account Owner'};
    }
  } catch {
    // no readable session
  }
  return {id: 'unknown', name: 'Account', role: 'Account Owner'};
}

function buildFallbackBillingContext(country?: string): BillingContext {
  const countryCode = String(country || 'US').toUpperCase();

  return {
    user: fallbackUser(),
    region: {
      countryCode,
      countryName:
        countryCode === 'CA'
          ? 'Canada'
          : countryCode === 'GB'
          ? 'United Kingdom'
          : 'United States',
      currencyCode: 'USD',
      currencySymbol: '$',
      ip: '127.0.0.1',
      detectedAutomatically: false,
    },
    currentPlanId: 'free',
    subscription: null,
    plans: [
      {
        id: 'free',
        name: PLAN_CATALOG.free.name,
        subtitle: PLAN_CATALOG.free.subtitle,
        monthlyUsd: PLAN_CATALOG.free.monthlyUsd,
        storageGb: PLAN_CATALOG.free.storageGb,
        recovery_cases_limit: PLAN_CATALOG.free.recoveryCases,
        device_tracking_limit: PLAN_CATALOG.free.devices,
        evidence_export_tier: PLAN_CATALOG.free.evidenceExport,
        priority_support: PLAN_CATALOG.free.prioritySupport,
        api_access: PLAN_CATALOG.free.apiAccess,
        team_members: PLAN_CATALOG.free.teamMembers,
        agency_dashboard: PLAN_CATALOG.free.agencyDashboard,
        compliance_center: PLAN_CATALOG.free.complianceCenter,
        price: {display: '$0', amount: 0, currencyCode: 'USD', monthlyUsd: 0},
      },
      {
        id: 'basic',
        name: PLAN_CATALOG.basic.name,
        subtitle: PLAN_CATALOG.basic.subtitle,
        monthlyUsd: PLAN_CATALOG.basic.monthlyUsd,
        storageGb: PLAN_CATALOG.basic.storageGb,
        recovery_cases_limit: PLAN_CATALOG.basic.recoveryCases,
        device_tracking_limit: PLAN_CATALOG.basic.devices,
        evidence_export_tier: PLAN_CATALOG.basic.evidenceExport,
        priority_support: PLAN_CATALOG.basic.prioritySupport,
        api_access: PLAN_CATALOG.basic.apiAccess,
        team_members: PLAN_CATALOG.basic.teamMembers,
        agency_dashboard: PLAN_CATALOG.basic.agencyDashboard,
        compliance_center: PLAN_CATALOG.basic.complianceCenter,
        price: {
          display: '$19.99/month',
          amount: 19.99,
          currencyCode: 'USD',
          monthlyUsd: 19.99,
        },
      },
      {
        id: 'pro',
        name: PLAN_CATALOG.pro.name,
        subtitle: PLAN_CATALOG.pro.subtitle,
        monthlyUsd: PLAN_CATALOG.pro.monthlyUsd,
        storageGb: PLAN_CATALOG.pro.storageGb,
        recovery_cases_limit: PLAN_CATALOG.pro.recoveryCases,
        device_tracking_limit: PLAN_CATALOG.pro.devices,
        evidence_export_tier: PLAN_CATALOG.pro.evidenceExport,
        priority_support: PLAN_CATALOG.pro.prioritySupport,
        api_access: PLAN_CATALOG.pro.apiAccess,
        team_members: PLAN_CATALOG.pro.teamMembers,
        agency_dashboard: PLAN_CATALOG.pro.agencyDashboard,
        compliance_center: PLAN_CATALOG.pro.complianceCenter,
        is_popular: true,
        price: {
          display: '$29.99/month',
          amount: 29.99,
          currencyCode: 'USD',
          monthlyUsd: 29.99,
        },
      },
      {
        id: 'enterprise',
        name: PLAN_CATALOG.enterprise.name,
        subtitle: PLAN_CATALOG.enterprise.subtitle,
        monthlyUsd: PLAN_CATALOG.enterprise.monthlyUsd,
        storageGb: PLAN_CATALOG.enterprise.storageGb,
        recovery_cases_limit: PLAN_CATALOG.enterprise.recoveryCases,
        device_tracking_limit: PLAN_CATALOG.enterprise.devices,
        evidence_export_tier: PLAN_CATALOG.enterprise.evidenceExport,
        priority_support: PLAN_CATALOG.enterprise.prioritySupport,
        api_access: PLAN_CATALOG.enterprise.apiAccess,
        team_members: PLAN_CATALOG.enterprise.teamMembers,
        agency_dashboard: PLAN_CATALOG.enterprise.agencyDashboard,
        compliance_center: PLAN_CATALOG.enterprise.complianceCenter,
        price: {
          display: '$99.99/month',
          amount: 99.99,
          currencyCode: 'USD',
          monthlyUsd: 99.99,
        },
      },
    ],
    paidPlanBenefits: [
      {
        title: 'Priority Recovery Pipeline',
        description: 'Accelerated processing for active incidents.',
      },
      {
        title: 'Expanded Device Coverage',
        description: 'Track and protect more devices at once.',
      },
      {
        title: 'Advanced Evidence Export',
        description: 'Generate richer case-ready export bundles.',
      },
    ],
    downloadablePacks: [
      {
        id: 'plan-comparison',
        title: 'Plan Comparison',
        description: 'Compare all billing plans side by side.',
        file_name: 'isavecloud-plan-comparison.pdf',
        file_type: 'application/pdf',
      },
      {
        id: 'pricing-guide',
        title: 'Pricing Guide',
        description: 'Detailed pricing and feature matrix.',
        file_name: 'isavecloud-pricing-guide.pdf',
        file_type: 'application/pdf',
      },
      {
        id: 'api-documentation',
        title: 'API Documentation',
        description: 'Developer API integration reference.',
        file_name: 'isavecloud-api-documentation.pdf',
        file_type: 'application/pdf',
      },
      {
        id: 'security-whitepaper',
        title: 'Security Whitepaper',
        description: 'Architecture and compliance overview.',
        file_name: 'isavecloud-security-whitepaper.pdf',
        file_type: 'application/pdf',
      },
    ],
    invoices: [],
    guarantees: [
      {
        title: '30-Day Money-Back Guarantee',
        description: 'Full refund within 30 days if not satisfied.',
      },
      {
        title: 'Secure Checkout',
        description: 'Payments are encrypted end-to-end.',
      },
      {
        title: 'No Hidden Fees',
        description: 'Transparent pricing with no surprise charges.',
      },
    ],
  };
}

export async function getBillingContext(
  country?: string,
): Promise<BillingContext> {
  const qs = country ? `?country=${encodeURIComponent(country)}` : '';
  try {
    const res = await fetch(`${API_BASE}/billing/context${qs}`, {
      cache: 'no-store',
      credentials: 'include',
    });
    if (res.ok) {
      return res.json();
    }
  } catch {
    // Fall back to a local context for resilient local development.
  }

  return buildFallbackBillingContext(country);
}

export async function startCheckout(planId: string) {
  const res = await fetch(`${API_BASE}/billing/checkout`, {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({planId}),
  });
  if (!res.ok) {
    throw new Error('Failed to start checkout');
  }
  return res.json() as Promise<{checkoutUrl: string; message?: string}>;
}

export function packDownloadUrl(packId: string) {
  const fileName = PACK_FILE_BY_ID[packId];
  if (fileName) {
    return `/downloadable-packs/${encodeURIComponent(fileName)}`;
  }
  return `${API_BASE}/billing/packs/${packId}/download`;
}
