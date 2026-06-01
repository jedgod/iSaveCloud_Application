"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ShieldCheck,
  Cloud,
  Smartphone,
  CreditCard,
  FileArchive,
  Globe2,
  Check,
  Crown,
  Lock,
  ReceiptText,
  Loader2,
} from "lucide-react";

import { getPricing, startCheckout, type BillingInterval, type PricingPlan, type BillingAddon } from "@/lib/billing-api";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const countryOptions = [
  { value: "AUTO", label: "Auto-detect by IP / zone" },
  { value: "US", label: "United States — USD" },
  { value: "CA", label: "Canada — CAD" },
  { value: "GB", label: "United Kingdom — GBP" },
  { value: "DE", label: "European Union — EUR" },
  { value: "NG", label: "Nigeria — NGN" },
  { value: "GH", label: "Ghana — GHS" },
  { value: "IN", label: "India — INR" },
];

export default function BillingPage() {
  const [interval, setInterval] = useState<BillingInterval>("monthly");
  const [country, setCountry] = useState("AUTO");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [checkoutPlan, setCheckoutPlan] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const pricing = await getPricing(interval, country);
      setData(pricing);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [interval, country]);

  async function checkout(plan: PricingPlan) {
    setCheckoutPlan(plan.id);
    try {
      const result = await startCheckout({
        userId: "local-user",
        planId: plan.id,
        interval,
        country: country === "AUTO" ? undefined : country,
      });
      if (result.redirectUrl) window.location.href = result.redirectUrl;
    } finally {
      setCheckoutPlan(null);
    }
  }

  const yearly = interval === "yearly";

  return (
    <main className="min-h-screen bg-[#030817] p-6 text-white">
      <section className="mx-auto max-w-7xl space-y-7">
        <div className="rounded-[2rem] border border-slate-800 bg-gradient-to-br from-cyan-950/70 via-slate-900 to-indigo-950 p-9">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div>
              <p className="mb-4 text-sm font-bold uppercase tracking-[0.35em] text-cyan-200">
                iSaveCloud Billing
              </p>
              <h1 className="text-5xl font-extrabold tracking-tight md:text-6xl">
                Plans built for recovery, evidence, and secure cloud protection
              </h1>
              <p className="mt-5 max-w-4xl text-lg leading-8 text-slate-100">
                Select a plan for encrypted files, device recovery, police reports, family contacts, zero-trust sharing, and forensic evidence bundles.
              </p>
            </div>

            <div className="rounded-3xl border border-cyan-400/30 bg-slate-950/60 p-5">
              <div className="flex items-center gap-3 text-cyan-200">
                <Globe2 className="h-5 w-5" />
                <span className="font-semibold">Regional Pricing</span>
              </div>
              <p className="mt-2 text-sm text-slate-300">
                {loading ? "Detecting location..." : `${data?.region} · ${data?.currency}`}
              </p>
            </div>
          </div>
        </div>

        <Card className="rounded-3xl border-slate-800 bg-slate-950/80">
          <CardContent className="flex flex-wrap items-center justify-between gap-5 p-5">
            <div className="flex items-center gap-3">
              <span className={!yearly ? "font-bold text-white" : "text-slate-400"}>Monthly</span>
              <Switch checked={yearly} onCheckedChange={(checked) => setInterval(checked ? "yearly" : "monthly")} />
              <span className={yearly ? "font-bold text-white" : "text-slate-400"}>Yearly</span>
              <Badge className="bg-emerald-950 text-emerald-300">Save up to 17%</Badge>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-400">Region</span>
              <Select value={country} onValueChange={setCountry}>
                <SelectTrigger className="w-72 rounded-2xl border-slate-800 bg-[#050918]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-slate-800 bg-slate-950 text-white">
                  {countryOptions.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {loading ? (
          <div className="flex h-72 items-center justify-center rounded-3xl border border-slate-800 bg-slate-950/80">
            <Loader2 className="mr-3 h-6 w-6 animate-spin text-cyan-300" /> Loading pricing...
          </div>
        ) : (
          <>
            <div className="grid gap-5 lg:grid-cols-5">
              {data.plans.map((plan: PricingPlan) => (
                <PricingCard
                  key={plan.id}
                  plan={plan}
                  yearly={yearly}
                  loading={checkoutPlan === plan.id}
                  onCheckout={() => checkout(plan)}
                />
              ))}
            </div>

            <AddonsSection addons={data.addons} />

            <BillingCompliance currency={data.currency} region={data.region} />
          </>
        )}
      </section>
    </main>
  );
}

function PricingCard({
  plan,
  yearly,
  loading,
  onCheckout,
}: {
  plan: PricingPlan;
  yearly: boolean;
  loading: boolean;
  onCheckout: () => void;
}) {
  const highlighted = plan.id === "pro";

  return (
    <Card className={
      highlighted
        ? "relative rounded-3xl border-cyan-400 bg-cyan-950/30 shadow-[0_0_40px_rgba(34,211,238,0.15)]"
        : "rounded-3xl border-slate-800 bg-slate-950/80"
    }>
      {highlighted && (
        <Badge className="absolute right-5 top-5 bg-cyan-400 text-slate-950">Recommended</Badge>
      )}

      <CardContent className="flex h-full flex-col p-6">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-cyan-300">
          {iconForPlan(plan.id)}
        </div>

        <h2 className="text-xl font-bold">{plan.name}</h2>
        <p className="mt-2 min-h-16 text-sm leading-6 text-slate-400">{plan.description}</p>

        <div className="mt-5">
          <p className="text-4xl font-black tracking-tight">{plan.price.display}</p>
          <p className="mt-1 text-sm text-slate-400">
            {plan.id === "free" ? "Always free" : yearly ? `${plan.price.monthlyEquivalentDisplay}/mo, billed yearly` : "per month"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {plan.estimatedTax.label}: {plan.estimatedTax.display} may apply
          </p>
        </div>

        <Separator className="my-5 bg-slate-800" />

        <div className="grid gap-2 text-sm">
          <PlanMetric icon={<Smartphone className="h-4 w-4" />} label={`${plan.includedDevices} devices`} />
          <PlanMetric icon={<Cloud className="h-4 w-4" />} label={`${plan.includedStorageGb} GB encrypted storage`} />
          <PlanMetric icon={<CreditCard className="h-4 w-4" />} label={`${plan.includedCardSlots} card slots`} />
        </div>

        <div className="mt-5 flex-1 space-y-3">
          {plan.features.slice(0, 7).map((feature) => (
            <div key={feature} className="flex gap-2 text-sm text-slate-300">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              <span>{feature}</span>
            </div>
          ))}
        </div>

        <Button
          onClick={onCheckout}
          disabled={loading}
          className={
            highlighted
              ? "mt-6 rounded-2xl bg-cyan-400 text-slate-950 hover:bg-cyan-300"
              : "mt-6 rounded-2xl bg-slate-800 hover:bg-slate-700"
          }
        >
          {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {plan.id === "free" ? "Activate Free" : plan.isEnterprise ? "Contact Sales" : "Choose Plan"}
        </Button>
      </CardContent>
    </Card>
  );
}

function PlanMetric({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-[#050918] px-3 py-2 text-slate-300">
      <span className="text-cyan-300">{icon}</span>
      {label}
    </div>
  );
}

function AddonsSection({ addons }: { addons: BillingAddon[] }) {
  return (
    <Card className="rounded-3xl border-slate-800 bg-slate-950/80">
      <CardContent className="p-6">
        <div className="mb-5 flex items-center gap-3">
          <FileArchive className="text-cyan-300" />
          <div>
            <h2 className="text-2xl font-bold">Add-ons</h2>
            <p className="text-sm text-slate-400">Scale specific features without changing your base plan.</p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-4">
          {addons.map((addon) => (
            <div key={addon.id} className="rounded-2xl border border-slate-800 bg-[#050918] p-5">
              <h3 className="font-bold">{addon.name}</h3>
              <p className="mt-2 min-h-12 text-sm text-slate-400">{addon.description}</p>
              <p className="mt-4 text-2xl font-black">{addon.price.display}</p>
              <p className="text-xs text-slate-500">{addon.unitLabel}</p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function BillingCompliance({ currency, region }: { currency: string; region: string }) {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <div className="rounded-3xl border border-slate-800 bg-slate-950/80 p-5">
        <Lock className="mb-3 h-5 w-5 text-cyan-300" />
        <h3 className="font-bold">Secure billing</h3>
        <p className="mt-2 text-sm text-slate-400">Checkout is Stripe-ready, supports encrypted customer records, and logs subscription events.</p>
      </div>
      <div className="rounded-3xl border border-slate-800 bg-slate-950/80 p-5">
        <ReceiptText className="mb-3 h-5 w-5 text-cyan-300" />
        <h3 className="font-bold">Localized invoices</h3>
        <p className="mt-2 text-sm text-slate-400">Pricing is displayed for {region} in {currency}; taxes are estimated by region.</p>
      </div>
      <div className="rounded-3xl border border-slate-800 bg-slate-950/80 p-5">
        <ShieldCheck className="mb-3 h-5 w-5 text-cyan-300" />
        <h3 className="font-bold">Recovery features</h3>
        <p className="mt-2 text-sm text-slate-400">Plans include secure files, recovery reports, police bundles, audit logs, and zero-trust sharing.</p>
      </div>
    </div>
  );
}

function iconForPlan(id: string) {
  if (id === "free") return <ShieldCheck className="h-6 w-6" />;
  if (id === "personal") return <Lock className="h-6 w-6" />;
  if (id === "family") return <Smartphone className="h-6 w-6" />;
  if (id === "pro") return <Crown className="h-6 w-6" />;
  return <Cloud className="h-6 w-6" />;
}
