'use client';

import { useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { BadgeCheck, ChevronLeft, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

const PLAN_COPY: Record<string, { title: string; subtitle: string; highlight: string; monthly: string; features: string[] }> = {
  free: {
    title: 'Free Plan',
    subtitle: 'For individuals getting started.',
    highlight: 'Start quickly with core recovery essentials.',
    monthly: '$0',
    features: ['1 Recovery Case', '1 Device Tracking', 'Basic Evidence Export', '3 GB Cloud Storage'],
  },
  basic: {
    title: 'Basic Plan',
    subtitle: 'For personal use and smaller recovery workloads.',
    highlight: 'Balanced starter plan for individuals.',
    monthly: '$9.99',
    features: ['5 Recovery Cases', '5 Device Tracking', 'Evidence Export (Standard)', '10 GB Cloud Storage'],
  },
  pro: {
    title: 'Pro Plan',
    subtitle: 'For professionals and small teams.',
    highlight: 'Most popular for active recovery operations.',
    monthly: '$29.99',
    features: ['25 Recovery Cases', '25 Device Tracking', 'Evidence Export (Advanced)', '20 GB Cloud Storage'],
  },
  enterprise: {
    title: 'Enterprise Plan',
    subtitle: 'For agencies and organizations.',
    highlight: 'High-volume operations with custom support.',
    monthly: '$99.99',
    features: ['Unlimited Recovery Cases', 'Unlimited Device Tracking', 'Forensic Export Tier', '110 GB Cloud Storage'],
  },
};

export default function PlanPage() {
  const params = useParams<{ planId: string }>();
  const planId = String(params?.planId || '').toLowerCase();
  const details = useMemo(() => PLAN_COPY[planId], [planId]);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function startPlanCheckout() {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload?.error || 'Checkout failed');
      if (payload?.checkoutUrl) {
        window.location.href = String(payload.checkoutUrl);
        return;
      }
      throw new Error('No checkout URL was returned');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Checkout failed');
    } finally {
      setLoading(false);
    }
  }

  if (!details) {
    return (
      <main className="min-h-screen bg-[#f6f9ff] px-6 py-10 text-[#071a44]">
        <div className="mx-auto max-w-3xl rounded-xl border border-blue-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-black text-[#0b1f4f]">Plan not found</h1>
          <p className="mt-2 text-sm font-semibold text-[#274577]">The requested plan page is not available.</p>
          <Link href="/billing" className="mt-6 inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-black text-white hover:bg-blue-800">
            <ChevronLeft className="h-4 w-4" />
            Back to Billing
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f6f9ff] px-6 py-10 text-[#071a44]">
      <section className="mx-auto max-w-4xl rounded-xl border border-blue-200 bg-white p-8 shadow-sm">
        <Link href="/billing" className="inline-flex items-center gap-2 rounded-md border border-blue-300 bg-white px-4 py-2 text-sm font-black text-[#0b1f4f] hover:bg-blue-50">
          <ChevronLeft className="h-4 w-4" />
          Back to Billing
        </Link>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-black text-[#0b1f4f]">{details.title}</h1>
          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-3 py-1 text-xs font-black text-green-700">
            <BadgeCheck className="h-3.5 w-3.5" />
            Active Plan Page
          </span>
        </div>

        <p className="mt-2 text-base font-semibold text-[#23406f]">{details.subtitle}</p>

        <div className="mt-6 rounded-lg border border-blue-200 bg-[#f8fbff] p-5">
          <div className="text-sm font-black uppercase tracking-wide text-[#355a96]">Monthly Price</div>
          <div className="mt-1 text-4xl font-black text-[#0b1f4f]">{details.monthly}<span className="ml-1 text-sm font-bold text-[#355a96]">/month</span></div>
          <p className="mt-2 text-sm font-bold text-[#274577]">{details.highlight}</p>
        </div>

        <div className="mt-6">
          <h2 className="text-lg font-black text-[#0b1f4f]">Included Features</h2>
          <ul className="mt-3 space-y-2">
            {details.features.map((feature) => (
              <li key={feature} className="flex items-center gap-2 text-sm font-bold text-[#163564]">
                <ShieldCheck className="h-4 w-4 text-green-600" />
                {feature}
              </li>
            ))}
          </ul>
        </div>

        {message ? (
          <div className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">
            {message}
          </div>
        ) : null}

        <div className="mt-8 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={startPlanCheckout}
            disabled={loading}
            className="rounded-md bg-blue-700 px-6 py-3 text-sm font-black text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {loading ? 'Opening Checkout...' : `Activate ${details.title}`}
          </button>
          <Link href="/billing" className="rounded-md border border-blue-300 bg-white px-6 py-3 text-sm font-black text-[#0b1f4f] hover:bg-blue-50">
            Compare All Plans
          </Link>
        </div>
      </section>
    </main>
  );
}
