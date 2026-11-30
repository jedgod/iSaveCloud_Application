'use client';

import Link from 'next/link';
import {useCallback, useEffect, useRef, useState} from 'react';
import {usePathname} from 'next/navigation';
import {ArrowRight, ChevronDown, LayoutGrid, Menu, X} from 'lucide-react';
import {FEATURE_AREAS} from '@/lib/feature-areas';

const TEAL = '#19e3b1';

export function Brand({light, small}: {light?: boolean; small?: boolean}) {
  return (
    <Link href="/" className="flex items-center gap-2.5" aria-label="iSaveCloud home">
      <svg width="46" height="38" viewBox="0 0 46 38" aria-hidden="true" className={small ? 'h-5 w-6 shrink-0' : 'h-8 w-10 shrink-0 sm:h-[38px] sm:w-[46px]'}>
        <defs>
          <linearGradient id="brandCloud" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#19e3b1" />
            <stop offset="1" stopColor="#1571e8" />
          </linearGradient>
        </defs>
        <path d="M12 34a9 9 0 0 1-1.6-17.8A11 11 0 0 1 31.6 12 10 10 0 0 1 35 34Z" fill="url(#brandCloud)" />
        <rect x="17" y="17" width="12" height="10" rx="2" fill="#06163a" />
        <path d="M19.5 17v-2.5a3.5 3.5 0 0 1 7 0V17" fill="none" stroke="#06163a" strokeWidth="2" />
        <circle cx="23" cy="22" r="1.4" fill="#19e3b1" />
      </svg>
      <span className={`font-bold leading-none tracking-tight ${small ? 'text-lg' : 'text-2xl sm:text-[28px]'} ${light ? 'text-[#06233f]' : 'text-white'}`}>
        iSave<span style={{color: TEAL}}>Cloud</span>
      </span>
    </Link>
  );
}

// Section links use "/#id" so they work from /features pages as well as from the landing page.
const LINKS = [
  {label: 'How It Works', href: '/#how-it-works'},
  {label: 'Security', href: '/#security'},
  {label: 'Pricing', href: '/#pricing'},
  {label: 'About', href: '/#hub'},
];

const navBase = 'flex items-center gap-1 rounded-full px-5 py-2 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#19e3b1]';
const navDark = `${navBase} text-white/90 hover:bg-white/10`;
const navLight = `${navBase} text-slate-800 hover:bg-teal-50`;

function FeatureColumns({onNavigate, compact}: {onNavigate: () => void; compact?: boolean}) {
  return (
    <div className={`grid gap-x-10 gap-y-6 ${compact ? 'sm:grid-cols-2' : 'grid-cols-2'}`}>
      {FEATURE_AREAS.map(area => {
        const Icon = area.icon;
        return (
          <div key={area.slug}>
            <Link href={area.href} onClick={onNavigate} className="group flex items-center gap-2.5 text-[15px] font-bold text-slate-900 hover:text-teal-700">
              <Icon className="h-5 w-5 shrink-0 text-teal-500" strokeWidth={1.8} />
              {area.title}
            </Link>
            <p className="mt-1.5 text-xs text-slate-600">{area.description}</p>
            <ul className="mt-2.5 space-y-1.5">
              {area.items.filter(item => item.key).map(item => (
                <li key={item.slug}>
                  <Link
                    href={`${area.href}#${item.slug}`}
                    onClick={onNavigate}
                    className={`flex items-center gap-2 text-[13.5px] hover:text-teal-700 ${item.key ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${item.key ? 'bg-teal-500' : 'bg-slate-300'}`} aria-hidden="true" />
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function SiteNav({light}: {light?: boolean}) {
  const navLink = light ? navLight : navDark;
  const activeCls = light ? 'bg-teal-100 text-teal-900' : 'bg-white/15 text-white';
  const pathname = usePathname();
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [mobileFeatures, setMobileFeatures] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const open = hover || pinned;

  const closeAll = useCallback(() => {
    setHover(false);
    setPinned(false);
    setMobile(false);
    setMobileFeatures(false);
  }, []);

  // Close when the route changes, on Escape, and on an outside click.
  useEffect(() => closeAll(), [pathname, closeAll]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && closeAll();
    const outside = (event: PointerEvent) => {
      if (wrapper.current && !wrapper.current.contains(event.target as Node)) closeAll();
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', outside);
    };
  }, [closeAll]);

  // Hover opens the menu on pointer devices; a short delay keeps it from flickering while the cursor crosses the gap.
  const enter = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(timer.current);
    setHover(true);
  };
  const leave = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHover(false), 150);
  };

  return (
    <nav ref={wrapper} className={`relative z-30 mx-auto flex w-full max-w-[1440px] items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6 lg:px-12 ${light ? 'py-2' : 'py-4'}`} aria-label="Main">
      <Brand light={light} />

      <div className="hidden items-center gap-1 lg:flex">
        <Link href="/" className={`${navLink} ${pathname === '/' ? activeCls : ''}`}>Home</Link>

        <div className="relative" onPointerEnter={enter} onPointerLeave={leave}>
          <div className={`flex items-center rounded-full transition ${open || pathname.startsWith('/features') ? (light ? 'bg-teal-100 text-teal-900' : 'bg-white/15 text-white') : ''}`}>
            {/* The label goes to the primary Features page; hovering (or the arrow) opens the area menu. */}
            <Link href="/features" onClick={closeAll} className={`${navLink} !pr-1 hover:!bg-transparent`}>Features</Link>
            <button
              type="button"
              className={`${navLink} !pl-1 !pr-3 hover:!bg-transparent`}
              aria-label="Show feature areas"
              aria-haspopup="true"
              aria-expanded={open}
              aria-controls="features-menu"
              onClick={() => setPinned(value => !value)}>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          </div>
          {open ? (
            <div id="features-menu" className="absolute left-1/2 top-full z-40 w-[min(800px,94vw)] -translate-x-1/2 pt-2">
              <div className="grid grid-cols-[170px_1fr] overflow-hidden rounded-2xl border border-indigo-300/30 bg-[#070f45]/95 text-white shadow-[0_24px_70px_rgba(3,6,40,0.7)] backdrop-blur-xl">
                <div className="border-r border-white/10 p-4">
                  <h2 className="text-lg font-extrabold leading-tight">
                    Explore iSaveCloud
                    <span className="block" style={{color: TEAL}}>Features</span>
                  </h2>
                  <p className="mt-2 text-xs leading-snug text-white/75">A complete digital asset protection platform for your files, devices, receipts, and identity.</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/feature-menu-art.png" alt="" className="mt-2 w-24 select-none" style={{maskImage: 'radial-gradient(ellipse 70% 70% at 50% 50%, #000 60%, transparent 100%)', WebkitMaskImage: 'radial-gradient(ellipse 70% 70% at 50% 50%, #000 60%, transparent 100%)'}} draggable={false} />
                </div>
                <div className="p-3">
                  <div className="grid grid-cols-2 gap-x-3">
                    {FEATURE_AREAS.map(area => {
                      const Icon = area.icon;
                      return (
                        <a
                          key={area.slug}
                          href={area.href}
                          className="group flex gap-2.5 border-b border-white/10 px-2 py-2 transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#19e3b1] [&:nth-last-child(-n+2)]:border-b-0">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-teal-300/40 bg-[#0b1d5e] text-[#19e3b1] shadow-[0_0_18px_rgba(25,227,177,0.25)]">
                            <Icon className="h-5 w-5" strokeWidth={1.7} />
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-bold group-hover:text-[#19e3b1]">{area.title}</span>
                            <span className="block text-[11.5px] leading-snug text-white/80">{area.menuDescription}</span>
                            <span className="mt-0.5 block text-[10.5px] text-white/60">{area.chips.join('  ·  ')}</span>
                          </span>
                        </a>
                      );
                    })}
                  </div>
                  <a
                    href="/features"
                    className="mt-2 flex items-center justify-between rounded-full border border-teal-300/50 bg-gradient-to-r from-[#0e6f7a]/70 to-[#12c9a6]/80 px-4 py-1.5 text-sm font-bold transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
                    <span className="flex items-center gap-3"><LayoutGrid className="h-4 w-4" aria-hidden="true" /> Explore All Features</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {LINKS.map(item => (
          <a key={item.label} href={item.href} className={navLink}>{item.label}</a>
        ))}
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <Link href="/login" className={`hidden rounded-full border px-6 py-2 text-sm font-semibold transition sm:inline-block ${light ? 'border-slate-300 text-slate-800 hover:bg-slate-50' : 'border-white/50 text-white hover:bg-white/10'}`}>Sign In</Link>
        <Link href="/register" className="whitespace-nowrap rounded-full bg-gradient-to-r from-[#10e0b0] to-[#0fb5a3] px-4 py-2 sm:px-6 text-sm font-bold text-[#03122e] shadow-[0_0_24px_rgba(25,227,177,0.35)] transition hover:brightness-110">Get Started</Link>
        <button
          type="button"
          className={`rounded-lg border p-2 lg:hidden ${light ? 'border-slate-300 text-slate-800' : 'border-white/30 text-white'}`}
          aria-label={mobile ? 'Close menu' : 'Open menu'}
          aria-expanded={mobile}
          aria-controls="mobile-menu"
          onClick={() => setMobile(value => !value)}>
          {mobile ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobile ? (
        <div id="mobile-menu" className="absolute inset-x-4 top-full z-40 max-h-[80vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xl lg:hidden">
          <Link href="/" onClick={closeAll} className="block rounded-lg px-3 py-2.5 text-sm font-semibold hover:bg-slate-50">Home</Link>
          <button
            type="button"
            className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-semibold hover:bg-slate-50"
            aria-expanded={mobileFeatures}
            onClick={() => setMobileFeatures(value => !value)}>
            Features <ChevronDown className={`h-4 w-4 transition-transform ${mobileFeatures ? 'rotate-180' : ''}`} />
          </button>
          {mobileFeatures ? (
            <div className="px-3 pb-3 pt-2">
              <Link href="/features" onClick={closeAll} className="mb-4 flex items-center gap-2 text-sm font-bold text-teal-700">
                Features overview <ArrowRight className="h-4 w-4" />
              </Link>
              <FeatureColumns onNavigate={closeAll} compact />
              <Link href="/features" onClick={closeAll} className="mt-5 flex items-center gap-2 border-t border-slate-200 pt-3 text-sm font-bold text-teal-700">
                Explore all features <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : null}
          {LINKS.map(item => (
            <a key={item.label} href={item.href} onClick={closeAll} className="block rounded-lg px-3 py-2.5 text-sm font-semibold hover:bg-slate-50">{item.label}</a>
          ))}
          <Link href="/login" onClick={closeAll} className="mt-2 block rounded-lg border border-slate-200 px-3 py-2.5 text-center text-sm font-semibold sm:hidden">Sign In</Link>
        </div>
      ) : null}
    </nav>
  );
}
