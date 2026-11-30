import type {Metadata} from 'next';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {ArrowLeft, ArrowRight, Check, Lock} from 'lucide-react';
import {FEATURE_AREAS, getFeatureArea} from '@/lib/feature-areas';
import {BTN, BTN_GHOST, BTN_GRADIENT, GetStartedBanner, SiteFooter, SiteHeader} from '@/components/landing/site-chrome';

import {CloudStorageView} from './cloud-storage-view';

type Props = {params: Promise<{slug: string}>};

export const dynamicParams = false;
export function generateStaticParams() {
  return FEATURE_AREAS.map(area => ({slug: area.slug}));
}

export async function generateMetadata({params}: Props): Promise<Metadata> {
  const area = getFeatureArea((await params).slug);
  return area ? {title: `${area.title} | iSaveCloud`, description: area.intro} : {};
}

export default async function FeatureAreaPage({params}: Props) {
  const area = getFeatureArea((await params).slug);
  if (!area) notFound();
  if (area.slug === 'cloud-storage') return <CloudStorageView />;
  const Icon = area.icon;
  const others = FEATURE_AREAS.filter(item => item.slug !== area.slug);

  return (
    <div className="min-h-screen bg-[#f6f8fd] text-slate-900">
      <SiteHeader>
        <div className="mx-auto grid max-w-[1440px] items-center gap-8 px-6 pb-14 pt-6 lg:grid-cols-[1.2fr_1fr] lg:px-12">
          <div>
            <Link href="/features" className="inline-flex items-center gap-1.5 text-sm font-semibold text-white/80 hover:text-white">
              <ArrowLeft className="h-4 w-4" /> All features
            </Link>
            <p className="mt-5 text-sm font-bold uppercase tracking-widest text-[#19e3b1]">{area.title}</p>
            <h1 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">{area.headline}</h1>
            <p className="mt-5 max-w-xl text-base text-white/90 sm:text-lg">{area.intro}</p>
            <div className="mt-7 flex flex-wrap gap-4">
              <Link href="/register" className={`${BTN} ${BTN_GRADIENT}`}>{area.cta} <ArrowRight className="h-4 w-4" /></Link>
              <Link href="/#pricing" className={`${BTN} ${BTN_GHOST}`}>View Pricing</Link>
            </div>
          </div>

          {/* Illustration: the product area as a layered glass card, matching the landing page artwork. */}
          <div className="relative mx-auto w-full max-w-md" aria-hidden="true">
            <div className={`absolute -inset-6 rounded-[2.5rem] bg-gradient-to-br ${area.accent} opacity-30 blur-3xl`} />
            <div className="relative rounded-3xl border border-white/20 bg-white/10 p-8 shadow-[0_0_60px_rgba(110,80,255,0.35)] backdrop-blur">
              <span className={`flex h-24 w-24 items-center justify-center rounded-2xl bg-gradient-to-br ${area.accent} text-white shadow-lg`}>
                <Icon className="h-12 w-12" strokeWidth={1.5} />
              </span>
              <ul className="mt-6 space-y-3">
                {area.items.slice(0, 3).map(item => (
                  <li key={item.slug} className="flex items-center gap-3 rounded-xl border border-white/15 bg-[#0b1550]/70 px-4 py-3 text-sm font-semibold">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#19e3b1]">
                      <Check className="h-3 w-3 text-[#03122e]" strokeWidth={3.5} />
                    </span>
                    {item.label}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </SiteHeader>

      <main className="mx-auto max-w-[1440px] px-6 py-12 lg:px-12">
        <section className="max-w-4xl space-y-4 text-base leading-relaxed text-slate-700">
          {area.more.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
        </section>

        {area.tracks ? (
          <section className="mt-10" aria-label="Ways to add receipts">
            <h2 className="text-2xl font-extrabold tracking-tight">Two convenient ways to add receipts</h2>
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              {area.tracks.map((track, index) => (
                <div key={track.title} className="rounded-2xl border border-white bg-gradient-to-br from-white to-[#eef3fb] p-5 shadow-[0_6px_24px_rgba(30,60,120,0.08)]">
                  <h3 className="text-lg font-bold">{String.fromCharCode(65 + index)}. {track.title}</h3>
                  <p className="mt-1 text-sm font-semibold text-teal-700">{track.question}</p>
                  <ol className="mt-3 space-y-1.5 text-sm text-slate-700">
                    {track.steps.map((step, stepIndex) => (
                      <li key={step} className="flex gap-2.5">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-100 text-[11px] font-bold text-teal-800">{stepIndex + 1}</span>
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="mt-10" aria-labelledby="included">
          <h2 id="included" className="text-2xl font-extrabold tracking-tight sm:text-3xl">{area.itemsTitle}</h2>
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {area.items.map(item => (
              <article key={item.slug} id={item.slug} className="scroll-mt-24 rounded-2xl border border-white bg-gradient-to-br from-white to-[#eef3fb] p-5 shadow-[0_6px_24px_rgba(30,60,120,0.08)] target:ring-2 target:ring-teal-400">
                <h3 className="flex items-center gap-2 text-lg font-bold">
                  <Check className="h-5 w-5 text-emerald-500" strokeWidth={3} /> {item.label}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">{item.summary}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="mt-10 rounded-2xl border border-slate-200 bg-white/80 p-6" aria-labelledby="benefits">
          <h2 id="benefits" className="text-2xl font-extrabold tracking-tight">Why choose iSaveCloud?</h2>
          <div className="mt-3 max-w-4xl space-y-3 text-base leading-relaxed text-slate-700">
            {area.why.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
          </div>
          <p className="mt-4 text-lg font-extrabold text-teal-700">{area.closing}</p>
        </section>

        <p className="mt-10 flex items-start gap-2 rounded-xl border border-indigo-100 bg-indigo-50/70 p-4 text-sm text-slate-700">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
          This page explains what iSaveCloud offers. Using these features, including locating, locking or recovering a device, requires you to sign in, use an authorised device, and have a plan that includes them.
        </p>

        <section className="mt-14" aria-labelledby="more">
          <h2 id="more" className="text-2xl font-extrabold tracking-tight">Explore more</h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {others.map(other => {
              const OtherIcon = other.icon;
              return (
                <Link key={other.slug} href={other.href} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm font-semibold transition hover:border-teal-300 hover:shadow">
                  <OtherIcon className="h-5 w-5 shrink-0 text-teal-500" strokeWidth={1.8} />
                  {other.title}
                </Link>
              );
            })}
          </div>
        </section>
      </main>

      <GetStartedBanner title={area.closing} text="Create your free iSaveCloud account today." cta={area.cta} />
      <SiteFooter />
    </div>
  );
}
