'use client';

import {type ReactNode, useEffect, useState} from 'react';
import {Button} from '@/components/ui/button';
import {
  getDashboardVariant,
  getEntitlements,
  hasMinimumPlan,
  normalizePlanId,
  type EntitlementsResponse,
} from '@/lib/entitlements';
import {type SubscriptionPlanLevel} from '@/lib/plan-catalog';
import {useI18n} from '@/components/i18n-provider';

export function SubscriptionRouteGate({
  minimumPlan,
  title,
  description,
  children,
}: {
  minimumPlan: SubscriptionPlanLevel;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const {t} = useI18n();
  const [state, setState] = useState<
    | {loading: true; data: null}
    | {loading: false; data: EntitlementsResponse | null}
  >({loading: true, data: null});

  useEffect(() => {
    let cancelled = false;

    getEntitlements()
      .then(data => {
        if (!cancelled) {
          setState({loading: false, data});
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({loading: false, data: null});
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (state.loading) {
    return (
      <div className="p-6 text-sm font-semibold text-slate-500">
        {t('web.subscriptionRouteGate.checkingSubscriptionAccess')}
      </div>
    );
  }

  const activePlanId = state.data?.plan?.id;
  if (!hasMinimumPlan(activePlanId, minimumPlan)) {
    const dashboardVariant = getDashboardVariant(activePlanId);

    return (
      <div className="mx-auto max-w-3xl rounded-3xl border border-blue-200 bg-white p-8 text-[#000b2f] shadow-sm">
        <p className="text-xs font-black uppercase tracking-[0.22em] text-blue-700">
          {dashboardVariant.eyebrow}
        </p>
        <h2 className="mt-3 text-3xl font-black">{title}</h2>
        <p className="mt-3 text-sm font-semibold text-[#274577]">
          {description}
        </p>
        <p className="mt-4 rounded-2xl border border-blue-100 bg-[#f7fbff] p-4 text-sm font-semibold text-[#163564]">
          {t('web.subscriptionRouteGate.yourCurrentPlanIs')} <strong>{normalizePlanId(activePlanId)}</strong>.{' '}
          {dashboardVariant.description}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild className="bg-blue-700 text-white hover:bg-blue-800">
            <a href="/billing">{t('web.advanced.upgradePlan')}</a>
          </Button>
          <Button
            asChild
            variant="outline"
            className="border-blue-300 text-[#0b1f4f] hover:bg-blue-50">
            <a href="/dashboard">{t('web.subscriptionRouteGate.backToDashboard')}</a>
          </Button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export function DashboardPlanBanner() {
  const {t} = useI18n();
  const [planId, setPlanId] = useState<string>('free');
  const [trial, setTrial] = useState<EntitlementsResponse['trial']>();
  const [billing, setBilling] = useState<EntitlementsResponse['billing']>();

  useEffect(() => {
    let cancelled = false;

    getEntitlements()
      .then(data => {
        if (!cancelled) {
          setPlanId(data.plan.id);
          setTrial(data.trial);
          setBilling(data.billing);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPlanId('free');
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const variant = getDashboardVariant(planId);
  const paymentUrl =
    billing?.paymentActivationUrl || '/billing?activatePayment=1&plan=basic';

  return (
    <section className="mb-8 rounded-2xl border border-cyan-400/20 bg-cyan-400/10 p-5 text-slate-100">
      <p className="text-xs font-black uppercase tracking-[0.22em] text-cyan-200">
        {variant.eyebrow}
      </p>
      <h2 className="mt-2 text-2xl font-black text-white">{variant.title}</h2>
      <p className="mt-2 max-w-3xl text-sm font-semibold text-slate-200">
        {variant.description}
      </p>
      {trial ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-slate-950/40 p-4 text-sm font-semibold">
          <span>
            {trial.expired
              ? t('web.subscriptionRouteGate.your30DayTrialHas')
              : `${trial.daysRemaining ?? trial.trialDays} trial day${
                  (trial.daysRemaining ?? trial.trialDays) === 1 ? '' : 's'
                } remaining.`}
          </span>
          <span className="text-slate-300">
            {t('web.subscriptionRouteGate.cardOnFile')} {billing?.cardOnFile ? t('web.profile.yes') : t('web.profile.no')}
          </span>
          {!billing?.cardOnFile ? (
            <a className="font-black text-cyan-200 underline" href={paymentUrl}>
              {t('web.subscriptionRouteGate.activatePayment')}
            </a>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
