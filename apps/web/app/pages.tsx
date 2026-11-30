import Link from 'next/link';
import type {ReactNode} from 'react';
import {
  ArrowRight,
  Check,
  ChevronRight,
  CloudUpload,
  Database,
  FileCheck2,
  FileText,
  Fingerprint,
  Folder,
  HeartPulse,
  Layers,
  Link2,
  Lock,
  MonitorSmartphone,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import {PLAN_CATALOG, type PlanDefinition} from '@/lib/plan-catalog';
import {SiteNav} from '@/components/landing/site-nav';
import {BTN, BTN_GHOST, BTN_GRADIENT, HERO_BG, SiteFooter} from '@/components/landing/site-chrome';

// Background art lives in /public (landing-*.png, cropped from the approved design by scripts/extract-landing-art.cjs); every word on the page is live text.
const TEAL = '#19e3b1';

const HERO_POINTS: [ReactNode, string, string][] = [
  [<Database key="s" className="h-7 w-7" />, 'Secure Storage', '(3 GB Free Trial)'],
  [<MonitorSmartphone key="m" className="h-7 w-7" />, 'Multi-Device', 'Access'],
  [<ShieldCheck key="d" className="h-7 w-7" />, 'Device Protection', '& Recovery'],
  [<FileText key="e" className="h-7 w-7" />, 'Electronic Receipts', '& Ownership'],
];

const CHECKLIST = ['Store & Backup Files', 'Register Devices', 'Add Receipts (Paper or e-Receipt)', 'Report & Recover Lost Devices', 'Manage from Anywhere'];

const FEATURES: [ReactNode, string, string][] = [
  [<Folder key="a" className="h-8 w-8 text-teal-500" />, 'Secure Vault', 'Store and protect your photos, documents, and important files.'],
  [<CloudUpload key="b" className="h-8 w-8 text-emerald-500" />, 'Automatic Backup', 'Keep your data safe with scheduled and real-time backups.'],
  [<Link2 key="c" className="h-8 w-8 text-blue-500" />, 'Secure Sharing', 'Share files through encrypted, time-limited links.'],
  [<MonitorSmartphone key="d" className="h-8 w-8 text-teal-600" />, 'Device Management', 'Register, monitor, and manage your phones, tablets, and computers.'],
  [<FileText key="e" className="h-8 w-8 text-indigo-500" />, 'Electronic Receipts', 'Add paper or electronic receipts to prove device ownership.'],
  [<ShieldCheck key="f" className="h-8 w-8 text-emerald-500" />, 'Recovery & Protection', 'Report, locate, lock, and recover lost or stolen devices.'],
];

const STEPS: [ReactNode, string, string, string][] = [
  [<UserPlus key="1" className="h-7 w-7 text-blue-500" />, '1. Create an Account', 'Sign up and start your free trial.', 'bg-blue-50'],
  [<MonitorSmartphone key="2" className="h-7 w-7 text-teal-600" />, '2. Register & Sync', 'Add your devices and upload important files.', 'bg-emerald-50'],
  [<ShieldCheck key="3" className="h-7 w-7 text-teal-500" />, '3. Protect & Manage', 'Store receipts, monitor devices, and set controls.', 'bg-cyan-50'],
  [<RefreshCw key="4" className="h-7 w-7 text-indigo-500" />, '4. Recover if Needed', 'Report, locate, and recover lost devices.', 'bg-indigo-50'],
];

const HUB_POINTS = ['Cloud Storage & Backup', 'Device Registration & Monitoring', 'Electronic Receipts & Ownership', 'Theft Reporting & Recovery'];

const COMPLIANCE: [ReactNode, string][] = [
  [<Lock key="1" className="h-6 w-6" />, 'End-to-End Encryption'],
  [<Fingerprint key="2" className="h-6 w-6" />, 'Zero-Knowledge Architecture'],
  [<ShieldCheck key="3" className="h-6 w-6" />, 'Multi-Factor Authentication'],
  [<Layers key="4" className="h-6 w-6" />, 'Access Controls & Audit Logs'],
  [<FileCheck2 key="5" className="h-6 w-6" />, 'GDPR / CCPA Compliant'],
  [<HeartPulse key="6" className="h-6 w-6" />, 'HIPAA Ready'],
  [<ShieldCheck key="7" className="h-6 w-6" />, 'SOC 2 Aligned'],
];

// Plan numbers come from the catalog the billing page and entitlements use; only the marketing wording is set here.
const PLAN_COPY: Record<PlanDefinition['id'], {title: string; tagline: string; cta: string; href: string; badge?: string}> = {
  free: {title: 'Free Trial', tagline: 'Limited-time access', cta: 'Start Free Trial', href: '/register', badge: '15-20 Days'},
  basic: {title: 'Basic', tagline: 'For personal protection', cta: 'Get Basic', href: '/register'},
  pro: {title: 'Pro', tagline: 'For advanced users', cta: 'Get Pro', href: '/register'},
  enterprise: {title: 'Enterprise', tagline: 'For organizations & government', cta: 'Contact Sales', href: '/contact-sales'},
};

function planBullets(plan: PlanDefinition): string[] {
  const devices = plan.devices === null ? 'Unlimited devices' : plan.devices === 1 ? '1 registered device' : `Up to ${plan.devices} devices`;
  const cases = plan.recoveryCases === null ? 'Unlimited recovery cases' : `${plan.recoveryCases} recovery ${plan.recoveryCases === 1 ? 'case' : 'cases'}`;
  const support = plan.prioritySupport === '24/7' ? '24/7 support' : plan.prioritySupport ? `${plan.prioritySupport} support` : null;
  return [
    `${plan.storageGb} GB secure storage`,
    devices,
    cases,
    `${plan.evidenceExport} evidence export`,
    ...(support ? [support] : ['Access to core features']),
    ...(plan.id === 'pro' ? ['Team members (up to 5)'] : []),
    ...(plan.id === 'enterprise' ? ['Team members & API access', 'Compliance dashboard'] : []),
  ];
}

function PricingCard({plan}: {plan: PlanDefinition}) {
  const copy = PLAN_COPY[plan.id];
  const popular = Boolean(plan.isPopular);
  const price = plan.monthlyUsd === 0 ? '$0' : `$${plan.monthlyUsd.toFixed(2)}`;
  return (
    <div
      className={`relative flex flex-col rounded-2xl border p-6 text-slate-900 backdrop-blur ${
        popular ? 'border-2 border-teal-300 bg-gradient-to-b from-teal-50 to-white shadow-[0_10px_40px_rgba(25,227,177,0.25)]' : 'border-slate-200 bg-white/80 shadow-sm'
      }`}>
      {popular ? (
        <span className="absolute -top-px right-4 rounded-b-lg bg-gradient-to-r from-[#10e0b0] to-[#0fb5a3] px-3 py-1 text-xs font-bold text-white">Most Popular</span>
      ) : null}
      {copy.badge ? <span className="absolute right-4 top-5 rounded-md bg-teal-500 px-2.5 py-1 text-xs font-bold text-white">{copy.badge}</span> : null}
      <h3 className="text-lg font-bold">{copy.title}</h3>
      <div className="mt-1 text-4xl font-extrabold tracking-tight">
        {price}
        {plan.monthlyUsd > 0 ? <span className="ml-1 text-base font-semibold text-slate-600">/mo</span> : null}
      </div>
      <p className="mt-1 text-sm text-slate-600">{copy.tagline}</p>
      <ul className="mt-5 flex-1 space-y-2.5 text-sm text-slate-800">
        {planBullets(plan).map(item => (
          <li key={item} className="flex items-start gap-2.5">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" strokeWidth={3} />
            {item}
          </li>
        ))}
      </ul>
      <Link
        href={copy.href}
        className={`mt-6 inline-flex w-full items-center justify-center rounded-full px-5 py-2.5 text-sm font-bold transition ${
          popular ? 'bg-gradient-to-r from-[#0f766e] to-[#0b5d63] text-white shadow-lg hover:brightness-110' : 'border border-slate-200 bg-white text-slate-900 shadow-sm hover:bg-slate-50'
        }`}>
        {copy.cta}
      </Link>
    </div>
  );
}

export default function LandingPage() {
  return (
    <div id="top" className="min-h-screen bg-[#f6f8fd] text-slate-900">
      {/* Hero */}
      <header className="relative flex min-h-[min(100vh,760px)] flex-col bg-[#040a2e] text-white" style={HERO_BG}>
        <SiteNav />

        <div className="relative mx-auto grid w-full max-w-[1440px] flex-1 items-center gap-6 px-6 pb-10 pt-4 lg:grid-cols-[1fr_1.05fr] lg:px-12">
          <div className="relative z-10">
            <span className="inline-flex items-center gap-2 rounded-full border border-violet-400/60 bg-violet-500/15 px-4 py-1.5 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-violet-200" /> Secure • Private • Always Available
            </span>
            <h1 className="mt-5 text-4xl font-extrabold leading-[1.1] tracking-tight sm:text-5xl xl:text-[44px]">
              Your Files. Your Devices.
              <br />
              <span className="bg-gradient-to-r from-[#19e3b1] to-[#35c4ff] bg-clip-text text-transparent">Your Control. Always Secure.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-white/90 sm:text-lg">
              iSaveCloud is your secure <span style={{color: TEAL}}>digital protection platform</span> for storing files, managing devices, verifying ownership, and preserving important documents — all with enterprise-grade security.
            </p>
            <div className="mt-7 flex flex-wrap gap-4">
              <Link href="/register" className={`${BTN} ${BTN_GRADIENT}`}>Get Started Free <ArrowRight className="h-4 w-4" /></Link>
              <a href="#how-it-works" className={`${BTN} ${BTN_GHOST}`}>See How It Works <ChevronRight className="h-4 w-4" /></a>
            </div>
            <ul className="mt-8 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              {HERO_POINTS.map(([icon, title, sub]) => (
                <li key={title} className="flex items-center gap-2.5">
                  <span className="text-sky-300">{icon}</span>
                  <span className="text-xs font-semibold leading-tight">
                    {title}
                    <span className="block font-normal text-white/75">{sub}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/landing-hero-art.png"
              alt="Cloud, laptop, phone and tablet protected by iSaveCloud"
              className="w-full select-none"
              style={{maskImage: 'radial-gradient(ellipse 53% 56% at 54% 50%, #000 62%, transparent 100%)', WebkitMaskImage: 'radial-gradient(ellipse 53% 56% at 54% 50%, #000 62%, transparent 100%)'}}
              draggable={false}
            />
            <div className="absolute right-[1%] top-[3%] hidden w-[36%] min-w-[230px] rounded-xl border border-violet-300/30 bg-[#0b1550]/85 p-4 shadow-[0_0_30px_rgba(110,80,255,0.35)] backdrop-blur md:block">
              <ul className="space-y-2.5 text-[12.5px] font-medium">
                {CHECKLIST.map(item => (
                  <li key={item} className="flex items-center gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={{background: TEAL}}>
                      <Check className="h-3 w-3 text-[#03122e]" strokeWidth={3.5} />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </header>

      {/* Platform + how it works */}
      <main className="bg-gradient-to-b from-[#f7f9fe] via-[#f5f8fe] to-[#f3f0fe]">
        <section id="features" className="mx-auto max-w-[1440px] px-6 pb-8 pt-12 lg:px-12">
          <h2 className="text-center text-3xl font-extrabold tracking-tight sm:text-4xl">
            A Complete <span className="bg-gradient-to-r from-[#14b8c4] to-[#16a34a] bg-clip-text text-transparent">Digital Asset Protection</span> Platform
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-center text-base text-slate-600">
            More than cloud storage — iSaveCloud helps you store, protect, manage, and recover what matters most.
          </p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {FEATURES.map(([icon, title, text]) => (
              <article key={title} className="rounded-2xl border border-white bg-gradient-to-br from-white to-[#eef3fb] p-5 shadow-[0_6px_24px_rgba(30,60,120,0.08)]">
                {icon}
                <h3 className="mt-4 text-[17px] font-bold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">{text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="mx-auto grid max-w-[1440px] items-center gap-8 px-6 pb-12 pt-6 lg:grid-cols-[1fr_1.05fr] lg:px-12">
          <div id="how-it-works">
            <h2 className="text-2xl font-extrabold sm:text-3xl">
              How <span className="bg-gradient-to-r from-[#14b8c4] to-[#2563eb] bg-clip-text text-transparent">iSaveCloud</span> Works
            </h2>
            <p className="mt-2 text-sm text-slate-600">Get started in minutes and keep your digital life protected.</p>
            <ol className="mt-6 grid grid-cols-2 gap-6 sm:grid-cols-4">
              {STEPS.map(([icon, title, text, tint], index) => (
                <li key={title} className="relative text-center">
                  <span className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-white shadow-md ${tint}`}>{icon}</span>
                  <h3 className="mt-3 text-sm font-bold">{title}</h3>
                  <p className="mt-1 text-xs leading-snug text-slate-600">{text}</p>
                  {index < STEPS.length - 1 ? <ArrowRight className="absolute -right-4 top-5 hidden h-4 w-4 text-slate-400 sm:block" aria-hidden="true" /> : null}
                </li>
              ))}
            </ol>
          </div>

          <div id="hub" className="relative overflow-hidden rounded-3xl bg-[#0a2a5e] text-white shadow-[0_12px_40px_rgba(30,40,120,0.35)]" style={{backgroundImage: 'url(/landing-hub-card.png)', backgroundSize: 'cover', backgroundPosition: 'right center'}}>
            <div className="relative z-10 max-w-[62%] p-7 sm:p-9">
              <h2 className="text-3xl font-extrabold leading-tight sm:text-4xl">
                Your Digital
                <br />
                <span style={{color: TEAL}}>Protection Hub</span>
              </h2>
              <ul className="mt-5 space-y-2.5 text-sm font-medium sm:text-[15px]">
                {HUB_POINTS.map(item => (
                  <li key={item} className="flex items-center gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={{background: TEAL}}>
                      <Check className="h-3 w-3 text-[#03122e]" strokeWidth={3.5} />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="mx-auto max-w-[1440px] px-6 pb-8 pt-6 lg:px-12">
          <h2 className="text-center text-3xl font-extrabold tracking-tight sm:text-4xl">Simple, Transparent Pricing</h2>
          <p className="mt-2 text-center text-sm text-slate-600 sm:text-base">Start with a free trial. Upgrade anytime for more storage, devices, and advanced protection.</p>
          <div className="mx-auto mt-7 grid max-w-6xl gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {Object.values(PLAN_CATALOG).map(plan => (
              <PricingCard key={plan.id} plan={plan} />
            ))}
          </div>
        </section>

        {/* Security strip */}
        <section id="security" className="mx-auto max-w-[1440px] px-6 pb-8 lg:px-12">
          <div className="grid items-center gap-5 rounded-3xl border border-white bg-white/70 px-6 py-5 shadow-[0_6px_28px_rgba(60,60,160,0.12)] backdrop-blur lg:grid-cols-[minmax(260px,1.3fr)_repeat(7,1fr)]">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-12 w-12 shrink-0 text-indigo-500" strokeWidth={1.5} />
              <div>
                <h2 className="text-lg font-extrabold leading-tight">Enterprise-Grade Security &amp; Compliance</h2>
                <p className="mt-1 text-xs text-slate-600">Your data is encrypted, private, and compliant with global standards.</p>
              </div>
            </div>
            {COMPLIANCE.map(([icon, label]) => (
              <div key={label} className="flex flex-col items-center gap-1.5 border-slate-200 text-center text-xs font-semibold text-slate-700 lg:border-l">
                <span className="text-indigo-500">{icon}</span>
                {label}
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Closing call to action */}
      <section className="relative overflow-hidden bg-[#04072d] text-white" style={{backgroundImage: 'url(/landing-cta-bg.png)', backgroundSize: '100% 100%'}}>
        <div className="relative z-10 mx-auto max-w-3xl px-6 py-12 text-center">
          <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Protect What Matters Most</h2>
          <p className="mt-3 text-base text-white/90 sm:text-lg">Store, manage, and recover your digital assets with iSaveCloud.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-4">
            <Link href="/register" className={`${BTN} ${BTN_GRADIENT}`}>Get Started Free <ArrowRight className="h-4 w-4" /></Link>
            <a href="#pricing" className={`${BTN} ${BTN_GHOST}`}>View Pricing</a>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
