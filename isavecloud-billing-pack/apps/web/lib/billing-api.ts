export type BillingInterval = "monthly" | "yearly";

export type PricingPlan = {
  id: string;
  name: string;
  tier: string;
  description: string;
  includedStorageGb: number;
  includedDevices: number;
  includedCardSlots: number;
  isEnterprise: boolean;
  features: string[];
  price: {
    interval: BillingInterval;
    amount: number;
    display: string;
    monthlyEquivalentDisplay: string;
    currency: string;
    symbol: string;
  };
  estimatedTax: {
    label: string;
    rate: number;
    display: string;
  };
};

export type BillingAddon = {
  id: string;
  name: string;
  description: string;
  unitLabel: string;
  price: {
    amount: number;
    display: string;
    currency: string;
  };
};

export type PricingResponse = {
  country: string;
  region: string;
  currency: string;
  symbol: string;
  interval: BillingInterval;
  plans: PricingPlan[];
  addons: BillingAddon[];
};

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ??
  "http://localhost:4000/api";

export async function getPricing(interval: BillingInterval, country?: string): Promise<PricingResponse> {
  const query = new URLSearchParams({ interval });
  if (country && country !== "AUTO") query.set("country", country);

  const res = await fetch(`${API_BASE}/billing/pricing?${query.toString()}`, {
    cache: "no-store",
    credentials: "include",
  });

  if (!res.ok) throw new Error("Failed to load billing pricing");
  return res.json();
}

export async function startCheckout(input: {
  userId: string;
  planId: string;
  interval: BillingInterval;
  country?: string;
}) {
  const res = await fetch(`${API_BASE}/billing/checkout`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });

  if (!res.ok) throw new Error("Failed to start checkout");
  return res.json();
}
