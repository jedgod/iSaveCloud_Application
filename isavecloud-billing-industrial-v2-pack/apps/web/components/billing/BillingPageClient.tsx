'use client';

import { useEffect, useMemo, useState } from 'react';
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
  LockKeyhole,
  ReceiptText,
  Shield,
  ShieldCheck,
  Sparkles,
  UserCircle,
  XCircle,
  Zap,
} from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { getBillingContext, packDownloadUrl, startCheckout, type BillingContext, type BillingPlan } from '@/lib/billing-api';

const countries = [
  { code: 'US', label: 'United States' },
  { code: 'CA', label: 'Canada' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'EU', label: 'European Union' },
  { code: 'NG', label: 'Nigeria' },
  { code: 'GH', label: 'Ghana' },
  { code: 'ZA', label: 'South Africa' },
  { code: 'IN', label: 'India' },
];

export default function BillingPageClient() {
  const [context, setContext] = useState<BillingContext | null>(null);
  const [country, setCountry] = useState<string>();
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);

  async function load(nextCountry?: string) {
    setContext(await getBillingContext(nextCountry));
  }

  useEffect(() => {
    load(country).catch(console.error);
  }, [country]);

  async function choosePlan(plan: BillingPlan) {
    if (plan.id === context?.currentPlanId) return;
    setLoadingPlan(plan.id);
    try {
      const checkout = await startCheckout(plan.id);
      window.location.href = checkout.checkoutUrl;
    } finally {
      setLoadingPlan(null);
    }
  }

  if (!context) {
    return <main className="min-h-screen bg-white p-10 text-slate-950">Loading billing plans...</main>;
  }

  return (
    <main className="min-h-screen bg-white text-[#06183d]">
      <TopNav user={context.user} />

      <section className="mx-auto max-w-[1520px] px-10 pb-10 pt-7">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-4xl font-extrabold tracking-tight">Billing & Plans</h1>
              <ShieldCheck className="h-7 w-7 text-blue-600" />
            </div>
            <p className="mt-2 text-lg text-[#294069]">Choose the perfect plan for your digital recovery and evidence needs.</p>
          </div>

          <div className="flex gap-4">
            <Button variant="outline" className="h-12 rounded-lg border-blue-100 px-8 text-base shadow-sm">
              <ReceiptText className="mr-2 h-5 w-5" />
              Billing History
            </Button>
            <Button className="h-12 rounded-lg bg-blue-600 px-8 text-base shadow-md hover:bg-blue-700">
              <Download className="mr-2 h-5 w-5" />
              Download All Packs
            </Button>
          </div>
        </div>

        <RegionBanner context={context} country={country} setCountry={setCountry} />

        <div className="mt-5 grid gap-5 xl:grid-cols-[1fr_320px]">
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
            {context.plans.map((plan) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                current={plan.id === context.currentPlanId}
                loading={loadingPlan === plan.id}
                onChoose={() => choosePlan(plan)}
              />
            ))}
          </div>

          <aside className="space-y-3">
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

function TopNav({ user }: { user: BillingContext['user'] }) {
  const nav = ['Dashboard', 'Recovery Cases', 'Devices', 'Evidence', 'Reports', 'Billing'];
  return (
    <header className="border-b border-blue-100 bg-white shadow-sm">
      <div className="mx-auto flex h-[74px] max-w-[1520px] items-center justify-between px-8">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-blue-600 text-blue-600">
            <LockKeyhole className="h-6 w-6" />
          </div>
          <div>
            <div className="text-2xl font-extrabold leading-6 text-blue-600">iSaveCloud</div>
            <div className="text-[10px] font-black uppercase tracking-wide text-blue-700">Secure • Trusted • Recovered</div>
          </div>
        </div>

        <nav className="hidden items-center gap-8 lg:flex">
          {nav.map((item) => (
            <div key={item} className={item === 'Billing' ? 'relative font-bold text-blue-600' : 'font-semibold text-slate-900'}>
              {item}
              {item === 'Billing' && <span className="absolute -bottom-7 left-0 h-1 w-full rounded-full bg-blue-600" />}
            </div>
          ))}
        </nav>

        <div className="flex items-center gap-5">
          <div className="flex items-center gap-2 font-semibold"><Globe2 className="h-5 w-5" /> English <ChevronDown className="h-4 w-4" /></div>
          <div className="relative"><Bell className="h-6 w-6" /><span className="absolute -right-2 -top-2 rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white">3</span></div>
          <Avatar className="h-10 w-10 bg-blue-600"><AvatarFallback className="bg-blue-600 text-white"><UserCircle /></AvatarFallback></Avatar>
          <div className="hidden md:block"><div className="font-bold">{user.name}</div><div className="text-xs text-slate-600">{user.role}</div></div>
          <ChevronDown className="h-4 w-4" />
        </div>
      </div>
    </header>
  );
}

function RegionBanner({ context, country, setCountry }: { context: BillingContext; country?: string; setCountry: (code: string) => void }) {
  return (
    <Card className="rounded-xl border-blue-100 shadow-sm">
      <CardContent className="grid gap-4 p-5 md:grid-cols-[1.2fr_1fr_auto] md:items-center">
        <div className="flex items-center gap-5">
          <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-blue-600 text-white shadow-lg"><Globe2 className="h-7 w-7" /></div>
          <div>
            <div className="flex items-center gap-2 text-lg font-bold">Your region has been detected automatically <CheckCircle2 className="h-5 w-5 text-green-600" /></div>
            <p className="mt-1 text-sm text-slate-700">Your location: <b>{context.region.countryName} ({context.region.countryCode})</b> • IP: <b>{context.region.ip}</b></p>
          </div>
        </div>
        <div className="border-l border-blue-100 pl-6 text-sm text-slate-700">
          <div className="font-bold">Currency: <Badge className="ml-2 bg-green-50 text-green-700">{context.region.currencyCode} ({context.region.currencySymbol})</Badge></div>
          <p className="mt-1">Prices are shown based on your region. Taxes may apply based on local regulations.</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="h-11 rounded-lg border-blue-100 px-6"><Globe2 className="mr-2 h-5 w-5 text-blue-600" /> Change Region <ChevronDown className="ml-2 h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {countries.map((item) => <DropdownMenuItem key={item.code} onClick={() => setCountry(item.code)}>{item.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </CardContent>
    </Card>
  );
}

function PlanCard({ plan, current, loading, onChoose }: { plan: BillingPlan; current: boolean; loading: boolean; onChoose: () => void }) {
  const storage = plan.storage_gb ?? plan.storageGb ?? 0;
  const monthly = plan.price?.display ?? '$0';
  const isPro = plan.id === 'pro';
  const Icon = plan.id === 'free' ? Gift : plan.id === 'basic' ? Cloud : plan.id === 'pro' ? Shield : Building2;
  const tint = plan.id === 'enterprise' ? 'from-violet-500 to-purple-600' : 'from-blue-500 to-blue-700';

  const features = useMemo(() => planFeatures(plan), [plan]);

  return (
    <Card className={`relative overflow-hidden rounded-xl border-blue-100 shadow-sm ${isPro ? 'border-2 border-blue-600 shadow-blue-100' : ''}`}>
      {isPro && <div className="absolute left-0 top-0 h-7 w-full bg-blue-600 text-center text-sm font-bold text-white">★ MOST POPULAR</div>}
      <CardContent className={`flex min-h-[530px] flex-col p-6 ${isPro ? 'pt-11' : ''}`}>
        <div className="mb-5 flex items-center gap-5">
          <div className={`flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br ${tint} text-white shadow-lg`}><Icon className="h-7 w-7" /></div>
          <div><h3 className="text-2xl font-extrabold">{plan.name}</h3><p className="text-sm text-slate-700">{plan.subtitle}</p></div>
        </div>
        <div className="mt-2 flex items-end gap-1"><span className="text-5xl font-extrabold tracking-tight">{monthly}</span><span className="pb-2 text-sm">/month</span></div>
        <div className={`mt-4 flex h-[66px] items-center rounded-xl border border-blue-100 bg-gradient-to-r ${isPro ? 'from-green-50 to-emerald-100 text-green-800' : plan.id === 'enterprise' ? 'from-violet-50 to-purple-100 text-purple-700' : 'from-blue-50 to-slate-50 text-blue-700'} px-5`}>
          <Cloud className="mr-3 h-8 w-8" />
          <div className="text-2xl font-extrabold">{storage}GB <span className="block text-sm font-semibold text-slate-700">Cloud Storage</span></div>
        </div>
        <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
          {plan.id === 'free' ? 'Includes 1 recovery case and basic evidence export' : plan.id === 'enterprise' ? 'Billed monthly. Custom solutions available' : plan.id === 'pro' ? 'Billed monthly. Save 25% vs Basic' : 'Billed monthly. Cancel anytime'}
        </div>
        <ul className="mt-5 space-y-3 text-sm font-medium">
          {features.map((feature) => <Feature key={feature.text} ok={feature.ok}>{feature.text}</Feature>)}
        </ul>
        <div className="mt-auto pt-8">
          <Button disabled={current || loading} onClick={onChoose} variant={current ? 'outline' : 'default'} className={`h-12 w-full rounded-lg text-base font-bold ${plan.id === 'enterprise' ? 'bg-violet-600 hover:bg-violet-700' : current ? 'border-blue-600 text-blue-600' : 'bg-blue-600 hover:bg-blue-700'}`}>
            {loading ? 'Opening...' : current ? 'Current Plan' : plan.id === 'enterprise' ? 'Contact Sales' : `Choose ${plan.name}`}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Feature({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return <li className="flex items-center gap-3">{ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" /> : <XCircle className="h-4 w-4 shrink-0 text-red-500" />}<span>{children}</span></li>;
}

function IncludedPanel({ benefits }: { benefits: BillingContext['paidPlanBenefits'] }) {
  const icons = [ShieldCheck, LockKeyhole, FileText, Zap, Globe2];
  return (
    <Card className="rounded-xl border-blue-100 shadow-sm"><CardContent className="p-5"><h3 className="mb-4 flex items-center gap-2 text-xl font-extrabold">Included in All Paid Plans <ShieldCheck className="h-5 w-5 text-blue-600" /></h3><div className="space-y-4">{benefits.map((b, i) => { const I = icons[i] || ShieldCheck; return <div key={b.title} className="flex gap-4"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700"><I className="h-5 w-5" /></div><div><div className="font-bold">{b.title}</div><div className="text-sm text-slate-700">{b.description}</div></div></div>; })}</div></CardContent></Card>
  );
}

function DownloadablePacks({ packs }: { packs: BillingContext['downloadablePacks'] }) {
  return <Card className="rounded-xl border-blue-100 shadow-sm"><CardContent className="p-5"><h3 className="mb-4 flex items-center gap-2 text-xl font-extrabold">Downloadable Packs <BadgeCheck className="h-5 w-5 text-green-600" /></h3><div className="space-y-3">{packs.map((p) => <div key={p.id} className="flex items-center gap-3"><FileText className="h-8 w-8 text-red-500" /><div className="min-w-0 flex-1"><div className="truncate font-bold">{p.title}</div><div className="text-xs text-slate-600">{p.description}</div></div><Button variant="outline" size="icon" asChild><a href={packDownloadUrl(p.id)} target="_blank"><Download className="h-4 w-4" /></a></Button></div>)}</div></CardContent></Card>;
}

function TrustStrip({ guarantees }: { guarantees: BillingContext['guarantees'] }) {
  const icons = [UserCircle, ShieldCheck, LockKeyhole, Sparkles];
  const items = [{ title: 'Need a Custom Plan?', description: 'We offer custom solutions for law enforcement agencies, enterprises, and government organizations.', cta: 'Contact Sales Team' }, ...guarantees];
  return <Card className="mt-5 rounded-xl border-blue-100 shadow-sm"><CardContent className="grid gap-4 p-5 md:grid-cols-4">{items.map((item, i) => { const I = icons[i] || ShieldCheck; return <div key={item.title} className="flex items-center gap-5 border-blue-100 md:border-r last:border-r-0"><div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700"><I className="h-7 w-7" /></div><div><div className="font-extrabold">{item.title}</div><div className="text-sm text-slate-700">{item.description}</div>{'cta' in item && <Button variant="outline" className="mt-2 h-9 border-blue-200 text-blue-600">{item.cta}</Button>}</div></div>; })}</CardContent></Card>;
}

function Footer() {
  return <footer className="bg-[#002f68] py-7 text-white"><div className="mx-auto flex max-w-[1520px] items-center justify-between px-10"><div className="flex items-center gap-3"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600"><LockKeyhole /></div><div><div className="text-xl font-bold">iSaveCloud</div><div className="text-xs">Digital Recovery & Evidence Platform</div></div></div><div className="text-center text-sm">© 2026 iSaveCloud. All rights reserved.<div className="mt-3 space-x-8"><span>Terms of Service</span><span>Privacy Policy</span><span>Refund Policy</span></div></div><div className="hidden text-sm lg:block">Trusted by Law Enforcement Worldwide</div></div></footer>;
}

function planFeatures(plan: BillingPlan) {
  const storage = plan.storage_gb ?? plan.storageGb ?? 0;
  const cases = plan.recovery_cases_limit == null ? 'Unlimited Recovery Cases' : `${plan.recovery_cases_limit} Recovery ${plan.recovery_cases_limit === 1 ? 'Case' : 'Cases'}`;
  const tracking = plan.device_tracking_limit == null ? 'Unlimited Device Tracking' : `${plan.device_tracking_limit} Device Tracking`;
  const exportTier = plan.evidence_export_tier || 'Basic';
  const cloudBackup = plan.cloud_backup_gb ?? 0;
  return [
    { ok: true, text: cases },
    { ok: true, text: tracking },
    { ok: true, text: `Evidence Export (${exportTier})` },
    { ok: true, text: `${storage} GB Cloud Storage` },
    { ok: cloudBackup > 0, text: cloudBackup > 0 ? `${cloudBackup} GB Cloud Backup` : 'No Cloud Backup' },
    { ok: Boolean(plan.priority_support), text: plan.priority_support ? 'Priority Support' : 'No Priority Support' },
    ...(plan.analytics ? [{ ok: true, text: 'Advanced Reports & Analytics' }] : []),
    ...(plan.api_access ? [{ ok: true, text: 'API Access' }] : []),
    ...(plan.custom_integrations ? [{ ok: true, text: 'Custom Integrations' }] : []),
  ];
}
