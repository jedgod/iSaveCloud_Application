'use client';

import Link from 'next/link';
import {useEffect, useState} from 'react';
import {ArrowRight, Check, X} from 'lucide-react';
import type {FeatureArea} from '@/lib/feature-areas';

/** "Read the full description" button plus a modal with the complete copy for the feature area. */
// Receives plain data only: the icon component can't cross the server/client boundary.
export function FullDescription({area}: {area: Omit<FeatureArea, 'icon'>}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-full px-1 py-1 text-xs font-bold text-teal-700 underline-offset-4 hover:underline"
        aria-haspopup="dialog">
        Read the full description
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#030b2c]/60 p-4 backdrop-blur-sm" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="full-description-title"
            className="relative max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl sm:p-8"
            onClick={event => event.stopPropagation()}>
            <button type="button" onClick={() => setOpen(false)} className="absolute right-4 top-4 rounded-full p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close">
              <X className="h-5 w-5" />
            </button>

            <p className="text-xs font-bold uppercase tracking-widest text-teal-700">{area.title}</p>
            <h2 id="full-description-title" className="mt-1 pr-8 text-2xl font-extrabold tracking-tight text-[#06233f] sm:text-3xl">{area.headline}</h2>

            <div className="mt-4 space-y-3 text-sm leading-relaxed text-slate-700 sm:text-base">
              <p>{area.intro}</p>
              {area.more.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
            </div>

            {area.tracks ? (
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {area.tracks.map((track, index) => (
                  <div key={track.title} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <h3 className="font-bold">{String.fromCharCode(65 + index)}. {track.title}</h3>
                    <p className="mt-0.5 text-sm font-semibold text-teal-700">{track.question}</p>
                    <ul className="mt-2 space-y-1 text-sm text-slate-700">
                      {track.steps.map(step => <li key={step} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" strokeWidth={3} />{step}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            ) : null}

            <h3 className="mt-6 text-lg font-extrabold">{area.itemsTitle}</h3>
            <ul className="mt-2 space-y-2 text-sm text-slate-700 sm:text-base">
              {area.items.map(item => (
                <li key={item.slug} className="flex gap-2">
                  <Check className="mt-1 h-4 w-4 shrink-0 text-emerald-500" strokeWidth={3} />
                  <span><b className="text-slate-900">{item.label}:</b> {item.summary}</span>
                </li>
              ))}
            </ul>

            <h3 className="mt-6 text-lg font-extrabold">Why choose iSaveCloud?</h3>
            <div className="mt-2 space-y-3 text-sm leading-relaxed text-slate-700 sm:text-base">
              {area.why.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
            </div>
            <p className="mt-3 text-lg font-extrabold text-teal-700">{area.closing}</p>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href="/register" className="inline-flex items-center gap-2 rounded-full bg-teal-700 px-6 py-2.5 text-sm font-bold text-white hover:bg-teal-800">
                {area.cta} <ArrowRight className="h-4 w-4" />
              </Link>
              <button type="button" onClick={() => setOpen(false)} className="rounded-full border border-slate-300 px-5 py-2.5 text-sm font-semibold hover:bg-slate-50">Close</button>
            </div>
            <p className="mt-4 text-xs text-slate-500">This describes what iSaveCloud offers. Using these features happens after you sign in, on an authorised device, and depends on your plan.</p>
          </div>
        </div>
      ) : null}
    </>
  );
}
