import type {Metadata} from 'next';
import Link from 'next/link';
import {ArrowRight, Check} from 'lucide-react';
import {FEATURE_AREAS, FEATURES_OVERVIEW} from '@/lib/feature-areas';
import {BTN, BTN_GHOST, BTN_GRADIENT, GetStartedBanner, SiteFooter, SiteHeader} from '@/components/landing/site-chrome';

export const metadata: Metadata = {
  title: 'Features | iSaveCloud',
  description: 'Cloud storage, device protection, electronic receipts, recovery, a digital identity vault and security, in one platform.',
};

export default function FeaturesPage() {
  return (
    <div className="min-h-screen bg-[#f6f8fd] text-slate-900">
      <SiteHeader>
        <div className="mx-auto grid max-w-[1440px] items-center gap-6 px-6 pb-6 pt-1 lg:grid-cols-[1.2fr_1fr] lg:px-12">
          <div>
            <h1 className="text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">
              <span className="bg-gradient-to-r from-[#19e3b1] to-[#35c4ff] bg-clip-text text-transparent">{FEATURES_OVERVIEW.headline}</span>
            </h1>
            <div className="mt-3 max-w-2xl space-y-2 text-sm text-white/90 sm:text-base">
              {FEATURES_OVERVIEW.intro.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
            </div>
            <p className="mt-3 text-base font-bold text-[#19e3b1]">{FEATURES_OVERVIEW.tagline}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link href="/register" className={`${BTN} ${BTN_GRADIENT}`}>{FEATURES_OVERVIEW.cta} <ArrowRight className="h-4 w-4" /></Link>
              <Link href="/#pricing" className={`${BTN} ${BTN_GHOST}`}>View Pricing</Link>
            </div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/features-hero-art.png" alt="A laptop showing a locked folder, surrounded by a shield, a cloud upload, a backup drive and an alert" className="mx-auto w-full max-w-md rounded-3xl border border-white/20 shadow-[0_0_60px_rgba(110,80,255,0.35)]" />
        </div>
      </SiteHeader>

      <main className="mx-auto max-w-[1440px] px-6 py-6 lg:px-12">
        <h2 className="text-center text-2xl font-extrabold tracking-tight sm:text-3xl">
          Features <span className="bg-gradient-to-r from-[#14b8c4] to-[#2563eb] bg-clip-text text-transparent">Overview</span>
        </h2>
        <p className="mx-auto mt-1.5 max-w-2xl text-center text-sm text-slate-700">
          Everything you need to store, protect, manage, and recover your digital assets — all in one place.
        </p>
        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {FEATURE_AREAS.map(area => (
            <article key={area.slug} id={area.slug} className="flex gap-4 rounded-2xl border border-white bg-gradient-to-br from-white to-[#f1f5fc] p-3 shadow-[0_6px_24px_rgba(30,60,120,0.10)] sm:gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={area.image} alt="" className="h-24 w-24 shrink-0 self-center object-contain mix-blend-multiply sm:h-28 sm:w-28" style={{maskImage: 'radial-gradient(closest-side, #000 72%, transparent 100%)', WebkitMaskImage: 'radial-gradient(closest-side, #000 72%, transparent 100%)'}} loading="lazy" />
              <div className="flex min-w-0 flex-1 flex-col">
                <h3 className="text-xl font-extrabold">{area.title}</h3>
                <p className="mt-1 text-sm leading-snug text-slate-700">{area.overviewDescription}</p>
                <ul className="mt-2 flex-1 space-y-1 text-[13px] text-slate-800">
                  {area.overviewBullets.map(item => (
                    <li key={item} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full bg-emerald-500 p-0.5 text-white" strokeWidth={4} />
                      {item}
                    </li>
                  ))}
                </ul>
                <Link href={area.href} className="mt-2 inline-flex items-center gap-1.5 self-end rounded-full border border-teal-300 bg-white px-4 py-1.5 text-xs font-bold text-teal-800 transition hover:bg-teal-50">
                  Learn More <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </article>
          ))}
        </div>
        <section className="mt-8" aria-labelledby="why-together">
          <h2 id="why-together" className="text-center text-2xl font-extrabold tracking-tight">{FEATURES_OVERVIEW.whyTitle}</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES_OVERVIEW.why.map(item => (
              <div key={item.title} className="rounded-xl border border-slate-200 bg-white/80 p-4">
                <h3 className="flex items-center gap-2 text-base font-bold">
                  <Check className="h-4 w-4 shrink-0 text-emerald-500" strokeWidth={3} /> {item.title}
                </h3>
                <p className="mt-1 text-sm text-slate-700">{item.text}</p>
              </div>
            ))}
          </div>
          <div className="mx-auto mt-6 max-w-3xl text-center">
            <h3 className="text-xl font-extrabold">{FEATURES_OVERVIEW.closingTitle}</h3>
            <p className="mt-2 text-sm text-slate-700">{FEATURES_OVERVIEW.closing}</p>
            <p className="mt-2 text-base font-bold text-teal-700">{FEATURES_OVERVIEW.closingLine}</p>
          </div>
        </section>
        <p className="mx-auto mt-6 max-w-3xl text-center text-xs text-slate-600">
          These pages describe what iSaveCloud offers. Actions such as locating, locking or recovering a device happen after you sign in, on a device you have authorised, and depend on your plan.
        </p>
      </main>

      <GetStartedBanner />
      <SiteFooter />
    </div>
  );
}
