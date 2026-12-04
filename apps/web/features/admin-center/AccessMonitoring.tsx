'use client';

/**
 * Admin Center: Access & IP Monitoring.
 * A large map of where users are, the four connection/device indicators beneath it (collapsible; the choice is remembered),
 * then the risky sessions. Every figure comes from the API: users/countries from the Global User Map, devices and sessions
 * from the devices overview. Nothing here is sample data.
 */
import Link from 'next/link';
import {useEffect, useId, useState} from 'react';
import type {ElementType} from 'react';
import {Activity, ArrowUpRight, ChevronDown, Globe2, Laptop, ShieldCheck, Smartphone, TriangleAlert} from 'lucide-react';
import WorldMap from './WorldMap';
import {formatWhen} from '../staff-management/staff-data';
import type {AccessSummary, UserMap} from './admin-data';

const panel = 'rounded-xl border border-[#1b3b59] bg-[#07192d] shadow-[0_12px_35px_rgba(0,0,0,.16)]';
const DETAILS_KEY = 'isavecloud.admin-center.access-details';
const RISKY_KEY = 'isavecloud.admin-center.risky-sessions';

/** An open/closed section whose state is remembered between visits (read after mount so server and first client render agree). */
function useRememberedOpen(key: string, initial: boolean): [boolean, () => void] {
  const [open, setOpen] = useState(initial);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(key);
      if (saved === 'shown' || saved === 'hidden') setOpen(saved === 'shown');
    } catch { /* storage blocked: keep the default */ }
  }, [key]);
  const toggle = () => setOpen(value => {
    try { window.localStorage.setItem(key, value ? 'hidden' : 'shown'); } catch { /* ignore */ }
    return !value;
  });
  return [open, toggle];
}

/** Loopback addresses are the server's own machine (a local sign-in), not a remote visitor: say so instead of showing "::1". */
function describeIp(ip: string | null): string {
  if (!ip) return 'Unknown IP';
  const bare = ip.replace(/^::ffff:/, '');
  return bare === '::1' || bare.startsWith('127.') ? `${ip} (this server)` : ip;
}

type Indicator = {key: string; label: string; value: number | null; icon: ElementType; dot: string; iconColor: string; href: string; hint: string};

export default function AccessMonitoring({access, userMap, userMapState, loading}: {
  access: AccessSummary | null;
  userMap: UserMap | null;
  userMapState: 'loading' | 'ready' | 'error';
  loading: boolean;
}): React.JSX.Element {
  const id = useId();
  const detailsId = `${id}-details`;
  const riskyId = `${id}-risky`;
  const [expanded, toggle] = useRememberedOpen(DETAILS_KEY, true);
  const [riskyOpen, toggleRisky] = useRememberedOpen(RISKY_KEY, false);

  const countries = userMap?.countries.filter(country => country.users > 0) ?? [];
  const placedUsers = countries.reduce((sum, country) => sum + country.users, 0);
  const top = [...countries].sort((a, b) => b.users - a.users).slice(0, 3);
  const mapLabel = userMap
    ? `World map of where users registered from: ${placedUsers.toLocaleString('en-US')} users placed in ${countries.length} ${countries.length === 1 ? 'country' : 'countries'}${top.length ? `. Largest: ${top.map(country => `${country.name} ${country.users}`).join(', ')}` : ''}.`
    : 'World map. User locations are unavailable right now.';

  const indicators: Indicator[] = [
    {key: 'trusted', label: 'Trusted devices', value: access?.trusted ?? null, icon: Laptop, dot: 'bg-emerald-400', iconColor: 'text-emerald-300', href: '/admin/devices', hint: 'Registered devices not marked untrusted.'},
    {key: 'untrusted', label: 'Untrusted devices', value: access?.untrusted ?? null, icon: Smartphone, dot: 'bg-rose-400', iconColor: 'text-rose-300', href: '/admin/devices', hint: 'Devices whose trust has not been established or was revoked.'},
    {key: 'risk', label: 'High-risk live sessions', value: access?.highRisk ?? null, icon: TriangleAlert, dot: 'bg-amber-400', iconColor: 'text-amber-300', href: '/admin/security', hint: 'Signed-in sessions flagged by the risk rules (for example a privileged account without MFA).'},
    {key: 'countries', label: 'Device countries', value: access?.countries ?? null, icon: Globe2, dot: 'bg-sky-400', iconColor: 'text-sky-300', href: '/admin/mapping', hint: 'Distinct countries in the registered devices’ locations.'},
  ];

  return (
    <section aria-labelledby={`${id}-title`} className={`${panel} flex min-w-0 flex-col gap-1.5 p-2 xl:col-span-8`}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={`${id}-title`} className="flex items-center gap-2 text-sm font-bold">
          <ShieldCheck aria-hidden="true" className="h-4 w-4 text-sky-300" />
          Access &amp; IP Monitoring
        </h2>
        <Link href="/admin/mapping" className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200">
          View Map <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>

      {/* 1. Map: grows with the screen, but on desktop it is sized so the whole card fits beside the left column without scrolling. */}
      <div className="relative h-52 overflow-hidden rounded-lg border border-[#1b3b59] sm:h-64 lg:h-72 xl:h-[13.5rem] 2xl:h-[17rem] min-[1800px]:h-[20rem]">
        <WorldMap pins={userMap?.countries ?? []} label={mapLabel} />
        <p className="pointer-events-none absolute bottom-2 left-2 flex max-w-[calc(100%-4rem)] flex-wrap items-center gap-x-1.5 rounded-lg border border-[#164a70] bg-[#061d34]/90 px-2 py-1 text-[11px] text-slate-200 shadow-lg backdrop-blur-sm sm:text-xs">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-sky-400" />
          {userMap ? (
            <>
              <strong className="font-semibold text-white">{userMap.summary.users.toLocaleString('en-US')} users</strong>
              <span aria-hidden="true" className="text-slate-500">·</span>
              {countries.length} {countries.length === 1 ? 'country' : 'countries'}
              {userMap.summary.unrecognized > 0 ? (
                <>
                  <span aria-hidden="true" className="text-slate-500">·</span>
                  <span title="Users whose registration country is missing or not recognised, so they have no pin.">{userMap.summary.unrecognized.toLocaleString('en-US')} unplaced</span>
                </>
              ) : null}
            </>
          ) : userMapState === 'loading' ? 'Locating users…' : 'User locations unavailable'}
        </p>
      </div>

      {/* 2 + 3. The indicators beneath the map, behind a Show/Hide details control. */}
      <div className="rounded-xl border border-[#15547d] bg-[#08213a]/60">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={toggle}
          className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-1.5 text-left hover:bg-white/[.04]">
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Activity aria-hidden="true" className="h-4 w-4 text-sky-300" />
            Connection &amp; Device Summary
          </span>
          <span className="flex items-center gap-1 text-xs font-semibold text-sky-300">
            {expanded ? 'Hide details' : 'Show details'}
            <ChevronDown aria-hidden="true" className={`h-4 w-4 motion-safe:transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </span>
        </button>
        <div id={detailsId} hidden={!expanded} className="px-1.5 pb-1.5">
          <ul className="grid grid-cols-1 overflow-hidden rounded-lg border border-[#17476c] bg-[#071d33] min-[420px]:grid-cols-2 lg:grid-cols-4">
            {indicators.map((item, index) => (
              <li
                key={item.key}
                className={`border-[#17476c] ${index > 0 ? 'border-t min-[420px]:border-t-0' : ''} ${index >= 2 ? 'min-[420px]:border-t lg:border-t-0' : ''} ${index % 2 === 1 ? 'min-[420px]:border-l' : ''} ${index === 2 ? 'lg:border-l' : ''}`}>
                <Link href={item.href} title={item.hint} className="flex h-full items-center gap-2.5 px-3 py-1.5 hover:bg-white/[.04]">
                  <item.icon aria-hidden="true" className={`h-5 w-5 shrink-0 ${item.iconColor}`} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-xs text-slate-300">
                      <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${item.dot}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="mt-0.5 block text-lg font-bold leading-none tabular-nums text-white">
                      {item.value !== null ? item.value.toLocaleString('en-US') : loading ? '…' : '—'}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* 4. Risky sessions: below the summary, collapsed by default so the card fits one desktop screen. */}
      <div className="rounded-xl border border-[#3b2236] bg-[#1a1220]/30">
        <button
          type="button"
          aria-expanded={riskyOpen}
          aria-controls={riskyId}
          onClick={toggleRisky}
          className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-1.5 text-left hover:bg-white/[.04]">
          <span className="flex items-center gap-2 text-sm font-semibold">
            <TriangleAlert aria-hidden="true" className="h-4 w-4 text-rose-300" />
            Risky Sessions
            {access ? (
              <span className={`rounded-full border px-1.5 py-px text-[10px] font-semibold tabular-nums ${access.highRisk > 0 ? 'border-rose-400/30 bg-rose-500/10 text-rose-300' : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'}`}>
                {access.highRisk > 0 ? `${access.highRisk.toLocaleString('en-US')} flagged` : 'None'}
              </span>
            ) : null}
          </span>
          <span className="flex items-center gap-1 text-xs font-semibold text-sky-300">
            {riskyOpen ? 'Hide' : 'Show'}
            <ChevronDown aria-hidden="true" className={`h-4 w-4 motion-safe:transition-transform ${riskyOpen ? 'rotate-180' : ''}`} />
          </span>
        </button>
        <div id={riskyId} hidden={!riskyOpen} className="px-2 pb-2">
          {!access ? (
            <p className="rounded-lg border border-[#17476c] px-3 py-2 text-xs text-slate-400">{loading ? 'Loading sessions…' : 'Session data is unavailable right now.'}</p>
          ) : access.risky.length === 0 ? (
            <p className="rounded-lg border border-[#17476c] px-3 py-2 text-xs text-slate-400">No high-risk sessions are live right now.</p>
          ) : (
            <ul className="space-y-1">
              {access.risky.map(session => (
                <li key={session.id}>
                  <Link href="/admin/security" className="flex flex-col gap-0.5 rounded-lg border border-[#17476c] bg-[#071d33] px-2.5 py-1.5 hover:bg-white/[.04] sm:flex-row sm:items-center sm:gap-3">
                    <span className="flex min-w-0 items-center gap-2 sm:flex-1">
                      <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                      <span className="shrink-0 text-xs font-semibold">{describeIp(session.ip)}</span>
                      <span className="hidden h-3.5 w-px bg-[#17476c] sm:block" aria-hidden="true" />
                      <span className="min-w-0 truncate text-xs text-slate-400" title={`${session.client ?? 'Unknown client'} · ${session.reason ?? 'Flagged'}${session.email ? ` · ${session.email}` : ''}`}>
                        {session.client ?? 'Unknown client'} · {session.reason ?? 'Flagged'}
                      </span>
                    </span>
                    <span className="shrink-0 pl-5 text-[11px] text-slate-400 sm:pl-0">{formatWhen(session.lastUsedAt)}</span>
                  </Link>
                </li>
              ))}
              {access.highRisk > access.risky.length ? (
                <li className="px-1 text-[11px] text-slate-400">
                  Showing {access.risky.length} of {access.highRisk.toLocaleString('en-US')}. <Link href="/admin/security" className="font-semibold text-sky-300 hover:text-sky-200">See all in Security</Link>
                </li>
              ) : null}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
