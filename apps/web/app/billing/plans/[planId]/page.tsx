'use client';

/*
 * Plan view page (one route, four plans: free, basic, pro, enterprise). Same compact scale and one-viewport layout as Billing & Plans.
 *   title 22 | section heading 13 | body 11.5-12 | caption 10.5-11 | price 28 | controls 32 px (secondary 28) | padding 12 | gaps 10 | nav 48
 * Everything shown comes from the live billing context (plans, regional price, current plan); nothing is invented here. Shared pieces (top bar, footer, feature builder) come from
 * the Billing & Plans component so the two pages cannot drift. Plain elements are used instead of the shared Button/Card because cn() does not merge conflicting utilities.
 */
import {useEffect, useMemo, useState, type ReactNode} from 'react';
import Link from 'next/link';
import {useParams, useRouter} from 'next/navigation';
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  CheckCircle2,
  ChevronLeft,
  Cloud,
  Gift,
  HardDrive,
  LifeBuoy,
  Lock,
  Shield,
  Smartphone,
  Sparkles,
  XCircle,
  FileText,
} from 'lucide-react';
import {Footer, TopNav, normalizePriceDisplay, planFeatures} from '@/components/billing/BillingPageClient';
import {useI18n} from '@/components/i18n-provider';
import {getBillingContext, type BillingContext, type BillingPlan} from '@/lib/billing-api';

const PLAN_IDS = ['free', 'basic', 'pro', 'enterprise'] as const;
type PlanId = (typeof PLAN_IDS)[number];

const META: Record<PlanId, {icon: typeof Gift; audience: string; tint: string; pill: string; solid: string; soft: string}> = {
  free: {icon: Gift, audience: 'Individuals getting started with one device', tint: 'bg-blue-600', pill: 'bg-blue-100 text-blue-700', solid: 'bg-blue-700 hover:bg-blue-800', soft: 'text-blue-700'},
  basic: {icon: Cloud, audience: 'Personal protection across a few devices', tint: 'bg-blue-600', pill: 'bg-blue-100 text-blue-700', solid: 'bg-blue-700 hover:bg-blue-800', soft: 'text-blue-700'},
  pro: {icon: Shield, audience: 'Professionals and small response teams', tint: 'bg-blue-600', pill: 'bg-green-100 text-green-700', solid: 'bg-blue-700 hover:bg-blue-800', soft: 'text-green-700'},
  enterprise: {icon: Building2, audience: 'Agencies and organizations with high volume', tint: 'bg-violet-600', pill: 'bg-violet-100 text-violet-700', solid: 'bg-violet-700 hover:bg-violet-800', soft: 'text-violet-700'},
};

const limit = (value: number | null | undefined) => (value == null ? 'Unlimited' : String(value));

export default function PlanPage() {
  const {t} = useI18n();
  const router = useRouter();
  const params = useParams<{planId: string}>();
  const planId = String(params?.planId || '').toLowerCase();
  const known = (PLAN_IDS as readonly string[]).includes(planId);
  const [context, setContext] = useState<BillingContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!known) return;
    getBillingContext().then(setContext).catch(e => setError(e instanceof Error ? e.message : 'Billing is temporarily unavailable.'));
  }, [known]);

  const plan = useMemo(() => context?.plans.find(p => p.id === planId), [context, planId]);
  const features = useMemo(() => (plan ? planFeatures(plan) : []), [plan]);
  // What the next plan up adds that this one does not have (by label), so "upgrade" is data, not marketing.
  const unlocks = useMemo(() => {
    if (!context || !plan) return {next: undefined as BillingPlan | undefined, items: [] as string[]};
    const next = context.plans[context.plans.findIndex(p => p.id === plan.id) + 1];
    if (!next) return {next: undefined, items: []};
    const have = new Set(features.filter(f => f.ok).map(f => f.text));
    return {next, items: planFeatures(next).filter(f => f.ok && !have.has(f.text)).map(f => f.text)};
  }, [context, plan, features]);

  const shell = (children: ReactNode) => (
    <main className="flex h-dvh flex-col overflow-hidden bg-[#f6f9ff] text-[#071a44] subpixel-antialiased">
      {context ? <TopNav user={context.user} /> : null}
      {children}
      <Footer />
    </main>
  );

  if (!known) {
    return shell(
      <section className="mx-auto flex min-h-0 w-full max-w-[640px] flex-1 flex-col justify-center px-6">
        <div className="rounded-lg border border-blue-200 bg-white p-5 shadow-sm">
          <h1 className="text-[22px] font-black text-[#0b1f4f]">{t('web.planId.planNotFound')}</h1>
          <p className="mt-1 text-[12px] font-semibold text-[#274577]">{t('web.planId.theRequestedPlanPageIs')}</p>
          <Link href="/billing" className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-700 px-3 text-[12px] font-bold text-white hover:bg-blue-800">
            <ChevronLeft className="h-3.5 w-3.5" />
            {t('web.planId.backToBilling')}
          </Link>
        </div>
      </section>,
    );
  }

  if (!context || !plan) {
    return shell(
      <section className="mx-auto flex min-h-0 w-full max-w-[640px] flex-1 flex-col justify-center px-6">
        {error || (context && !plan) ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
            <h1 className="text-[15px] font-bold">Plan details are temporarily unavailable</h1>
            <p className="mt-1 text-[12px]">{error || 'This plan is not in the current price list.'}</p>
            <Link href="/billing" className="mt-2 inline-flex h-7 items-center rounded-md border border-red-300 bg-white px-3 text-[11.5px] font-bold">{t('web.planId.backToBilling')}</Link>
          </div>
        ) : (
          <div className="text-[13px] font-bold text-[#0b2a66]">Loading plan…</div>
        )}
      </section>,
    );
  }

  const id = plan.id as PlanId;
  const meta = META[id];
  const Icon = meta.icon;
  const price = normalizePriceDisplay(plan.price?.display ?? '$0');
  const storage = plan.storage_gb ?? plan.storageGb ?? 0;
  const current = plan.id === context.currentPlanId;
  const paid = id !== 'free';
  const included = features.filter(f => f.ok);
  const excluded = features.filter(f => !f.ok);
  const support = plan.priority_support ? (plan.priority_support === 'Email' ? 'Email support' : plan.priority_support === '24/7' ? '24/7 priority support' : 'Priority support') : id === 'basic' ? 'Email support' : 'Community only';
  const stats = [
    {icon: FileText, label: 'Recovery cases', value: limit(plan.recovery_cases_limit)},
    {icon: Smartphone, label: 'Device tracking', value: limit(plan.device_tracking_limit)},
    {icon: HardDrive, label: 'Cloud storage', value: `${storage} GB`},
    {icon: Cloud, label: 'Cloud backup', value: (plan.cloud_backup_gb ?? 0) > 0 ? `${plan.cloud_backup_gb} GB` : 'None'},
    {icon: Lock, label: 'Evidence export', value: plan.evidence_export_tier || 'Basic'},
    {icon: LifeBuoy, label: 'Support', value: support},
  ];

  function choose() {
    setNotice(null);
    if (current) return setNotice(`${plan!.name} is already your active plan.`);
    if (!paid) return setNotice('The Free plan starts automatically with every account. Upgrades are available for Basic, Pro and Enterprise.');
    router.push(`/payment?plan=${encodeURIComponent(plan!.id)}`);
  }

  return shell(
    <section className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col gap-2.5 px-6 py-2.5">
      {/* breadcrumb */}
      <div className="flex shrink-0 items-center justify-between">
        <Link href="/billing" className="inline-flex h-7 items-center gap-1 rounded-md border border-[#5d78a8] bg-white px-2.5 text-[11.5px] font-bold text-[#0b1f4f] hover:bg-[#e8f0ff]">
          <ChevronLeft className="h-3.5 w-3.5" />
          {t('web.planId.backToBilling')}
        </Link>
        <div className="flex items-center gap-2">
          {plan.is_popular || id === 'pro' ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-blue-600 px-2.5 text-[10.5px] font-bold uppercase tracking-wide text-white">
              <Sparkles className="h-3 w-3" />
              Most popular
            </span>
          ) : null}
          {current ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-green-100 px-2.5 text-[11px] font-bold text-green-700">
              <BadgeCheck className="h-3 w-3" />
              Your current plan
            </span>
          ) : null}
        </div>
      </div>

      {/* hero */}
      <div className="grid shrink-0 gap-3 rounded-lg border border-blue-200 bg-white p-3 shadow-sm lg:grid-cols-[1.3fr_auto_auto] lg:items-center">
        <div className="flex items-center gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${meta.tint} text-white shadow-sm`}>
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-[22px] font-black leading-6 text-[#0b1f4f]">{plan.name} plan</h1>
            <p className="text-[12px] font-semibold text-[#0b2a66]">{plan.subtitle}</p>
            <p className="mt-0.5 text-[11px] font-medium text-[#29477a]">Best for: {meta.audience}</p>
          </div>
        </div>
        <div className="lg:border-l lg:border-blue-100 lg:px-5">
          <div className="text-[10.5px] font-bold uppercase tracking-wide text-[#355a96]">{t('web.planId.monthlyPrice')}</div>
          <div className="flex items-end gap-1">
            <span className="text-[28px] font-black leading-none text-[#0b1f4f]">{price.amount}</span>
            <span className="pb-0.5 text-[12px] font-bold text-[#29477a]">{price.period}</span>
          </div>
          <span className={`mt-1 inline-flex h-5 items-center rounded-full px-2.5 text-[11px] font-bold ${meta.pill}`}>Storage: {storage} GB</span>
        </div>
        <div className="flex min-w-[200px] flex-col gap-1.5">
          <button
            type="button"
            onClick={choose}
            disabled={current}
            className={`inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md px-3 text-[12px] font-bold text-white disabled:cursor-not-allowed ${current ? 'bg-slate-400' : meta.solid}`}>
            {current ? 'Current plan' : paid ? `Choose ${plan.name}` : 'Included with every account'}
            {!current && paid ? <ArrowRight className="h-3.5 w-3.5" /> : null}
          </button>
          {id === 'enterprise' ? (
            <Link href="/contact-sales?source=plan-enterprise" className="inline-flex h-7 w-full items-center justify-center rounded-md border border-[#1f4ea3] bg-[#f8fbff] px-3 text-[11.5px] font-bold text-[#0a3b8a] hover:bg-[#eef4ff]">
              Contact sales team
            </Link>
          ) : (
            <Link href="/billing" className="inline-flex h-7 w-full items-center justify-center rounded-md border border-[#5d78a8] bg-white px-3 text-[11.5px] font-bold text-[#0b1f4f] hover:bg-[#e8f0ff]">
              {t('web.planId.compareAllPlans')}
            </Link>
          )}
        </div>
      </div>

      {notice ? <div className="shrink-0 rounded-md border border-blue-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-[#000b2f] shadow-sm">{notice}</div> : null}

      {/* limits at a glance */}
      <div className="grid shrink-0 grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
        {stats.map(({icon: StatIcon, label, value}) => (
          <div key={label} className="flex items-center gap-2 rounded-lg border border-blue-200 bg-white px-2.5 py-2 shadow-sm">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700">
              <StatIcon className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-[10.5px] font-semibold text-[#29477a]">{label}</div>
              <div className="truncate text-[12.5px] font-extrabold text-[#0b1f4f]">{value}</div>
            </div>
          </div>
        ))}
      </div>

      {/* details: what is included, and how this plan relates to the others */}
      <div className="grid min-h-0 flex-1 gap-2.5 lg:grid-cols-[1.5fr_1fr]">
        <div className="flex min-h-0 flex-col rounded-lg border border-blue-200 bg-white p-3 shadow-sm">
          <h2 className="mb-1.5 flex shrink-0 items-center gap-1.5 text-[13px] font-extrabold text-[#0b1f4f]">
            {t('web.planId.includedFeatures')}
            <span className="rounded-full bg-blue-100 px-1.5 text-[10.5px] font-bold text-blue-700">{included.length}</span>
          </h2>
          <ul className="grid min-h-0 flex-1 content-start gap-x-4 gap-y-1 overflow-y-auto pr-1 text-[11.5px] font-semibold leading-4 text-[#000b2f] [scrollbar-width:thin] sm:grid-cols-2">
            {included.map(f => (
              <li key={f.text} className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 fill-green-600 text-white" />
                {f.text}
              </li>
            ))}
            {excluded.map(f => (
              <li key={f.text} className="flex items-center gap-2 text-[#5b6b8c]">
                <XCircle className="h-3.5 w-3.5 shrink-0 fill-red-500 text-white" />
                {f.text}
              </li>
            ))}
          </ul>
        </div>

        <div className="flex min-h-0 flex-col gap-2.5">
          {unlocks.next ? (
            <div className="shrink-0 rounded-lg border border-blue-200 bg-white p-3 shadow-sm">
              <h2 className="mb-1.5 text-[13px] font-extrabold text-[#0b1f4f]">Upgrade to {unlocks.next.name} to unlock</h2>
              {unlocks.items.length ? (
                <ul className="flex flex-wrap gap-1">
                  {unlocks.items.slice(0, 8).map(text => (
                    <li key={text} className="rounded-full bg-blue-50 px-2 py-0.5 text-[10.5px] font-semibold text-[#0a3b8a]">{text}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11.5px] font-medium text-[#29477a]">Higher limits and priority handling.</p>
              )}
              <Link href={`/billing/plans/${unlocks.next.id}`} className={`mt-2 inline-flex items-center gap-1 text-[11.5px] font-bold hover:underline ${META[unlocks.next.id as PlanId].soft}`}>
                View {unlocks.next.name} plan
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          ) : (
            <div className="shrink-0 rounded-lg border border-violet-200 bg-violet-50 p-3 shadow-sm">
              <h2 className="text-[13px] font-extrabold text-violet-800">Top tier</h2>
              <p className="mt-0.5 text-[11.5px] font-medium text-violet-900">Need something beyond this plan? Our sales team builds custom solutions for law enforcement, agencies and enterprises.</p>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-blue-200 bg-white p-3 shadow-sm">
            <h2 className="mb-1.5 shrink-0 text-[13px] font-extrabold text-[#0b1f4f]">Compare plans</h2>
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
              {context.plans.map(p => {
                const m = META[p.id as PlanId];
                const pp = normalizePriceDisplay(p.price?.display ?? '$0');
                const here = p.id === plan.id;
                return (
                  <li key={p.id}>
                    <Link
                      href={`/billing/plans/${p.id}`}
                      aria-current={here ? 'page' : undefined}
                      className={`grid grid-cols-[1fr_auto] items-center gap-2 rounded-md border px-2.5 py-1.5 ${here ? 'border-blue-400 bg-blue-50' : 'border-blue-100 hover:bg-[#f3f8ff]'}`}>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-[12px] font-extrabold text-[#0b1f4f]">
                          {p.name}
                          {p.id === context.currentPlanId ? <span className="rounded-full bg-green-100 px-1.5 text-[10px] font-bold text-green-700">Current</span> : null}
                          {here ? <span className="rounded-full bg-blue-600 px-1.5 text-[10px] font-bold text-white">Viewing</span> : null}
                        </span>
                        <span className="block truncate text-[10.5px] font-medium text-[#29477a]">{p.storage_gb ?? p.storageGb ?? 0} GB storage · {p.subtitle}</span>
                      </span>
                      <span className={`text-[12px] font-extrabold ${m.soft}`}>{pp.amount}<span className="text-[10px] font-bold text-[#29477a]">{pp.period}</span></span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    </section>,
  );
}
