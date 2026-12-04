import Link from 'next/link';
import {Activity, ArrowRight, BadgeCheck, Briefcase, Check, ChevronRight, Clock, Cloud, Download, EyeOff, FileText, Fingerprint, Flag, Folder, FolderOpen, Image as ImageIcon, KeyRound, Lock, MapPin, ScrollText, Search, Share2, Smartphone, Trash2, Users, Video, type LucideIcon} from 'lucide-react';
import {Brand, SiteNav} from '@/components/landing/site-nav';
import type {FeatureArea} from '@/lib/feature-areas';
import {FullDescription} from './full-description';
import {LANDING_COPY} from '@/lib/feature-landing-copy';

const TEAL_BTN = 'inline-flex items-center justify-center gap-2 rounded-full px-5 py-2 text-sm font-bold transition';

type Tile = {label: string; art?: string; w?: number; icon?: LucideIcon};
const CLOUD_STRIP: Tile[] = [
  {label: 'Secure File Storage', art: '/cs/strip1.png', w: 52},
  {label: 'Automatic Backup', art: '/cs/strip2.png', w: 52},
  {label: 'Multi-Device Access', art: '/cs/strip3.png', w: 60},
  {label: 'Controlled Sharing', art: '/cs/strip4.png', w: 44},
];

type Card = {title: string; text: string; art?: string; icon?: LucideIcon};
const CLOUD_CARDS: Card[] = [
  {title: 'Secure File Storage', text: 'Keep your documents, photos, and videos organized in one place.', art: '/cs/card1.png'},
  {title: 'Automatic Backup', text: 'Set up scheduled or automatic backup for supported files to help keep your data safe.', art: '/cs/card2.png'},
  {title: 'File Synchronization', text: 'Keep your supported files in sync across your devices for a consistent experience.', art: '/cs/card3.png'},
  {title: 'Secure File Sharing', text: 'Share selected files with permissions and expiry where supported.', art: '/cs/card4.png'},
  {title: 'Smart File Organization', text: 'Use folders, categories, and search to quickly find what you need.', art: '/cs/card5.png'},
  {title: 'File Recovery', text: 'Restore eligible deleted files from your account when available.', art: '/cs/card6.png'},
];

const CLOUD_STEPS: Card[] = [
  {title: 'Upload Your Files', text: 'Add your photos, documents, videos, and other important files.', art: '/cs/step1.png'},
  {title: 'Organize & Protect', text: 'Create folders, manage your files, and set up backup and sync options.', art: '/cs/step2.png'},
  {title: 'Access When You Need Them', text: 'View and manage your files from your computer, phone, or tablet.', art: '/cs/step3.png'},
];

/** Crisp, code-drawn version of the My Files window (sample names and numbers only). */
function FilesPreview() {
  const nav = [
    {label: 'My Files', icon: FolderOpen},
    {label: 'Backup', icon: Cloud},
    {label: 'Shared', icon: Share2},
    {label: 'Recent', icon: Clock},
    {label: 'Trash', icon: Trash2},
  ];
  const folders = [['Documents', '24 items'], ['Photos', '1,286 items'], ['Videos', '85 items'], ['Work', '39 items']];
  const rows = [
    {name: 'Project Proposal.pdf', type: 'PDF', when: 'Today, 10:24 AM', icon: FileText, color: 'text-red-500'},
    {name: 'Family Photo.jpg', type: 'Image', when: 'Today, 9:12 AM', icon: ImageIcon, color: 'text-orange-500'},
    {name: 'Product Demo.mp4', type: 'Video', when: 'Yesterday, 4:36 PM', icon: Video, color: 'text-blue-600'},
  ];
  return (
    <div className="grid grid-cols-[88px_1fr] gap-2 text-[10px] leading-tight text-slate-800 lg:grid-cols-[92px_1fr_150px]" aria-hidden="true">
      <div className="rounded-xl bg-[#0b2a3a] p-1.5 text-white shadow-md">
        <p className="mb-1 flex items-center gap-1 text-[10px] font-bold"><Cloud className="h-3.5 w-3.5 text-[#19e3b1]" />iSaveCloud</p>
        {nav.map((item, index) => (
          <p key={item.label} className={`mb-0.5 flex items-center gap-1.5 rounded-md px-1.5 py-1 ${index === 0 ? 'bg-teal-500 font-semibold' : 'text-white/85'}`}><item.icon className="h-3 w-3" />{item.label}</p>
        ))}
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-md">
        <div className="mb-1.5 flex items-center justify-between">
          <b className="text-xs">My Files</b>
          <span className="flex w-28 items-center justify-between rounded-md border border-slate-200 px-1.5 py-0.5 text-slate-400">Search files… <Search className="h-3 w-3" /></span>
        </div>
        <div className="mb-1.5 grid grid-cols-4 gap-1.5">
          {folders.map(([name, count]) => (
            <div key={name} className="flex items-center gap-1 rounded-md border border-slate-100 bg-white p-1 shadow-sm">
              <Folder className="h-5 w-5 shrink-0 fill-amber-300 text-amber-400" />
              <span className="min-w-0"><b className="block truncate">{name}</b><span className="text-[9px] text-slate-500">{count}</span></span>
            </div>
          ))}
        </div>
        <table className="w-full text-left">
          <thead className="text-[9px] text-slate-500"><tr><th className="font-semibold">Name</th><th className="font-semibold">Type</th><th className="font-semibold">Modified</th></tr></thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.name} className="border-t border-slate-100 [&>td]:py-0.5">
                <td><span className="flex items-center gap-1"><row.icon className={`h-3 w-3 ${row.color}`} />{row.name}</span></td>
                <td>{row.type}</td>
                <td>{row.when}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="hidden rounded-xl border border-slate-200 bg-white p-2 shadow-md lg:block">
        <b className="text-[10px]">Storage Usage</b>
        <div className="mt-1 flex justify-between text-[9px] text-slate-500"><span>6.8 GB of 10 GB used</span><span>68%</span></div>
        <div className="mt-0.5 h-1.5 rounded-full bg-slate-200"><div className="h-1.5 w-[68%] rounded-full bg-teal-500" /></div>
        <b className="mt-2 block text-[10px]">Recent Files</b>
        {rows.map(row => <p key={row.name} className="mt-1 flex items-center gap-1"><row.icon className={`h-3 w-3 ${row.color}`} />{row.name}</p>)}
      </div>
    </div>
  );
}

const ICON_RULES: [RegExp, LucideIcon][] = [
  [/lock|lost mode/i, Lock], [/locat/i, MapPin], [/search/i, Search], [/receipt|document|record|paper|purchase/i, FileText],
  [/encrypt|authentication|2fa|access|privacy/i, KeyRound], [/monitor|security/i, Activity], [/log|timeline/i, ScrollText],
  [/contact/i, Users], [/export/i, Download], [/case|management/i, Briefcase], [/report/i, Flag], [/warranty/i, BadgeCheck],
  [/identif|identity/i, Fingerprint], [/regist|device/i, Smartphone], [/sharing|share/i, Share2], [/evidence|vault|storage/i, FolderOpen],
  [/hide|visib/i, EyeOff],
];
const iconFor = (label: string, fallback: LucideIcon) => ICON_RULES.find(([re]) => re.test(label))?.[1] ?? fallback;

/** Window-style list of the area's capabilities (used where the page has no product screenshot). */
function AreaPreview({area}: {area: FeatureArea}) {
  const Icon = area.icon;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-2 text-slate-800 shadow-md" aria-hidden="true">
      <div className="mb-1.5 flex items-center gap-1.5 border-b border-slate-100 pb-1.5 text-[11px] font-bold">
        <span className="flex h-5 w-5 items-center justify-center rounded-md bg-teal-500 text-white"><Icon className="h-3 w-3" /></span>
        {area.title}
        <span className="ml-auto flex gap-1"><i className="h-1.5 w-1.5 rounded-full bg-slate-300" /><i className="h-1.5 w-1.5 rounded-full bg-slate-300" /><i className="h-1.5 w-1.5 rounded-full bg-slate-300" /></span>
      </div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] leading-tight">
        {area.items.slice(0, 8).map(item => (
          <li key={item.slug} className="flex items-center gap-1.5 rounded-md bg-[#f2faf8] px-1.5 py-1">
            <Check className="h-3 w-3 shrink-0 rounded-full bg-emerald-500 p-0.5 text-white" strokeWidth={4} />
            <span className="truncate font-semibold">{item.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The two receipt tracks side by side. */
function TracksPanel({area}: {area: FeatureArea}) {
  return (
    <div className="grid grid-cols-2 gap-2" aria-hidden="true">
      {area.tracks?.map((track, index) => (
        <div key={track.title} className="rounded-xl border border-slate-200 bg-white p-2 shadow-md">
          <b className="block text-[11px]">{String.fromCharCode(65 + index)}. {track.title}</b>
          <ol className="mt-1 space-y-0.5 text-[10px] leading-tight text-slate-700">
            {track.steps.map((step, stepIndex) => (
              <li key={step} className="flex gap-1.5"><span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-teal-100 text-[8px] font-bold text-teal-800">{stepIndex + 1}</span>{step}</li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

/** Illustration for areas without a bespoke image: the area icon over a soft glass card with three highlights. */
function HeroArt({area}: {area: FeatureArea}) {
  const Icon = area.icon;
  return (
    <div className="relative mx-auto w-full max-w-sm lg:[@media(max-height:860px)]:max-w-[260px]" aria-hidden="true">
      <div className={`absolute -inset-4 rounded-[2rem] bg-gradient-to-br ${area.accent} opacity-25 blur-2xl`} />
      <div className="relative flex items-center gap-4 rounded-3xl border border-white bg-white/80 p-4 shadow-[0_12px_40px_rgba(30,90,120,0.18)] backdrop-blur">
        <span className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${area.accent} text-white shadow-lg lg:[@media(max-height:860px)]:h-14 lg:[@media(max-height:860px)]:w-14`}>
          <Icon className="h-10 w-10 lg:[@media(max-height:860px)]:h-7 lg:[@media(max-height:860px)]:w-7" strokeWidth={1.5} />
        </span>
        <ul className="min-w-0 flex-1 space-y-1.5">
          {area.items.slice(0, 3).map(item => (
            <li key={item.slug} className="flex items-center gap-2 rounded-lg bg-[#eef8f6] px-2.5 py-1.5 text-xs font-semibold text-slate-800">
              <Check className="h-3.5 w-3.5 shrink-0 rounded-full bg-emerald-500 p-0.5 text-white" strokeWidth={4} />
              <span className="truncate">{item.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function FeatureLanding({area}: {area: FeatureArea}) {
  const isCloud = area.slug === 'cloud-storage';
  const copy = LANDING_COPY[area.slug];
  const AreaIcon = area.icon;
  const {icon: _icon, ...plainArea} = area;
  const strip: Tile[] = isCloud ? CLOUD_STRIP : area.items.slice(0, 4).map(item => ({label: item.label, icon: iconFor(item.label, AreaIcon)}));
  const cards = isCloud ? CLOUD_CARDS : area.items.slice(0, 6).map(item => ({title: item.label, text: item.summary, icon: iconFor(item.label, AreaIcon), art: undefined as string | undefined}));
  const steps = isCloud ? CLOUD_STEPS : copy.steps.map((step, index) => ({...step, art: undefined as string | undefined, icon: undefined as LucideIcon | undefined}));
  const sentences = area.headline.split(/(?<=\.)\s+/);

return (
    <div className="flex min-h-screen flex-col lg:h-screen lg:overflow-hidden bg-gradient-to-b from-white via-[#eefaf8] to-[#f6fbfb] text-slate-900">
      <header className="border-b border-slate-200/70 bg-white/90">
        <SiteNav light />
      </header>

      <main className="mx-auto max-w-[1440px] px-6 pb-1 pt-0 lg:px-12">
        {/* Hero */}
        <section className="grid items-center gap-4 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <div className="flex flex-wrap items-center gap-x-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-600/40 bg-white px-3 py-1 text-xs font-bold uppercase tracking-wide text-teal-800"><AreaIcon className="h-3.5 w-3.5" /> {area.title}</span>
            <FullDescription area={plainArea} />
          </div>
            <h1 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight text-[#06233f] sm:text-[34px]">
              {isCloud ? (
                <>Your Digital World.<br /><span className="text-teal-600">Safely Stored.</span> Always Within Reach.</>
              ) : (
                <>{sentences[0]}{sentences.length > 1 ? <><br /><span className="text-teal-600">{sentences.slice(1).join(' ')}</span></> : null}</>
              )}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-700 lg:[@media(max-height:820px)]:hidden">{area.intro}</p>
            <div className="mt-2 flex flex-wrap gap-3">
              <Link href="/register" className={`${TEAL_BTN} bg-teal-700 text-white shadow hover:bg-teal-800`}>{area.cta} <ArrowRight className="h-4 w-4" /></Link>
              <a href="#area-features" className={`${TEAL_BTN} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}>Explore {copy.exploreLabel}</a>
            </div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {isCloud ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/features-hero-cutout.png" alt="A laptop with a locked folder, a shield, a cloud upload and a backup drive" className="mx-auto max-h-[235px] w-auto max-w-full lg:[@media(max-height:860px)]:max-h-[170px]" />
          ) : <HeroArt area={area} />}
        </section>

        {/* Highlight strip */}
        <ul className="mt-1 grid grid-cols-2 lg:[@media(max-height:860px)]:hidden divide-slate-200 rounded-xl border border-slate-200 bg-white/70 py-1.5 md:grid-cols-4 md:divide-x">
          {strip.map(item => (
            <li key={item.label} className="flex items-center justify-center gap-3 px-3 py-0.5 text-sm font-semibold">
              {item.art ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.art} alt="" width={item.w} className="h-9 w-auto mix-blend-multiply" />
              ) : item.icon ? <item.icon className="h-7 w-7 text-teal-500" strokeWidth={1.6} /> : null} {item.label}
            </li>
          ))}
        </ul>

        {/* Everything you need */}
        <section id="area-features" className="mt-2 scroll-mt-6">
          <h2 className="text-center text-xl font-extrabold tracking-tight text-[#06233f]">{copy.cardsTitle[0]} <span className="text-teal-600">{copy.cardsTitle[1]}</span></h2>
          <p className="mx-auto mt-0.5 max-w-2xl text-center text-xs text-slate-600 lg:[@media(max-height:860px)]:hidden">{copy.cardsSub}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {cards.map(card => (
              <article key={card.title} className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
                {card.art ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={card.art} alt="" className="mx-auto h-10 w-auto mix-blend-multiply lg:[@media(max-height:760px)]:h-8" />
                ) : card.icon ? <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-teal-100 to-sky-100 text-teal-700 lg:[@media(max-height:760px)]:h-8 lg:[@media(max-height:760px)]:w-8"><card.icon className="h-5 w-5" strokeWidth={1.7} /></span> : null}
                <h3 className="mt-1 text-sm font-bold">{card.title}</h3>
                <p className="mt-1 line-clamp-3 text-[11px] leading-snug text-slate-600 lg:[@media(max-height:760px)]:hidden">{card.text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* Organized around you */}
        <section className="mt-2 grid items-center gap-4 rounded-2xl bg-[#e4f6f2] py-2 pl-5 pr-3 lg:grid-cols-[minmax(300px,370px)_1fr]">
          <div className="self-center">
            <h2 className="text-lg font-extrabold leading-tight tracking-tight text-[#06233f]">{copy.midTitle[0]} <span className="text-teal-600">{copy.midTitle[1]}</span></h2>
            <p className="mt-1 line-clamp-4 text-[11px] leading-snug text-slate-700">{area.why[0]}</p>
            <ul className="mt-1.5 space-y-0.5 text-[11px] font-semibold leading-tight">
              {copy.midBullets.map(text => (
                <li key={text} className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 rounded-full bg-emerald-500 p-0.5 text-white" strokeWidth={4} /> {text}</li>
              ))}
            </ul>
          </div>
          {isCloud ? <FilesPreview /> : area.tracks ? <TracksPanel area={area} /> : <AreaPreview area={area} />}
        </section>

        {/* How it works */}
        <section className="mt-2">
          <h2 className="text-center text-xl font-extrabold tracking-tight text-[#06233f]">{copy.stepsTitle[0]} <span className="text-teal-600">{copy.stepsTitle[1]}</span> Works</h2>
          <ol className="mt-2 grid gap-3 md:grid-cols-3">
            {steps.map((step, index) => (
              <li key={step.title} className="relative flex items-center gap-3 md:justify-center">
                {step.art ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={step.art} alt="" className="h-12 w-12 shrink-0 rounded-full" />
                ) : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-teal-200 bg-white text-lg font-extrabold text-teal-600 shadow-sm">{index + 1}</span>}
                <span className="max-w-[320px] leading-tight">
                  <b className="block text-sm">{step.art ? `${index + 1}. ` : ''}{step.title}</b>
                  <span className="text-xs text-slate-600">{step.text}</span>
                </span>
                {index < steps.length - 1 ? <ChevronRight className="absolute right-0 hidden h-5 w-5 text-slate-400 md:block" aria-hidden="true" /> : null}
              </li>
            ))}
          </ol>
        </section>

        <p className="mx-auto mt-1 max-w-4xl lg:[@media(max-height:960px)]:hidden text-center text-[10px] text-slate-500">
          This page describes what iSaveCloud offers. Using these features happens after you sign in, on an authorised device, and depends on your plan.
        </p>
      </main>

      {/* Banner */}
      <section className="mx-auto mb-2 mt-2 w-full max-w-[1440px] px-6 lg:px-12">
        <div className="flex flex-col items-center gap-3 rounded-xl bg-gradient-to-r from-[#0b3a5c] via-[#0a6a78] to-[#0b8d86] px-4 py-1 text-white md:flex-row md:gap-4">
          <span className="flex h-6 w-9 shrink-0 items-center justify-center rounded-full bg-[#19e3b1]/90 text-[#03122e]"><Lock className="h-4 w-4" /></span>
          <h2 className="whitespace-nowrap text-base font-extrabold md:border-l md:border-white/30 md:pl-4">{copy.bannerTitle}</h2>
          <p className="flex-1 text-xs text-white/90 md:border-l md:border-white/30 md:pl-4">{copy.bannerText}</p>
          <Link href="/register" className={`${TEAL_BTN} !px-4 !py-1 !text-xs bg-[#19e3b1] text-[#03122e] hover:brightness-110`}>Get Started Today <ArrowRight className="h-4 w-4" /></Link>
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
