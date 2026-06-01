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
  priority_support?: boolean;
  api_access?: boolean;
  analytics?: boolean;
  custom_integrations?: boolean;
  is_popular?: boolean;
  price: { display: string; amount: number; currencyCode: string; monthlyUsd: number };
};

export type BillingContext = {
  user: { id: string; name: string; role: string };
  region: { countryCode: string; countryName: string; currencyCode: string; currencySymbol: string; ip: string; detectedAutomatically: boolean };
  currentPlanId: string;
  subscription: any;
  plans: BillingPlan[];
  paidPlanBenefits: { title: string; description: string }[];
  downloadablePacks: { id: string; title: string; description: string; file_name?: string; file_type?: string }[];
  invoices: any[];
  guarantees: { title: string; description: string }[];
};

const API_BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ?? '/api';

const PACK_FILE_BY_ID: Record<string, string> = {
  'plan-comparison': 'isavecloud-plan-comparison.pdf',
  'pricing-guide': 'isavecloud-pricing-guide.pdf',
  'api-documentation': 'isavecloud-api-documentation.pdf',
  'security-whitepaper': 'isavecloud-security-whitepaper.pdf',
};

export async function getBillingContext(country?: string): Promise<BillingContext> {
  const qs = country ? `?country=${encodeURIComponent(country)}` : '';
  const res = await fetch(`${API_BASE}/billing/context${qs}`, { cache: 'no-store', credentials: 'include' });
  if (!res.ok) throw new Error('Failed to load billing context');
  return res.json();
}

export async function startCheckout(planId: string) {
  const res = await fetch(`${API_BASE}/billing/checkout`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId }),
  });
  if (!res.ok) throw new Error('Failed to start checkout');
  return res.json() as Promise<{ checkoutUrl: string; message?: string }>;
}

export function packDownloadUrl(packId: string) {
  const fileName = PACK_FILE_BY_ID[packId];
  if (fileName) {
    return `/downloadable-packs/${encodeURIComponent(fileName)}`;
  }
  return `${API_BASE}/billing/packs/${packId}/download`;
}
