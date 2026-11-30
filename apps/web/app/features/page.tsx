import type {Metadata} from 'next';
import Link from 'next/link';
import {ArrowRight, Check, ChevronRight, Cloud, LayoutGrid, Lock, RefreshCw, ShieldCheck} from 'lucide-react';
import {Brand, SiteNav} from '@/components/landing/site-nav';
import {FEATURE_AREAS, FEATURES_OVERVIEW} from '@/lib/feature-areas';

export const metadata: Metadata = {
  title: 'Features | iSaveCloud',
  description: 'Cloud storage, device protection, electronic receipts, recovery, a digital identity vault and security, in one platform.',
};

const BTN = 'inline-flex items-center justify-center gap-2 rounded-full px-5 py-2 text-sm font-bold transition';

const STRIP = [
  {label: 'Store', icon: Cloud},
  {label: 'Protect', icon: ShieldCheck},
  {label: 'Manage', icon: LayoutGrid},
  {label: 'Recover', icon: RefreshCw},
];

const STEPS = [
  {title: 'Add Your Assets', text: 'Upload files, register devices and add your purchase receipts.'},
  {title: 'Connect & Organize', text: 'Link receipts and documents to devices and keep records in one place.'},
  {title: 'Protect & Recover', text: 'Use security controls, and recovery cases and evidence if something goes missing.'},
];

// Main Features landing page: a one-screen overview that leads into the six individual feature pages
// (Cloud Storage lives at /features/cloud-storage like the other five).
export default function FeaturesPage() {
  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-b from-white via-[#eefaf8] to-[#f6fbfb] text-slate-900 lg:h-screen lg:overflow-hidden">
      <header className="border-b border-slate-200/70 bg-white/90">
        <SiteNav light />
      </header>

      <main className="mx-auto w-full max-w-[1440px] px-6 pb-1 pt-0 lg:px-12">
        {/* Hero */}
        <section className="grid items-center gap-4 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-600/40 bg-white px-3 py-1 text-xs font-bold uppercase tracking-wide text-teal-800"><LayoutGrid className="h-3.5 w-3.5" /> Features</span>
            <h1 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight text-[#06233f] sm:text-[34px]">
              Everything You Need to <span className="text-teal-600">Store, Protect,</span>
              <br />
              <span className="text-teal-600">Manage, and Recover</span> What Matters.
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-700 lg:[@media(max-height:820px)]:hidden">{FEATURES_OVERVIEW.intro[0]}</p>
            <p className="mt-1 text-sm font-bold text-teal-700 lg:[@media(max-height:820px)]:hidden">{FEATURES_OVERVIEW.tagline}</p>
            <div className="mt-2 flex flex-wrap gap-3">
              <Link href="/register" className={`${BTN} bg-teal-700 text-white shadow hover:bg-teal-800`}>{FEATURES_OVERVIEW.cta} <ArrowRight className="h-4 w-4" /></Link>
              <a href="#area-features" className={`${BTN} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}>Explore All Features</a>
            </div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/features-hero-cutout.png" alt="A laptop with a locked folder, a shield, a cloud upload and a backup drive" className="mx-auto max-h-[235px] w-auto max-w-full lg:[@media(max-height:860px)]:max-h-[170px]" />
        </section>

        {/* Highlight strip */}
        <ul className="mt-1 grid grid-cols-2 divide-slate-200 rounded-xl border border-slate-200 bg-white/70 py-1.5 md:grid-cols-4 md:divide-x lg:[@media(max-height:860px)]:hidden">
          {STRIP.map(item => (
            <li key={item.label} className="flex items-center justify-center gap-3 px-3 py-0.5 text-sm font-semibold">
              <item.icon className="h-7 w-7 text-teal-500" strokeWidth={1.6} /> {item.label}
            </li>
          ))}
        </ul>

        {/* The six feature areas, each leading to its own page */}
        <section id="area-features" className="mt-2 scroll-mt-6">
          <h2 className="text-center text-xl font-extrabold tracking-tight text-[#06233f]">One Platform. <span className="text-teal-600">Six Essential Capabilities</span></h2>
          <p className="mx-auto mt-0.5 max-w-2xl text-center text-xs text-slate-600 lg:[@media(max-height:860px)]:hidden">Choose a feature to see what it does and how it protects your digital assets.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {FEATURE_AREAS.map(area => {
              const Icon = area.icon;
              return (
                <Link key={area.slug} href={area.href} className="group flex flex-col rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm transition hover:border-teal-300 hover:shadow-md">
                  <span className={`mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${area.accent} text-white shadow lg:[@media(max-height:760px)]:h-8 lg:[@media(max-height:760px)]:w-8`}><Icon className="h-5 w-5" strokeWidth={1.7} /></span>
                  <h3 className="mt-1 text-sm font-bold">{area.title}</h3>
                  <p className="mt-1 line-clamp-3 text-[11px] leading-snug text-slate-600 lg:[@media(max-height:760px)]:hidden">{area.overviewDescription}</p>
                  <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 group-hover:underline">Learn more <ArrowRight className="h-3 w-3" /></span>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Why bring everything together */}
        <section className="mt-2 grid items-center gap-4 rounded-2xl bg-[#e4f6f2] py-2 pl-5 pr-3 lg:grid-cols-[minmax(300px,370px)_1fr]">
          <div className="self-center">
            <h2 className="text-lg font-extrabold leading-tight tracking-tight text-[#06233f]">Why Bring Everything <span className="text-teal-600">Together?</span></h2>
            <p className="mt-1 line-clamp-4 text-[11px] leading-snug text-slate-700">{FEATURES_OVERVIEW.intro[1]}</p>
            <p className="mt-1.5 text-[11px] font-semibold leading-tight text-teal-700">{FEATURES_OVERVIEW.closingLine}</p>
          </div>
          <ul className="grid grid-cols-2 gap-2 lg:grid-cols-3" aria-label={FEATURES_OVERVIEW.whyTitle}>
            {FEATURES_OVERVIEW.why.map(item => (
              <li key={item.title} className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
                <b className="flex items-center gap-1.5 text-[11px]"><Check className="h-3.5 w-3.5 shrink-0 rounded-full bg-emerald-500 p-0.5 text-white" strokeWidth={4} />{item.title}</b>
                <span className="mt-0.5 line-clamp-2 block text-[10px] leading-snug text-slate-600">{item.text}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* How it works */}
        <section className="mt-2">
          <h2 className="text-center text-xl font-extrabold tracking-tight text-[#06233f]">How <span className="text-teal-600">iSaveCloud</span> Works</h2>
          <ol className="mt-2 grid gap-3 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="relative flex items-center gap-3 md:justify-center">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-teal-200 bg-white text-lg font-extrabold text-teal-600 shadow-sm">{index + 1}</span>
                <span className="max-w-[320px] leading-tight">
                  <b className="block text-sm">{step.title}</b>
                  <span className="text-xs text-slate-600">{step.text}</span>
                </span>
                {index < STEPS.length - 1 ? <ChevronRight className="absolute right-0 hidden h-5 w-5 text-slate-400 md:block" aria-hidden="true" /> : null}
              </li>
            ))}
          </ol>
        </section>

        <p className="mx-auto mt-1 max-w-4xl text-center text-[10px] text-slate-500 lg:[@media(max-height:960px)]:hidden">
          These pages describe what iSaveCloud offers. Using these features happens after you sign in, on an authorised device, and depends on your plan.
        </p>
      </main>

      {/* Banner */}
      <section className="mx-auto mb-2 mt-2 w-full max-w-[1440px] px-6 lg:px-12">
        <div className="flex flex-col items-center gap-3 rounded-xl bg-gradient-to-r from-[#0b3a5c] via-[#0a6a78] to-[#0b8d86] px-4 py-1 text-white md:flex-row md:gap-4">
          <span className="flex h-6 w-9 shrink-0 items-center justify-center rounded-full bg-[#19e3b1]/90 text-[#03122e]"><Lock className="h-4 w-4" /></span>
          <h2 className="whitespace-nowrap text-base font-extrabold md:border-l md:border-white/30 md:pl-4">{FEATURES_OVERVIEW.closingTitle}</h2>
          <p className="flex-1 text-xs text-white/90 md:border-l md:border-white/30 md:pl-4">Bring your files, devices and records together with iSaveCloud.</p>
          <Link href="/register" className={`${BTN} !px-4 !py-1 !text-xs bg-[#19e3b1] text-[#03122e] hover:brightness-110`}>{FEATURES_OVERVIEW.cta} <ArrowRight className="h-4 w-4" /></Link>
        </div>
      </section>

      <footer className="mt-auto px-6 py-1.5 text-xs text-slate-700 lg:px-12">
        <div className="mx-auto flex max-w-[1440px] items-center justify-center gap-6">
          <Brand light small />
          <span className="h-4 w-px bg-slate-300" />
          {[['Support', '/support'], ['Privacy', '/privacy'], ['Terms', '/terms']].map(([label, href]) => (
            <Link key={label} href={href} className="font-semibold hover:text-teal-700">{label}</Link>
          ))}
        </div>
      </footer>
    </div>
  );
}
