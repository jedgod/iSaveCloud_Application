import Link from 'next/link';
import type {ReactNode} from 'react';
import {ArrowRight} from 'lucide-react';
import {SiteNav} from './site-nav';

export const HERO_BG = {
  backgroundImage: 'radial-gradient(900px 420px at 0% 100%, rgba(66,36,170,0.55), transparent 60%), linear-gradient(180deg,#030b2c 0%,#050d33 70%,#0b0a45 100%)',
};
export const BTN = 'inline-flex items-center justify-center gap-2 rounded-full px-7 py-3 text-sm font-semibold transition';
export const BTN_GRADIENT = 'bg-gradient-to-r from-[#10e0b0] to-[#0fb5a3] text-[#03122e] shadow-[0_0_24px_rgba(25,227,177,0.35)] hover:brightness-110';
export const BTN_GHOST = 'border border-white/40 bg-white/5 text-white hover:bg-white/10';

/** Dark page header: navigation plus whatever hero content the page passes in. */
export function SiteHeader({children}: {children?: ReactNode}) {
  return (
    <header className="relative bg-[#040a2e] text-white" style={HERO_BG}>
      <SiteNav />
      {children}
    </header>
  );
}

export function GetStartedBanner({title = 'Protect What Matters Most', text = 'Store, manage, and recover your digital assets with iSaveCloud.', cta = 'Get Started Free'}: {title?: string; text?: string; cta?: string}) {
  return (
    <section className="relative overflow-hidden bg-[#04072d] text-white" style={{backgroundImage: 'url(/landing-cta-bg.png)', backgroundSize: '100% 100%'}}>
      <div className="relative z-10 mx-auto max-w-3xl px-6 py-8 text-center">
        <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h2>
        <p className="mt-3 text-base text-white/90 sm:text-lg">{text}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-4">
          <Link href="/register" className={`${BTN} ${BTN_GRADIENT}`}>{cta} <ArrowRight className="h-4 w-4" /></Link>
          <Link href="/#pricing" className={`${BTN} ${BTN_GHOST}`}>View Pricing</Link>
        </div>
      </div>
    </section>
  );
}

export function SiteFooter() {
  return (
    <footer className="bg-[#04072d] px-6 py-6 text-sm text-white/70 lg:px-12">
      <div className="mx-auto flex max-w-[1440px] flex-col items-center justify-between gap-3 md:flex-row">
        <span>© 2026 iSaveCloud. All rights reserved.</span>
        <div className="flex gap-6">
          <Link href="/privacy" className="hover:text-white">Privacy</Link>
          <Link href="/terms" className="hover:text-white">Terms</Link>
          <Link href="/support" className="hover:text-white">Support</Link>
        </div>
      </div>
    </footer>
  );
}
