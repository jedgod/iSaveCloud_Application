'use client';

import {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {
  BadgeCheck,
  Bell,
  Building2,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Download,
  FileText,
  Gift,
  Globe2,
  Home,
  KeyRound,
  LockKeyhole,
  LogOut,
  ReceiptText,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  UserCircle,
  UserRound,
  XCircle,
  Zap,
} from 'lucide-react';
import {Avatar, AvatarFallback} from '@/components/ui/avatar';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Card, CardContent} from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  getBillingContext,
  packDownloadUrl,
  type BillingContext,
  type BillingPlan,
} from '@/lib/billing-api';
import styles from './BillingPageClient.module.css';
import {useI18n} from '@/components/i18n-provider';

const countries = [
  {code: 'US', label: 'United States'},
  {code: 'CA', label: 'Canada'},
  {code: 'GB', label: 'United Kingdom'},
  {code: 'EU', label: 'European Union'},
  {code: 'NG', label: 'Nigeria'},
  {code: 'GH', label: 'Ghana'},
  {code: 'ZA', label: 'South Africa'},
  {code: 'IN', label: 'India'},
];

export default function BillingPageClient() {
  const {t} = useI18n();
  const router = useRouter();
  const [context, setContext] = useState<BillingContext | null>(null);
  const [country, setCountry] = useState<string>();
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [activationStarted, setActivationStarted] = useState(false);

  async function load(nextCountry?: string) {
    setLoadError(null);
    const billingContext = await getBillingContext(nextCountry);
    setContext(billingContext);
  }

  useEffect(() => {
    load(country).catch(error => {
      setLoadError(
        error instanceof Error
          ? error.message
          : t('web.billingPageClient.failedToLoadBillingContext'),
      );
    });
  }, [country]);

  const choosePlan = useCallback(
    async (plan: BillingPlan) => {
      setActionNotice(null);
      if (plan.id === context?.currentPlanId) {
        setActionNotice(`${plan.name} is already your active plan.`);
        return;
      }

      if (!['basic', 'pro', 'enterprise'].includes(plan.id)) {
        setActionNotice(
          t('web.billingPageClient.upgradesAreAvailableForBasic'),
        );
        return;
      }

      setLoadingPlan(plan.id);
      try {
        router.push(`/payment?plan=${encodeURIComponent(plan.id)}`);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : t('web.billingPageClient.unableToOpenPaymentPage');
        setActionNotice(
          `${message} Access only upgrades after payment confirmation.`,
        );
      } finally {
        setLoadingPlan(null);
      }
    },
    [context?.currentPlanId, router],
  );

  useEffect(() => {
    if (!context || activationStarted || typeof window === 'undefined') {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('activatePayment') !== '1') {
      return;
    }

    const requestedPlan = params.get('plan') || 'basic';
    const plan =
      context.plans.find(item => item.id === requestedPlan) ||
      context.plans.find(item => item.id === 'basic');

    if (!plan) {
      return;
    }

    setActivationStarted(true);
    setActionNotice(
      params.get('trialExpired') === '1'
        ? t('web.billingPageClient.yourTrialHasEndedStarting')
        : t('web.billingPageClient.startingPaymentActivation'),
    );
    choosePlan(plan);
  }, [activationStarted, choosePlan, context]);

  async function openBillingHistory() {
    setActionNotice(null);
    try {
      const response = await fetch('/api/billing/history', {cache: 'no-store'});
      if (!response.ok) {
        throw new Error(t('web.billingPageClient.unableToLoadBillingHistory'));
      }
      const history = await response.json();
      setActionNotice(
        Array.isArray(history) && history.length > 0
          ? `Billing history loaded: ${history.length} invoice${
              history.length === 1 ? '' : 's'
            } available.`
          : t('web.billingPageClient.noBillingHistoryYetFor'),
      );
    } catch (error) {
      setActionNotice(
        error instanceof Error
          ? error.message
          : t('web.billingPageClient.unableToLoadBillingHistory'),
      );
    }
  }

  function downloadAllPacks() {
    if (!context.downloadablePacks.length) {
      setActionNotice(t('web.billingPageClient.noDownloadablePacksAreAvailable'));
      return;
    }

    setActionNotice(
      `Starting ${context.downloadablePacks.length} pack downloads.`,
    );
    context.downloadablePacks.forEach((pack, index) => {
      window.setTimeout(() => {
        const anchor = document.createElement('a');
        anchor.href = packDownloadUrl(pack.id);
        anchor.target = '_blank';
        anchor.rel = 'noreferrer';
        anchor.download = pack.file_name || `${pack.id}.pdf`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      }, index * 150);
    });
  }

  if (!context) {
    return (
      <main className="min-h-screen bg-[#f7fbff] p-10 text-[#000b2f]">
        {loadError ? (
          <div className="max-w-xl rounded-lg border border-red-200 bg-red-50 p-5 text-red-800">
            <h1 className="text-xl font-bold">
              {t('web.billingPageClient.billingIsTemporarilyUnavailable')}
            </h1>
            <p className="mt-2 text-sm">{loadError}</p>
          </div>
        ) : (
          <div className="text-lg font-bold">{t('web.billingPageClient.loadingBillingPlans')}</div>
        )}
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f6f9ff] text-[#071a44] subpixel-antialiased">
      <TopNav user={context.user} />

      <section className="mx-auto max-w-[1520px] px-10 py-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-[34px] font-black leading-none tracking-normal text-[#000b2f]">
                {t('web.billingPageClient.billingPlans')}
              </h1>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white">
                <ShieldCheck className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-3 text-[17px] font-bold text-[#0b2a66]">
              {t('web.billingPageClient.chooseThePerfectPlanFor')}
            </p>
          </div>

          <div className="flex gap-6">
            <Button
              onClick={openBillingHistory}
              variant="outline"
              className={`h-11 min-w-[185px] rounded-md px-6 text-[15px] font-black shadow-sm ${styles.noFade} ${styles.readableOutlineButton}`}>
              <ReceiptText className="h-4 w-4" />
              {t('web.billingPageClient.billingHistory')}
            </Button>
            <Button
              onClick={downloadAllPacks}
              className="h-11 min-w-[210px] rounded-md bg-blue-700 px-6 text-[15px] font-black text-white shadow-md shadow-blue-200 hover:bg-blue-800">
              <Download className="h-4 w-4" />
              {t('web.billingPageClient.downloadAllPacks')}
            </Button>
          </div>
        </div>

        <RegionBanner context={context} setCountry={setCountry} />

        {actionNotice ? (
          <div className="mt-4 rounded-md border border-blue-200 bg-white px-4 py-3 text-sm font-bold text-[#000b2f] shadow-sm">
            {actionNotice}
          </div>
        ) : null}

        <div className="mt-4 grid gap-4 xl:grid-cols-[repeat(4,minmax(0,1fr))_326px]">
          {context.plans.map(plan => (
            <PlanCard
              key={plan.id}
              plan={plan}
              current={plan.id === context.currentPlanId}
              loading={loadingPlan === plan.id}
              onChoose={() => choosePlan(plan)}
            />
          ))}

          <aside className="grid gap-3">
            <IncludedPanel benefits={context.paidPlanBenefits} />
            <DownloadablePacks packs={context.downloadablePacks} />
          </aside>
        </div>

        <TrustStrip guarantees={context.guarantees} />
      </section>

      <Footer />
    </main>
  );
}

function TopNav({user}: {user: BillingContext['user']}) {
  const {t, tx} = useI18n();
  const nav = [
    {label: t('nav.dashboard'), href: '/dashboard', icon: Home},
    {label: t('web.advanced.recoveryCases'), href: '/recovery', icon: FileText},
    {label: t('web.userProfileDropdown.devices'), href: '/devices', icon: KeyRound},
    {label: t('web.billingPageClient.evidence'), href: '/files', icon: ReceiptText},
    {label: t('web.billingPageClient.reports'), href: '/recovery', icon: BadgeCheck},
    {label: t('web.billingPageClient.billing'), href: '/billing', icon: Sparkles},
  ];
  const notifications = [
    {
      title: t('web.billingPageClient.trialPaymentSetup'),
      detail: t('web.billingPageClient.addACardToKeep'),
      href: '/billing?activatePayment=1&plan=basic',
    },
    {
      title: t('web.billingPageClient.profileReview'),
      detail: t('web.billingPageClient.confirmYourRecoveryContactAnd'),
      href: '/settings',
    },
    {
      title: t('web.billingPageClient.evidenceExportReady'),
      detail: t('web.billingPageClient.downloadBillingAndRecoveryPlan'),
      href: '/billing',
    },
  ];

  return (
    <header className="border-b border-blue-100 bg-white shadow-[0_2px_12px_rgba(37,99,235,0.12)]">
      <div className="mx-auto flex h-[74px] max-w-[1520px] items-center justify-between px-6">
        <div className="flex min-w-[265px] items-center">
          <img
            src="/isavecloud-logo.png"
            alt={t('web.register.isavecloud')}
            className="h-[58px] w-auto max-w-[270px] object-contain"
          />
        </div>

        <nav className="hidden items-center gap-8 xl:flex">
          {nav.map(({label, href, icon: Icon}) => (
            <a
              key={label}
              href={href}
              className={`relative flex h-[74px] items-center gap-2 text-[14px] font-black leading-tight ${
                label === 'Billing' ? 'text-blue-600' : 'text-[#000b2f]'
              }`}>
              <Icon className="h-4 w-4" />
              {tx(label)}
              {label === 'Billing' ? (
                <span className="absolute bottom-0 left-0 h-1 w-full rounded-t-full bg-blue-600" />
              ) : null}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-4">
          <div className="hidden items-center gap-2 border-r border-blue-100 pr-4 text-[14px] font-black md:flex">
            <Globe2 className="h-5 w-5" />
            {t('web.billingPageClient.english')}
            <ChevronDown className="h-4 w-4" />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('web.billingPageClient.openNotifications')}
                className="relative flex h-11 w-11 items-center justify-center border-r border-blue-100 pr-4 text-[#001344] hover:text-blue-700">
                <Bell className="h-6 w-6" />
                <span className="absolute right-1 top-0 rounded-full bg-red-600 px-1.5 text-[10px] font-black text-white">
                  {notifications.length}
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-80 border-blue-100 bg-white p-2 text-[#071a44] shadow-xl">
              <div className="px-3 py-2 text-sm font-black text-[#000b2f]">
                {t('web.userProfileDropdown.notifications')}
              </div>
              {notifications.map(item => (
                <DropdownMenuItem
                  key={item.title}
                  className="block cursor-pointer rounded-md px-3 py-2 hover:bg-blue-50"
                  onClick={() => {
                    window.location.href = item.href;
                  }}>
                  <span className="block text-sm font-black text-[#001344]">
                    {tx(item.title)}
                  </span>
                  <span className="mt-1 block text-xs font-semibold leading-5 text-[#1d356a]">
                    {item.detail}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('web.billingPageClient.openUserProfileMenu')}
                className="flex items-center gap-3 rounded-md px-2 py-1 text-left hover:bg-blue-50">
                <Avatar className="h-10 w-10 bg-blue-600">
                  <AvatarFallback className="bg-blue-500 text-white">
                    <UserCircle />
                  </AvatarFallback>
                </Avatar>
                <span className="hidden lg:block">
                  <span className="block text-[13px] font-black leading-5 text-[#000b2f]">
                    {user.name}
                  </span>
                  <span className="block text-sm font-semibold text-[#1d356a]">
                    {user.role}
                  </span>
                </span>
                <ChevronDown className="h-4 w-4 text-[#001344]" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-72 border-blue-100 bg-white p-2 text-[#071a44] shadow-xl">
              <div className="rounded-md bg-blue-50 px-3 py-3">
                <div className="text-sm font-black text-[#000b2f]">
                  {user.name}
                </div>
                <div className="mt-1 text-xs font-bold text-[#1d356a]">
                  {user.role}
                </div>
              </div>
              <DropdownMenuItem
                className="mt-2 cursor-pointer font-bold"
                onClick={() => {
                  window.location.href = '/settings';
                }}>
                <UserRound className="mr-2 h-4 w-4" />
                {t('web.billingPageClient.userProfileDetails')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer font-bold"
                onClick={() => {
                  window.location.href = '/settings';
                }}>
                <Settings className="mr-2 h-4 w-4" />
                {t('web.billingPageClient.notificationsSecurity')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer font-bold"
                onClick={() => {
                  window.location.href = '/dashboard';
                }}>
                <Home className="mr-2 h-4 w-4" />
                {t('nav.dashboard')}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer font-bold"
                onClick={() => {
                  window.location.href = '/login';
                }}>
                <LogOut className="mr-2 h-4 w-4" />
                {t('web.billingPageClient.signOut')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}

function RegionBanner({
  context,
  setCountry,
}: {
  context: BillingContext;
  setCountry: (code: string) => void;
}) {
  const {t, tx} = useI18n();
  return (
    <Card className="mt-5 rounded-lg border-blue-200 bg-white text-[#000b2f] shadow-sm">
      <CardContent className="grid gap-5 p-4 lg:grid-cols-[1.15fr_1fr_auto] lg:items-center">
        <div className="flex items-center gap-5">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg shadow-blue-200">
            <Globe2 className="h-7 w-7" />
          </span>
          <div>
            <div className="flex items-center gap-2 text-[15px] font-black">
              <span className="text-[#0b2a66]">
                {t('web.billingPageClient.yourRegionHasBeenDetected')}
              </span>
              <CheckCircle2 className="h-4 w-4 text-green-600" />
            </div>
            <p className="mt-2 text-[13px] font-bold text-[#001344]">
              {t('web.billingPageClient.yourLocation')}{' '}
              <b>
                {context.region.countryName} ({context.region.countryCode})
              </b>
              <span className="mx-2">-</span>
              {t('web.billingPageClient.ip')} <b>{context.region.ip}</b>
            </p>
          </div>
        </div>

        <div className="border-blue-200 text-[13px] font-semibold text-[#0b2a66] lg:border-l lg:pl-7">
          <div className="flex items-center gap-2 font-black">
            {t('web.billingPageClient.currency')}
            <Badge className="border-green-200 bg-green-50 px-3 py-1 text-sm text-green-700">
              {context.region.currencyCode} ({context.region.currencySymbol})
              <CheckCircle2 className="ml-2 h-3.5 w-3.5" />
            </Badge>
          </div>
          <p className="mt-2 font-semibold text-[#0b2a66]">
            {t('web.billingPageClient.pricesAreShownBasedOn')}
          </p>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              className={`h-11 rounded-md px-6 text-[15px] font-black shadow-sm ${styles.noFade} ${styles.readableOutlineButton}`}>
              <Globe2 className="h-4 w-4 text-blue-600" />
              {t('web.billingPageClient.changeRegion')}
              <ChevronDown className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-56 bg-white text-[#071a44]">
            {countries.map(item => (
              <DropdownMenuItem
                key={item.code}
                className="font-semibold text-[#071a44]"
                onClick={() => setCountry(item.code)}>
                {tx(item.label)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </CardContent>
    </Card>
  );
}

function PlanCard({
  plan,
  current,
  loading,
  onChoose,
}: {
  plan: BillingPlan;
  current: boolean;
  loading: boolean;
  onChoose: () => void;
}) {
  const {t, tx} = useI18n();
  const storage = plan.storage_gb ?? plan.storageGb ?? 0;
  const price = normalizePriceDisplay(plan.price?.display ?? '$0');
  const isPro = plan.id === 'pro';
  const isEnterprise = plan.id === 'enterprise';
  const Icon =
    plan.id === 'free'
      ? Gift
      : plan.id === 'basic'
      ? Cloud
      : plan.id === 'pro'
      ? Shield
      : Building2;
  const features = useMemo(() => planFeatures(plan), [plan]);

  return (
    <Card
      className={`relative overflow-hidden rounded-lg border-blue-200 bg-white text-[#000b2f] shadow-sm ${
        isPro ? 'border-2 border-blue-600 shadow-blue-100' : ''
      }`}>
      {isPro ? (
        <div className="absolute left-0 top-0 flex h-6 w-full items-center justify-center gap-2 bg-blue-600 text-[12px] font-black text-white">
          <Sparkles className="h-3.5 w-3.5" />
          {t('web.billingPageClient.mostPopular')}
        </div>
      ) : null}
      <CardContent
        className={`flex min-h-[430px] flex-col p-5 ${isPro ? 'pt-9' : ''}`}>
        <div className="flex items-start gap-4">
          <span
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${
              isEnterprise ? 'bg-violet-600' : 'bg-blue-600'
            } text-white shadow-lg`}>
            <Icon className="h-6 w-6" />
          </span>
          <div>
            <h3
              className={`text-[21px] font-black leading-6 ${styles.planHeading} ${styles.noFade}`}>
              {plan.name}
            </h3>
            <p
              className={`mt-1 max-w-40 text-[13px] font-extrabold leading-5 text-[#08265e] ${styles.noFade}`}>
              {tx(plan.subtitle)}
            </p>
          </div>
        </div>

        <div className="mt-5 flex min-w-0 items-end gap-1">
          <span
            className={`whitespace-nowrap text-[34px] font-black leading-none tracking-normal ${styles.planPrice} ${styles.noFade}`}>
            {price.amount}
          </span>
          <span
            className={`pb-1 text-sm font-black ${styles.planPriceSub} ${styles.noFade}`}>
            {price.period}
          </span>
        </div>

        <div
          className={`mt-4 inline-flex h-8 items-center justify-center rounded-full px-5 text-[15px] font-black leading-none ${
            isPro
              ? 'bg-green-100 text-green-700'
              : isEnterprise
              ? 'bg-violet-100 text-violet-700'
              : 'bg-blue-100 text-blue-700'
          }`}>
          {t('web.billingPageClient.storage')} {storage} {t('web.advanced.gb')}
          {isPro || isEnterprise ? <Cloud className="ml-2 h-4 w-4" /> : null}
        </div>

        <ul className="mt-4 space-y-2 text-[12.5px] font-bold leading-5 text-[#000b2f]">
          {features.map(feature => (
            <Feature key={feature.text} ok={feature.ok}>
              {tx(feature.text)}
            </Feature>
          ))}
        </ul>

        <div className="mt-auto pt-5">
          <div className="flex flex-col gap-2">
            <Button
              disabled={loading}
              onClick={onChoose}
              variant={current ? 'outline' : 'default'}
              className={`h-11 w-full rounded-md text-sm font-black ${
                styles.noFade
              } ${
                isEnterprise
                  ? `bg-violet-700 hover:bg-violet-800 ${styles.contactSalesPrimary}`
                  : current
                  ? styles.currentPlanButton
                  : 'bg-blue-700 text-white hover:bg-blue-800'
              }`}>
              {loading
                ? t('web.billingPageClient.opening')
                : current
                ? t('web.backup.currentPlan')
                : `Choose ${plan.name}`}
            </Button>

            <Button
              asChild
              variant="outline"
              className={`h-10 w-full rounded-md text-sm font-black ${styles.noFade} ${styles.readableOutlineButton}`}>
              <a href={`/billing/plans/${encodeURIComponent(plan.id)}`}>
                {t('web.billingPageClient.viewPlanPage')}
              </a>
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function normalizePriceDisplay(display: string) {
  const cleaned = display.replace(/\s+/g, '');
  const monthlySuffixes = ['/mo', '/month'];
  const matchedSuffix = monthlySuffixes.find(suffix =>
    cleaned.toLowerCase().endsWith(suffix),
  );

  if (!matchedSuffix) {
    return {amount: cleaned || '$0', period: '/month'};
  }

  return {
    amount: cleaned.slice(0, -matchedSuffix.length) || '$0',
    period: '/month',
  };
}

function Feature({ok, children}: {ok: boolean; children: ReactNode}) {
  return (
    <li className="flex items-center gap-3">
      {ok ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 fill-green-600 text-white" />
      ) : (
        <XCircle className="h-3.5 w-3.5 shrink-0 fill-red-600 text-white" />
      )}
      <span>{children}</span>
    </li>
  );
}

function IncludedPanel({
  benefits,
}: {
  benefits: BillingContext['paidPlanBenefits'];
}) {
  const {t, tx} = useI18n();
  const icons = [ShieldCheck, LockKeyhole, FileText, Zap, Globe2];
  return (
    <Card className="rounded-lg border-blue-200 bg-white text-[#000b2f] shadow-sm">
      <CardContent className="p-5">
        <h3
          className={`mb-4 flex items-center gap-2 text-[18px] font-black ${styles.sectionHeading} ${styles.noFade}`}>
          {t('web.billingPageClient.includedInAllPaidPlans')}
          <ShieldCheck className="h-5 w-5 shrink-0 fill-blue-600 text-white" />
        </h3>
        <div className="space-y-3">
          {benefits.map((benefit, index) => {
            const Icon = icons[index] || ShieldCheck;
            return (
              <div key={benefit.title} className="flex gap-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700">
                  <Icon className="h-4 w-4" />
                </span>
                <div>
                  <div
                    className={`text-[14px] font-black ${styles.sectionItemTitle} ${styles.noFade}`}>
                    {tx(benefit.title)}
                  </div>
                  <div className="text-[13px] font-semibold leading-5 text-[#0b2a66]">
                    {tx(benefit.description)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function DownloadablePacks({
  packs,
}: {
  packs: BillingContext['downloadablePacks'];
}) {
  const {t, tx} = useI18n();
  return (
    <Card className="rounded-lg border-blue-200 bg-white text-[#000b2f] shadow-sm">
      <CardContent className="p-5">
        <h3
          className={`mb-4 flex items-center gap-2 text-[18px] font-black ${styles.sectionHeading} ${styles.noFade}`}>
          {t('web.billingPageClient.downloadablePacks')}
          <BadgeCheck className="h-5 w-5 shrink-0 fill-green-600 text-white" />
        </h3>
        <div className="space-y-3">
          {packs.map(pack => (
            <div
              key={pack.id}
              className="grid grid-cols-[28px_1fr_40px] items-center gap-3">
              <FileText className="h-7 w-7 text-red-600" />
              <div className="min-w-0">
                <div
                  className={`truncate text-[14px] font-black ${styles.sectionItemTitle} ${styles.noFade}`}>
                  {tx(pack.title)}
                </div>
                <div className="truncate text-[13px] font-semibold text-[#0b2a66]">
                  {tx(pack.description)}
                </div>
              </div>
              <Button
                variant="outline"
                size="icon"
                asChild
                className={`h-9 w-9 rounded-md border-blue-400 bg-[#eef4ff] text-[#0a3b8a]! hover:bg-[#dbeafe] hover:text-[#0a3b8a]! ${styles.noFade}`}>
                <a
                  href={packDownloadUrl(pack.id)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Download ${pack.title}`}>
                  <Download className="h-5 w-5 text-[#0a3b8a] stroke-[2.5]" />
                </a>
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function TrustStrip({guarantees}: {guarantees: BillingContext['guarantees']}) {
  const {t, tx} = useI18n();
  const items = [
    {
      title: t('web.billingPageClient.needACustomPlan'),
      description:
        t('web.billingPageClient.weOfferCustomSolutionsFor'),
      icon: UserCircle,
      action: true,
    },
    {
      title: guarantees[0]?.title ?? '30-Day Money-Back Guarantee',
      description:
        guarantees[0]?.description ??
        t('web.billingPageClient.notSatisfiedGetAFull'),
      icon: ShieldCheck,
    },
    {
      title: guarantees[1]?.title ?? 'Secure Checkout',
      description:
        guarantees[1]?.description ??
        t('web.billingPageClient.yourPaymentInformationIsEncrypted'),
      icon: LockKeyhole,
    },
    {
      title: guarantees[2]?.title ?? t('web.billingPageClient.noHiddenFees'),
      description:
        guarantees[2]?.description ??
        t('web.billingPageClient.transparentPricingWithNoSurprise'),
      icon: Zap,
    },
  ];

  return (
    <Card className="mt-5 rounded-lg border-blue-200 bg-white text-[#000b2f] shadow-sm">
      <CardContent className="grid gap-5 p-4 lg:grid-cols-4">
        {items.map(({title, description, icon: Icon, action}, index) => (
          <div
            key={title}
            className={`relative flex h-full items-center gap-4 lg:px-5 ${
              index < items.length - 1
                ? 'lg:after:absolute lg:after:right-0 lg:after:top-1/2 lg:after:h-[72%] lg:after:w-[2px] lg:after:-translate-y-1/2 lg:after:rounded-full lg:after:bg-blue-100'
                : ''
            }`}>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700">
              <Icon className="h-6 w-6" />
            </span>
            <div className="min-w-0 flex-1">
              <div
                className={`text-[14px] font-black text-[#071a44] ${styles.sectionItemTitle} ${styles.noFade}`}>
                {tx(title)}
              </div>
              <div
                className={`mt-1 text-[13px] font-semibold leading-5 text-[#0b2a66] ${styles.noFade}`}>
                {tx(description)}
              </div>
              {action ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    window.location.href =
                      '/contact-sales?source=billing-custom-plan';
                  }}
                  className={`mt-3 h-8 rounded-md px-5 text-[13px] font-black ${styles.noFade} ${styles.contactSalesSecondary}`}>
                  {t('web.billingPageClient.contactSalesTeam')}
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Footer() {
  const {t} = useI18n();
  return (
    <footer className="bg-[#002d68] py-6 text-white shadow-[inset_0_8px_28px_rgba(0,0,0,0.25)]">
      <div className="mx-auto grid max-w-[1520px] grid-cols-1 items-center gap-6 px-10 lg:grid-cols-[1fr_1.2fr_1fr]">
        <div className="flex items-center">
          <img
            src="/iSaveCloud-logo_translucent.png"
            alt={t('web.register.isavecloud')}
            className="h-[68px] w-auto max-w-[300px] object-contain contrast-125 saturate-150"
          />
        </div>

        <div className="text-center text-sm">
          <div className="font-medium">
            {t('web.billingPageClient.2026IsavecloudAllRightsReserved')}
          </div>
          <div className="mt-4 flex justify-center gap-10 text-sm font-semibold">
            <a href="/terms">{t('web.dashboard.termsOfService')}</a>
            <a href="/privacy">{t('web.dashboard.privacyPolicy')}</a>
            <a href="/refund-policy">{t('web.billingPageClient.refundPolicy')}</a>
          </div>
        </div>

        <div className="flex items-center justify-end gap-5">
          <span className="hidden text-sm font-semibold xl:block">
            {t('web.billingPageClient.trustedByLawEnforcementWorldwide')}
          </span>
          {[ShieldCheck, BadgeCheck, Globe2, LockKeyhole].map((Icon, index) => (
            <span
              key={index}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/35 bg-white/10">
              <Icon className="h-6 w-6" />
            </span>
          ))}
        </div>
      </div>
    </footer>
  );
}

function planFeatures(plan: BillingPlan) {
  const storage = plan.storage_gb ?? plan.storageGb ?? 0;
  const cases =
    plan.recovery_cases_limit == null
      ? 'Unlimited Recovery Cases'
      : `${plan.recovery_cases_limit} Recovery ${
          plan.recovery_cases_limit === 1 ? 'Case' : 'Cases'
        }`;
  const tracking =
    plan.device_tracking_limit == null
      ? 'Unlimited Device Tracking'
      : `${plan.device_tracking_limit} Device Tracking`;
  const exportTier = plan.evidence_export_tier || 'Basic';
  const cloudBackup = plan.cloud_backup_gb ?? 0;
  const support = plan.priority_support;

  return [
    {ok: true, text: cases},
    {ok: true, text: tracking},
    {
      ok: true,
      text:
        plan.id === 'free'
          ? 'Basic Evidence Export'
          : `Evidence Export (${exportTier})`,
    },
    {ok: true, text: `${storage} GB Cloud Storage`},
    {
      ok: cloudBackup > 0,
      text:
        cloudBackup > 0 ? `${cloudBackup} GB Cloud Backup` : 'No Cloud Backup',
    },
    {
      ok: Boolean(support),
      text: support
        ? support === 'Email'
          ? 'Email Support'
          : support === '24/7'
          ? '24/7 Priority Support'
          : 'Priority Support'
        : plan.id === 'basic'
        ? 'Email Support'
        : 'No Priority Support',
    },
    ...(plan.team_members ? [{ok: true, text: 'Team Members'}] : []),
    ...(plan.analytics
      ? [
          {
            ok: true,
            text:
              plan.id === 'enterprise'
                ? 'Advanced Reports & Analytics'
                : 'Advanced Reports',
          },
        ]
      : []),
    ...(plan.api_access ? [{ok: true, text: 'API Access'}] : []),
    ...(plan.agency_dashboard ? [{ok: true, text: 'Agency Dashboard'}] : []),
    ...(plan.compliance_center ? [{ok: true, text: 'Compliance Center'}] : []),
    ...(plan.custom_integrations
      ? [{ok: true, text: 'Custom Integrations'}]
      : []),
  ];
}
