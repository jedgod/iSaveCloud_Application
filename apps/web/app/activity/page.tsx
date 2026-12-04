'use client';

import Link from 'next/link';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Activity, CalendarDays, ChevronLeft, ChevronRight, CloudUpload, Download, EllipsisVertical, File, Filter, Pause, Play,
  RefreshCw, Search, Shield, ShieldAlert, ShieldCheck, Smartphone, Ticket, User, Users, X,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {buildLiveApiUrl, liveRequest} from '@/lib/live-api-client';
import {useI18n} from '@/components/i18n-provider';

type EventItem = {id: string; category: string; title: string; description: string; severity: string; createdAt: string; deviceId?: string; device?: string; platform?: string; actor?: string; location?: string};
type LiveState = 'live' | 'polling' | 'paused' | 'error';

const panel = 'rounded-xl border border-[#1b3b59] bg-[#07192d] shadow-[0_12px_35px_rgba(0,0,0,.16)]';
const categories = [['All Events', Activity], ['Security', Shield], ['Devices', Smartphone], ['Backup', CloudUpload], ['Files', File], ['Account', User], ['Family', Users], ['Support', Ticket]] as const;
const colors: Record<string, string> = {Account: '#1877f2', Devices: '#22c55e', Security: '#ef4444', Backup: '#8b5cf6', Files: '#f59e0b', Family: '#14b8a6', Support: '#94a3b8'};
// Server-sent events the API publishes for this user (apps/api/src/routes/events.js). Any of them means "something changed": refresh.
const STREAM_EVENTS = ['activity.created', 'device.created', 'device.updated', 'device.registration.updated', 'backup.updated', 'recovery.updated', 'ownership.document.created', 'ownership.document.updated', 'profile.updated'];
const POLL_MS = 15000; // fallback while the stream is not connected, and a safety net while it is
const SPARK_BUCKETS = 14;

function dateInput(date: Date) { return date.toISOString().slice(0, 10); }
function relative(value: string) {
  const date = new Date(value), now = new Date();
  if (date.toDateString() === now.toDateString()) return `${date.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})}\nToday`;
  return `${date.toLocaleDateString()}\n${date.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`;
}
function errorText(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  try { return JSON.parse(text)?.error || text; } catch { return text; }
}
function ago(seconds: number) {
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)}m ago`;
}
/** Event counts in SPARK_BUCKETS equal slices of the selected date range, for the events that pass `keep`. */
function bucketSeries(items: EventItem[], keep: (item: EventItem) => boolean, from: string, to: string) {
  const start = new Date(`${from}T00:00:00`).getTime();
  const end = new Date(`${to}T23:59:59.999`).getTime();
  const counts = Array<number>(SPARK_BUCKETS).fill(0);
  const size = Math.max(1, (end - start) / SPARK_BUCKETS);
  for (const item of items) {
    if (!keep(item)) continue;
    const at = new Date(item.createdAt).getTime();
    if (Number.isNaN(at) || at < start || at > end) continue;
    counts[Math.min(SPARK_BUCKETS - 1, Math.floor((at - start) / size))] += 1;
  }
  return counts;
}

export default function ActivityPage(): React.JSX.Element {
  const {t, tx} = useI18n();
  const today = new Date(), weekAgo = new Date(Date.now() - 7 * 86400000);
  const [items, setItems] = useState<EventItem[]>([]);
  const [category, setCategory] = useState('All Events');
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState('all');
  const [from, setFrom] = useState(dateInput(weekAgo));
  const [to, setTo] = useState(dateInput(today));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selected, setSelected] = useState<EventItem | null>(null);
  const [exporting, setExporting] = useState(false);
  const [streamConnected, setStreamConnected] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const knownIds = useRef<Set<string> | null>(null);
  const loadedRange = useRef('');

  // `silent` = background refresh: keep the table on screen instead of flashing the loading message.
  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true); else setLoading(true);
    try {
      const params = new URLSearchParams({from, to});
      const result = await liveRequest<{items?: EventItem[]}>(`/mobile/activity-center?${params}`);
      const next = result.items || [];
      const range = `${from}|${to}`;
      // Flag events that were not in the previous load of the SAME range, so new activity is visible as it arrives.
      if (knownIds.current && loadedRange.current === range) {
        const added = next.filter(item => !knownIds.current!.has(item.id)).map(item => item.id);
        if (added.length) {
          setFreshIds(previous => new Set([...previous, ...added]));
          window.setTimeout(() => setFreshIds(previous => {
            const copy = new Set(previous);
            added.forEach(id => copy.delete(id));
            return copy;
          }), 20000);
        }
      }
      knownIds.current = new Set(next.map(item => item.id));
      loadedRange.current = range;
      setItems(next);
      setUpdatedAt(Date.now());
      setError('');
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [from, to]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(id); }, []);
  useEffect(() => { if (window.innerWidth >= 1280 && window.innerHeight >= 1000) setPageSize(14); }, []);

  // Polling fallback: only while the tab is visible; catches up immediately when it becomes visible again.
  useEffect(() => {
    if (!autoRefresh) return undefined;
    const tick = () => { if (!document.hidden) void load(true); };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [autoRefresh, load]);

  // Real-time: the API pushes an event when something changes; refresh shortly after (debounced).
  useEffect(() => {
    if (!autoRefresh || typeof EventSource === 'undefined') { setStreamConnected(false); return undefined; }
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const source = new EventSource('/api/events', {withCredentials: true});
    const refresh = () => {
      if (debounce) return;
      debounce = setTimeout(() => { debounce = null; void load(true); }, 1000);
    };
    source.onopen = () => setStreamConnected(true);
    source.onerror = () => setStreamConnected(false);
    source.addEventListener('connected', () => setStreamConnected(true));
    source.addEventListener('heartbeat', () => setStreamConnected(true));
    STREAM_EVENTS.forEach(name => source.addEventListener(name, refresh));
    return () => { if (debounce) clearTimeout(debounce); source.close(); setStreamConnected(false); };
  }, [autoRefresh, load]);

  const filtered = useMemo(() => items.filter(item =>
    (category === 'All Events' || item.category === category) &&
    (severity === 'all' || String(item.severity).toLowerCase() === severity) &&
    (!query.trim() || `${item.title} ${item.description} ${item.category} ${item.device || ''} ${item.actor || ''}`.toLowerCase().includes(query.trim().toLowerCase()))), [items, category, severity, query]);
  useEffect(() => setPage(1), [category, severity, query, from, to]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const counts = useMemo(() => items.reduce((acc, item) => { acc[item.category] = (acc[item.category] || 0) + 1; return acc; }, {} as Record<string, number>), [items]);
  const deviceCounts = useMemo(() => {
    const map = new Map<string, number>();
    items.forEach(item => { if (item.device && item.device !== 'Web / Mobile') map.set(item.device, (map.get(item.device) || 0) + 1); });
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [items]);
  const hourCounts = useMemo(() => { const hours = Array<number>(24).fill(0); items.forEach(item => { hours[new Date(item.createdAt).getHours()] += 1; }); return hours; }, [items]);
  const maxHour = Math.max(0, ...hourCounts), activeHour = hourCounts.indexOf(maxHour);
  const anomalies = items.filter(i => /warning|critical|high|failed/i.test(i.severity)).length;
  const logins = items.filter(i => /login/i.test(i.title));
  const trusted = logins.length ? Math.round(logins.filter(i => !/failed|blocked|unknown/i.test(`${i.title} ${i.description}`)).length / logins.length * 100) : 100;
  const series = useMemo(() => ({
    total: bucketSeries(items, () => true, from, to),
    security: bucketSeries(items, i => i.category === 'Security', from, to),
    devices: bucketSeries(items, i => i.category === 'Devices', from, to),
    backup: bucketSeries(items, i => i.category === 'Backup', from, to),
    files: bucketSeries(items, i => i.category === 'Files', from, to),
  }), [items, from, to]);

  const liveState: LiveState = !autoRefresh ? 'paused' : error ? 'error' : streamConnected ? 'live' : 'polling';
  const secondsAgo = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;

  async function exportCsv() {
    setExporting(true); setError('');
    try {
      const params = new URLSearchParams({from, to, category, search: query});
      const response = await fetch(buildLiveApiUrl(`/mobile/activity-center/export?${params}`), {credentials: 'same-origin'});
      if (!response.ok) throw new Error(await response.text());
      const blob = await response.blob(), url = URL.createObjectURL(blob), anchor = document.createElement('a');
      anchor.href = url; anchor.download = `isavecloud-activity-${to}.csv`; anchor.click(); URL.revokeObjectURL(url);
    } catch (reason) { setError(errorText(reason)); } finally { setExporting(false); }
  }

  return (
    <AppShell backgroundClassName="bg-[#031426] text-white" contentClassName="mx-auto flex max-w-[1600px] flex-col gap-4 p-4 md:px-7 md:py-5 xl:h-screen xl:max-w-none xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3">
      <header className="flex flex-wrap items-center justify-between gap-4 xl:shrink-0 xl:gap-3">
        <div className="flex items-start gap-4 xl:items-center xl:gap-3">
          <Activity className="mt-1 h-9 w-9 text-violet-400 xl:mt-0 xl:h-7 xl:w-7" />
          <div>
            <h1 className="text-3xl font-black xl:text-xl">{t('web.activity.activityCenter')}</h1>
            <p className="mt-1 text-sm text-slate-300 xl:mt-0 xl:hidden xl:text-xs 2xl:block">{t('web.activity.realTimeEventsSystemActivity')}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 xl:gap-2">
          <LivePill state={liveState} secondsAgo={secondsAgo} refreshing={refreshing} onToggle={() => setAutoRefresh(v => !v)} onRefresh={() => void load(true)} />
          <div className="flex items-center gap-2 rounded-lg border border-[#25445e] bg-[#07192d] px-3 py-2 text-xs xl:py-1">
            <CalendarDays className="h-4 w-4" />
            <input aria-label={t('web.activity.fromDate')} type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} className="bg-transparent" />
            <span>–</span>
            <input aria-label={t('web.activity.toDate')} type="date" value={to} min={from} onChange={e => setTo(e.target.value)} className="bg-transparent" />
          </div>
          <div className="relative">
            <button onClick={() => setFiltersOpen(v => !v)} className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#25445e] px-4 text-sm xl:h-8 xl:px-3 xl:text-xs"><Filter className="h-4 w-4" />{t('web.activity.filters')}</button>
            {filtersOpen ? (
              <div className={`${panel} absolute right-0 top-12 z-30 w-64 p-4 xl:top-10`}>
                <label className="text-xs">{t('web.activity.severity')}
                  <select value={severity} onChange={e => setSeverity(e.target.value)} className="mt-2 w-full rounded border border-[#25445e] bg-[#041426] p-2">
                    <option value="all">{t('web.activity.allSeverities')}</option>
                    <option value="info">{t('web.activity.info')}</option>
                    <option value="warning">{t('web.activity.warning')}</option>
                    <option value="critical">{t('web.activity.critical')}</option>
                    <option value="high">{t('web.activity.high')}</option>
                  </select>
                </label>
                <label className="mt-4 flex items-center justify-between text-xs">{t('web.activity.autoRefresh')}<input type="checkbox" checked={autoRefresh} onChange={e => setAutoRefresh(e.target.checked)} /></label>
                <button onClick={() => { setSeverity('all'); setQuery(''); setFiltersOpen(false); }} className="mt-4 w-full rounded bg-blue-600 py-2 text-xs font-semibold">{t('web.activity.resetFilters')}</button>
              </div>
            ) : null}
          </div>
          <button onClick={() => void exportCsv()} disabled={exporting} className="inline-flex h-10 items-center gap-2 rounded-lg bg-linear-to-r from-violet-600 to-purple-500 px-5 text-sm font-semibold disabled:opacity-50 xl:h-8 xl:px-3 xl:text-xs"><Download className="h-4 w-4" />{exporting ? t('web.activity.exporting') : t('web.activity.export')}</button>
        </div>
      </header>

      {error ? <div className="flex items-center justify-between rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-200 xl:shrink-0 xl:py-1"><span>{error}</span><button onClick={() => setError('')}><X className="h-4 w-4" /></button></div> : null}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:shrink-0 xl:grid-cols-5 xl:gap-2.5">
        <Metric icon={Activity} label={t('web.activity.totalEvents')} value={items.length} series={series.total} color="#1680ff" state={liveState} />
        <Metric icon={Shield} label={t('web.activity.securityEvents')} value={counts.Security || 0} series={series.security} color="#ef4444" state={liveState} />
        <Metric icon={Smartphone} label={t('web.activity.deviceEvents')} value={counts.Devices || 0} series={series.devices} color="#22c55e" state={liveState} />
        <Metric icon={CloudUpload} label={t('web.activity.backupEvents')} value={counts.Backup || 0} series={series.backup} color="#8b5cf6" state={liveState} />
        <Metric icon={File} label={t('web.activity.fileEvents')} value={counts.Files || 0} series={series.files} color="#f59e0b" state={liveState} />
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-[#1b3b59] bg-[#07192d] p-2 xl:shrink-0 xl:flex-row xl:items-center xl:justify-between xl:gap-2 xl:p-1.5">
        <div className="flex flex-wrap gap-2 xl:gap-1.5">
          {categories.map(([label, Icon]) => (
            <button key={label} onClick={() => setCategory(label)} className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs xl:gap-1 xl:px-2 xl:py-1.5 xl:text-[11px] 2xl:gap-2 2xl:px-2.5 2xl:text-xs ${category === label ? 'bg-violet-600 text-white' : 'border border-[#1b3b59] bg-[#061426] text-slate-300 hover:border-violet-500'}`}>
              <Icon className="h-4 w-4 xl:hidden 2xl:block" />{label}
            </button>
          ))}
        </div>
        <label className="flex min-w-72 items-center gap-3 rounded-lg border border-[#25445e] bg-[#041426] px-4 xl:min-w-40 xl:gap-2 xl:px-3 2xl:min-w-56">
          <Search className="h-4 w-4 text-slate-500" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('web.activity.searchActivity')} className="h-10 flex-1 bg-transparent text-sm outline-none xl:h-8 xl:text-xs" />
        </label>
      </section>

      <section className="grid gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[1.18fr_1fr] xl:gap-2.5">
        <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0`}>
          <div className="flex items-center justify-between border-b border-[#183751] px-4 py-3 xl:shrink-0 xl:py-2">
            <h2 className="flex items-center gap-2 font-bold xl:text-sm">{t('web.activity.recentActivity')}{refreshing ? <RefreshCw className="h-3.5 w-3.5 animate-spin text-slate-400" /> : null}</h2>
            <button onClick={() => { setCategory('All Events'); setSeverity('all'); setQuery(''); }} className="text-xs font-semibold text-blue-400">{t('web.activity.viewAll')}</button>
          </div>
          <div className="overflow-x-auto xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            <table className="w-full min-w-[820px] text-left text-xs xl:min-w-0">
              <thead className="sticky top-0 z-10 bg-[#07192d] text-slate-400">
                <tr>
                  {['Event', 'Category', t('web.activity.deviceUser'), 'Location', 'Time', ''].map(value => (
                    <th key={value} className={`px-4 py-3 font-medium uppercase xl:px-3 xl:py-1.5 ${value === 'Location' ? 'xl:hidden 2xl:table-cell' : ''}`}>{value}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map(item => (
                  <tr key={item.id} className={`border-t border-[#183751] hover:bg-blue-500/5 ${freshIds.has(item.id) ? 'bg-violet-500/10' : ''}`}>
                    <td className="px-4 py-2.5 xl:px-3 xl:py-1.5">
                      <span className="flex items-center gap-3 xl:gap-2">
                        <EventIcon category={item.category} />
                        <span className="min-w-0">
                          <b className="block truncate xl:max-w-64">{item.title}{freshIds.has(item.id) ? <span className="ml-2 rounded bg-violet-600 px-1.5 py-0.5 text-[9px] font-bold">{tx('NEW')}</span> : null}</b>
                          <small className="block truncate text-slate-400 xl:max-w-64">{item.description}</small>
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-2.5 xl:px-3 xl:py-1.5"><Category value={item.category} /></td>
                    <td className="px-4 py-2.5 xl:px-3 xl:py-1.5"><b className="block truncate xl:max-w-32">{item.device || item.actor || t('web.activity.account')}</b><small className="block truncate text-slate-400 xl:max-w-32">{item.platform || t('web.activity.authenticatedSession')}</small></td>
                    <td className="px-4 py-2.5 xl:hidden xl:px-3 xl:py-1.5 2xl:table-cell"><span>{item.location || '—'}</span></td>
                    <td className="whitespace-pre-line px-4 py-2.5 xl:px-3 xl:py-1.5 xl:text-[11px] xl:leading-tight">{relative(item.createdAt)}</td>
                    <td className="px-4 py-2.5 xl:px-2 xl:py-1.5"><button onClick={() => setSelected(item)}><EllipsisVertical className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && !visible.length ? <p className="p-10 text-center text-sm text-slate-400 xl:p-5">{t('web.activity.noActivityMatchesTheSelected')}</p> : null}
            {loading ? <p className="p-10 text-center text-sm text-slate-400 xl:p-5">{t('web.activity.loadingAuthenticatedAuditEvents')}</p> : null}
          </div>
          <div className="flex items-center justify-between border-t border-[#183751] px-4 py-3 text-xs text-slate-400 xl:shrink-0 xl:py-1.5">
            <span>{t('web.activity.showing')} {filtered.length ? ((page - 1) * pageSize + 1) : 0} to {Math.min(page * pageSize, filtered.length)} of {filtered.length} events</span>
            <div className="flex gap-1">
              <button disabled={page === 1} onClick={() => setPage(p => p - 1)} className="rounded border border-[#25445e] p-2 disabled:opacity-30 xl:p-1.5"><ChevronLeft className="h-3 w-3" /></button>
              {Array.from({length: Math.min(4, pages)}, (_, i) => i + 1).map(value => <button onClick={() => setPage(value)} key={value} className={`h-8 w-8 rounded xl:h-7 xl:w-7 ${page === value ? 'bg-violet-600' : 'border border-[#25445e]'}`}>{value}</button>)}
              {pages > 4 ? <span className="p-2">… {pages}</span> : null}
              <button disabled={page === pages} onClick={() => setPage(p => p + 1)} className="rounded border border-[#25445e] p-2 disabled:opacity-30 xl:p-1.5"><ChevronRight className="h-3 w-3" /></button>
            </div>
          </div>
        </section>

        <div className="flex min-h-0 flex-col gap-4 xl:gap-2.5 xl:overflow-y-auto">
          <Overview total={items.length} counts={counts} devices={deviceCounts} exportReport={() => void exportCsv()} />
          <Insights activeHour={activeHour} maxHour={maxHour} anomalies={anomalies} trusted={trusted} hours={hourCounts} currentHour={new Date(now).getHours()} onAnalytics={() => { setCategory('Security'); setSeverity('warning'); }} />
        </div>
      </section>

      <footer className={`${panel} flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs text-slate-400 xl:shrink-0 xl:px-4 xl:py-1.5 xl:text-[11px]`}>
        <span><ShieldCheck className="mr-2 inline h-4 w-4 text-blue-400" />{t('web.activity.allEventsAreEncryptedAnd')}</span>
        <span>{t('web.activity.autoRefresh2')} <b className={autoRefresh ? 'text-green-400' : 'text-slate-500'}>{autoRefresh ? t('web.activity.on') : t('web.activity.off')} ●</b></span>
      </footer>

      {selected ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" onMouseDown={e => { if (e.target === e.currentTarget) setSelected(null); }}>
          <div className={`${panel} w-full max-w-lg p-5`}>
            <div className="flex justify-between"><h2 className="text-xl font-bold">{t('web.activity.eventDetails')}</h2><button onClick={() => setSelected(null)}><X className="h-5 w-5" /></button></div>
            <div className="mt-5 space-y-3 text-sm">
              <p><b>{selected.title}</b><small className="mt-1 block text-slate-400">{selected.description}</small></p>
              <Detail label={t('web.activity.category')} value={selected.category} />
              <Detail label={t('web.activity.severity')} value={selected.severity} />
              <Detail label={t('web.activity.deviceUser')} value={selected.device || selected.actor || 'Account'} />
              <Detail label={t('web.activity.timestamp')} value={new Date(selected.createdAt).toLocaleString()} />
              <Detail label={t('web.activity.eventId')} value={selected.id} />
            </div>
            {selected.deviceId ? <Link href={`/devices?device=${encodeURIComponent(selected.deviceId)}`} className="mt-5 block rounded bg-blue-600 py-2.5 text-center text-sm font-semibold">{t('web.activity.openDevice')}</Link> : null}
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}

/** Honest connection state: LIVE only while the server stream is connected; POLLING when it is not; PAUSED when switched off. */
function LivePill({state, secondsAgo, refreshing, onToggle, onRefresh}: {state: LiveState; secondsAgo: number | null; refreshing: boolean; onToggle: () => void; onRefresh: () => void}) {
  const {tx} = useI18n();
  const style = {
    live: {dot: 'bg-green-400', text: 'text-green-300', border: 'border-green-500/30', label: 'LIVE', title: 'Connected to the live event stream; new activity appears within about a second.'},
    polling: {dot: 'bg-amber-400', text: 'text-amber-300', border: 'border-amber-500/30', label: 'POLLING', title: 'The live stream is not connected; refreshing every 15 seconds.'},
    paused: {dot: 'bg-slate-500', text: 'text-slate-400', border: 'border-slate-600/40', label: 'PAUSED', title: 'Auto refresh is off.'},
    error: {dot: 'bg-red-400', text: 'text-red-300', border: 'border-red-500/30', label: 'OFFLINE', title: 'The last refresh failed; retrying.'},
  }[state];
  return (
    <div className={`flex items-center gap-2 rounded-lg border ${style.border} bg-[#07192d] px-3 py-1.5 text-xs xl:py-1`} title={tx(style.title)}>
      <span className="relative flex h-2.5 w-2.5">
        {state === 'live' || state === 'polling' ? <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${style.dot}`} /> : null}
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${style.dot}`} />
      </span>
      <b className={`tracking-wide ${style.text}`}>{style.label}</b>
      <span className="hidden text-slate-400 2xl:inline">{secondsAgo === null ? tx('loading…') : `${tx('Updated')} ${ago(secondsAgo)}`}</span>
      <button onClick={onRefresh} aria-label={tx('Refresh now')} title={tx('Refresh now')} className="rounded p-0.5 text-slate-300 hover:bg-white/10"><RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /></button>
      <button onClick={onToggle} aria-label={state === 'paused' ? tx('Resume auto refresh') : tx('Pause auto refresh')} title={state === 'paused' ? tx('Resume auto refresh') : tx('Pause auto refresh')} className="rounded p-0.5 text-slate-300 hover:bg-white/10">{state === 'paused' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}</button>
    </div>
  );
}

function Sparkline({series, color}: {series: number[]; color: string}) {
  const max = Math.max(1, ...series), width = 200, height = 40, step = width / (series.length - 1);
  const points = series.map((value, index) => `${(index * step).toFixed(1)},${(height - 4 - (value / max) * (height - 8)).toFixed(1)}`);
  const line = points.join(' ');
  return (
    <svg className="h-8 w-full xl:h-7" viewBox="0 0 200 40" preserveAspectRatio="none" role="img" aria-label={`Trend: ${series.join(', ')}`}>
      <polygon fill={color} opacity=".14" points={`0,${height} ${line} ${width},${height}`} />
      <polyline fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" points={line} />
    </svg>
  );
}

function Metric({icon: Icon, label, value, series, color, state}: {icon: any; label: string; value: number; series: number[]; color: string; state: LiveState}) {
  const {t} = useI18n();
  const live = state === 'live' || state === 'polling';
  return (
    <article className={`${panel} flex flex-col p-4 xl:flex-row xl:items-center xl:gap-2 xl:px-3 xl:py-2`}>
      <div className="flex items-center gap-4 xl:min-w-0 xl:flex-1 xl:gap-2.5">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl xl:h-9 xl:w-9" style={{background: `${color}20`, color}}><Icon className="h-6 w-6 xl:h-5 xl:w-5" /></span>
        <span className="min-w-0">
          <small className="block truncate xl:text-[11px]">{label}</small>
          <b className="block text-2xl xl:text-xl xl:leading-tight">{value}</b>
          <small className={`flex items-center gap-1 truncate ${live ? 'text-green-400' : 'text-slate-500'} xl:text-[10px]`}><i className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'animate-pulse bg-green-400' : 'bg-slate-500'}`} /><span className="xl:hidden 2xl:inline">{t('web.activity.liveAuthenticatedData')}</span><span className="hidden xl:inline 2xl:hidden">live</span></small>
        </span>
      </div>
      <div className="mt-3 xl:mt-0 xl:w-14 xl:shrink-0 2xl:w-20"><Sparkline series={series} color={color} /></div>
    </article>
  );
}

function EventIcon({category}: {category: string}) {
  const entry = categories.find(v => v[0] === category), Icon = entry?.[1] || Activity;
  return <span className="grid h-9 w-9 shrink-0 place-items-center xl:h-7 xl:w-7" style={{color: colors[category] || '#94a3b8'}}><Icon className="h-5 w-5 xl:h-4 xl:w-4" /></span>;
}
function Category({value}: {value: string}) {
  return <span className="rounded border px-2 py-1 xl:px-1.5 xl:py-0.5" style={{borderColor: `${colors[value] || '#94a3b8'}55`, color: colors[value] || '#94a3b8', background: `${colors[value] || '#94a3b8'}12`}}>{value}</span>;
}

function Overview({total, counts, devices, exportReport}: {total: number; counts: Record<string, number>; devices: [string, number][]; exportReport: () => void}) {
  const {t} = useI18n();
  const order = ['Account', 'Devices', 'Security', 'Backup', 'Files', 'Family', 'Support'];
  let cursor = 0;
  const stops = order.map(key => { const start = cursor, pct = total ? (counts[key] || 0) / total * 100 : 0; cursor += pct; return `${colors[key]} ${start}% ${cursor}%`; }).join(',');
  const max = Math.max(1, ...devices.map(v => v[1]));
  return (
    <section className={`${panel} p-4 xl:shrink-0 xl:p-3`}>
      <div className="flex justify-between"><h2 className="font-bold xl:text-sm">{t('web.activity.activityOverview')}</h2><button onClick={exportReport} className="text-xs font-semibold text-blue-400">{t('web.activity.viewFullReport')}</button></div>
      <div className="mt-5 grid gap-6 sm:grid-cols-[1fr_1fr] xl:mt-2 xl:gap-3 2xl:grid-cols-[1.2fr_1fr]">
        <div className="flex items-center gap-5 xl:gap-3">
          <div className="grid h-40 w-40 shrink-0 place-items-center rounded-full p-5 xl:h-24 xl:w-24 xl:p-3" style={{background: `conic-gradient(${stops || '#193650 0 100%'})`}}>
            <div className="grid h-full w-full place-items-center rounded-full bg-[#07192d] text-center"><span><b className="text-3xl xl:text-xl xl:leading-none">{total}</b><small className="block text-slate-400 xl:text-[10px]">{t('web.activity.totalEvents')}</small></span></div>
          </div>
          <div className="w-full space-y-2 text-xs xl:space-y-0.5 xl:text-[11px]">
            {order.slice(0, 6).map(key => <p className="flex" key={key}><i className="mr-2 mt-1 h-2.5 w-2.5 shrink-0 rounded-full xl:h-2 xl:w-2" style={{background: colors[key]}} /><span>{key}</span><b className="ml-auto">{counts[key] || 0} ({total ? Math.round((counts[key] || 0) / total * 100) : 0}%)</b></p>)}
          </div>
        </div>
        <div className="border-l border-[#183751] pl-5 xl:pl-3">
          <h3 className="mb-4 text-xs font-bold xl:mb-1.5">{t('web.activity.topDevices')}</h3>
          <div className="space-y-4 xl:space-y-1.5">
            {devices.map(([name, count], i) => (
              <div key={name}>
                <p className="flex text-xs xl:text-[11px]"><span className="truncate">{name}</span><b className="ml-auto shrink-0 pl-2 text-slate-400">{count} events</b></p>
                <div className="mt-2 h-1 rounded bg-[#193650] xl:mt-0.5"><div className="h-full rounded" style={{width: `${count / max * 100}%`, background: ['#22c55e', '#1680ff', '#8b5cf6', '#f59e0b', '#22d3ee'][i]}} /></div>
              </div>
            ))}
            {!devices.length ? <p className="text-xs text-slate-400">{t('web.activity.noDeviceEventsInThis')}</p> : null}
          </div>
        </div>
      </div>
    </section>
  );
}

function Insights({activeHour, maxHour, anomalies, trusted, hours, currentHour, onAnalytics}: {activeHour: number; maxHour: number; anomalies: number; trusted: number; hours: number[]; currentHour: number; onAnalytics: () => void}) {
  const {t, tx} = useI18n();
  const hour = new Date(2020, 1, 1, Math.max(0, activeHour)).toLocaleTimeString([], {hour: 'numeric'});
  const peak = Math.max(1, ...hours);
  return (
    <section className={`${panel} p-4 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:p-3`}>
      <div className="flex justify-between"><h2 className="font-bold xl:text-sm">{t('web.activity.eventInsights')}</h2><button onClick={onAnalytics} className="text-xs font-semibold text-blue-400">{t('web.activity.viewAnalytics')}</button></div>
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4 xl:mt-2 xl:shrink-0 xl:gap-2">
        <Insight icon={Activity} title={t('web.activity.mostActiveHour')} value={hour} helper={`${maxHour} events`} tone="blue" />
        <Insight icon={ShieldCheck} title={t('web.activity.securityScoreImpact')} value={`+${Math.max(0, 10 - anomalies)}`} helper={t('web.backup.good')} tone="green" />
        <Insight icon={ShieldAlert} title={t('web.activity.anomaliesDetected')} value={String(anomalies)} helper={t('web.activity.requiresReview')} tone="red" action={onAnalytics} />
        <Insight icon={ShieldCheck} title={t('web.activity.trustedLogins')} value={`${trusted}%`} helper={t('web.activity.ofAllLogins')} tone="green" />
      </div>
      <div className="mt-4 xl:mt-2 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col">
        <p className="mb-1 flex items-center justify-between text-[11px] text-slate-400"><span>{tx('Events by hour of day')}</span><span className="text-blue-300">{tx('now')}: {currentHour}:00</span></p>
        <div className="flex h-20 items-end gap-0.5 xl:h-auto xl:min-h-12 xl:max-h-40 xl:flex-1" role="img" aria-label="Events by hour of day">
          {hours.map((count, index) => (
            <div key={index} className="flex h-full flex-1 flex-col justify-end" title={`${index}:00 – ${count} events`}>
              <div className={`w-full rounded-t ${index === currentHour ? 'bg-blue-400' : index === activeHour && count > 0 ? 'bg-violet-400' : 'bg-violet-600/70'}`} style={{height: `${count ? Math.max(6, count / peak * 100) : 2}%`}} />
            </div>
          ))}
        </div>
        <div className="mt-0.5 flex justify-between text-[9px] text-slate-500"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>
      </div>
    </section>
  );
}

function Insight({icon: Icon, title, value, helper, tone, action}: {icon: any; title: string; value: string; helper: string; tone: string; action?: () => void}) {
  const color = tone === 'green' ? 'text-green-400' : tone === 'red' ? 'text-red-400' : 'text-blue-400';
  return (
    <button onClick={action} className="rounded-lg border border-[#1b3b59] p-3 text-left xl:p-2">
      <p className="truncate text-[10px]"><Icon className={`mr-2 inline h-4 w-4 ${color}`} />{title}</p>
      <b className="mt-5 block text-2xl xl:mt-1 xl:text-lg xl:leading-tight">{value}</b>
      <small className={color}>{helper}</small>
    </button>
  );
}
function Detail({label, value}: {label: string; value: string}) {
  return <p className="flex gap-4 border-t border-[#183751] pt-3"><span className="w-28 text-slate-400">{label}</span><b className="min-w-0 flex-1 break-all">{value}</b></p>;
}
