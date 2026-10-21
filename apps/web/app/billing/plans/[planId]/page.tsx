'use client';

import {useMemo, useState} from 'react';
import {useParams} from 'next/navigation';
import {BadgeCheck, ChevronLeft, ShieldCheck} from 'lucide-react';
import Link from 'next/link';
import {getPlanDefinition, normalizePlanId} from '@/lib/plan-catalog';
import {useI18n} from '@/components/i18n-provider';

export default function PlanPage() {
  const {t} = useI18n();
  const params = useParams<{planId: string}>();
  const planId = String(params?.planId || '').toLowerCase();
  const isKnownPlan = ['free', 'basic', 'pro', 'enterprise'].includes(planId);
  const normalizedPlan = useMemo(() => normalizePlanId(planId), [planId]);
  const details = useMemo(() => getPlanDefinition(planId), [planId]);
  const highlight = useMemo(() => {
    if (normalizedPlan === 'enterprise') {
      return t('web.planId.highVolumeOperationsWithCustom');
    }
    if (normalizedPlan === 'pro') {
      return t('web.planId.mostPopularForActiveRecovery');
    }
    if (normalizedPlan === 'basic') {
      return t('web.planId.balancedStarterPlanForIndividuals');
    }
    return t('web.planId.startQuicklyWithCoreRecovery');
  }, [normalizedPlan]);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function startPlanCheckout() {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({planId}),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload?.error || 'Checkout failed');
      }
      if (payload?.checkoutUrl) {
        window.location.href = String(payload.checkoutUrl);
        return;
      }
      throw new Error(t('web.planId.noCheckoutUrlWasReturned'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Checkout failed');
    } finally {
      setLoading(false);
    }
  }

  if (!isKnownPlan) {
    return (
      <main className="min-h-screen bg-[#f6f9ff] px-6 py-10 text-[#071a44]">
        <div className="mx-auto max-w-3xl rounded-xl border border-blue-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-black text-[#0b1f4f]">{t('web.planId.planNotFound')}</h1>
          <p className="mt-2 text-sm font-semibold text-[#274577]">
            {t('web.planId.theRequestedPlanPageIs')}
          </p>
          <Link
            href="/billing"
            className="mt-6 inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-black text-white hover:bg-blue-800">
            <ChevronLeft className="h-4 w-4" />
            {t('web.planId.backToBilling')}
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f6f9ff] px-6 py-10 text-[#071a44]">
      <section className="mx-auto max-w-4xl rounded-xl border border-blue-200 bg-white p-8 shadow-sm">
        <Link
          href="/billing"
          className="inline-flex items-center gap-2 rounded-md border border-blue-300 bg-white px-4 py-2 text-sm font-black text-[#0b1f4f] hover:bg-blue-50">
          <ChevronLeft className="h-4 w-4" />
          {t('web.planId.backToBilling')}
        </Link>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-black text-[#0b1f4f]">
            {details.name} {t('web.advanced.plan')}
          </h1>
          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-3 py-1 text-xs font-black text-green-700">
            <BadgeCheck className="h-3.5 w-3.5" />
            {t('web.planId.activePlanPage')}
          </span>
        </div>

        <p className="mt-2 text-base font-semibold text-[#23406f]">
          {details.subtitle}
        </p>

        <div className="mt-6 rounded-lg border border-blue-200 bg-[#f8fbff] p-5">
          <div className="text-sm font-black uppercase tracking-wide text-[#355a96]">
            {t('web.planId.monthlyPrice')}
          </div>
          <div className="mt-1 text-4xl font-black text-[#0b1f4f]">
            ${details.monthlyUsd}
            <span className="ml-1 text-sm font-bold text-[#355a96]">
              /month
            </span>
          </div>
          <p className="mt-2 text-sm font-bold text-[#274577]">{highlight}</p>
        </div>

        <div className="mt-6">
          <h2 className="text-lg font-black text-[#0b1f4f]">
            {t('web.planId.includedFeatures')}
          </h2>
          <ul className="mt-3 space-y-2">
            {details.features.map(feature => (
              <li
                key={feature}
                className="flex items-center gap-2 text-sm font-bold text-[#163564]">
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
            className="rounded-md bg-blue-700 px-6 py-3 text-sm font-black text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-70">
            {loading ? t('web.planId.openingCheckout') : `Activate ${details.name} Plan`}
          </button>
          <Link
            href="/billing"
            className="rounded-md border border-blue-300 bg-white px-6 py-3 text-sm font-black text-[#0b1f4f] hover:bg-blue-50">
            {t('web.planId.compareAllPlans')}
          </Link>
        </div>
      </section>
    </main>
  );
}
