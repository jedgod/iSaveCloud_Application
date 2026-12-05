//apps/web/app/vault/page.tsx
'use client';

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import Link from 'next/link';
import {FileText, Fingerprint, Lock, RefreshCw, ShieldCheck} from 'lucide-react';
import {AppShell} from '../../components/app-shell';
import {liveRequest} from '@/lib/live-api-client';
import {useI18n} from '@/components/i18n-provider';

/**
 * Secure Vault: the account's protected records, read live from the API.
 *  - Device identifiers (IMEI, serial, EID, ICCID) exactly as the server returns them: already masked. The full values are never sent to the browser.
 *  - Ownership documents (receipts, invoices, warranty cards, ...) with their verification status.
 * Nothing here is invented: with no devices and no documents the vault is empty.
 */

type ApiDevice = {
  id: string;
  name: string;
  createdAt?: string;
  imei?: string;
  serialNumber?: string;
  registrationMetadata?: {
    registrationStatus?: string;
    imei1Masked?: string | null;
    imei2Masked?: string | null;
    serialNumberMasked?: string | null;
    eidMasked?: string | null;
    iccidMasked?: string | null;
  };
};
type ApiDocument = {id: string; deviceId: string | null; documentType: string; originalName: string; verificationStatus?: string; status?: string; createdAt: string};
type Bucket = 'verified' | 'review' | 'pending' | 'rejected';
type VaultRecord = {id: string; kind: 'identifier' | 'document'; title: string; value: string; device: string; at: string; bucket: Bucket; statusText: string};
type LiveState = 'live' | 'polling' | 'error';

const BUCKETS: Array<[Bucket, string, string]> = [['verified', 'Verified', '#22c55e'], ['review', 'In review', '#3b82f6'], ['pending', 'Needs action', '#f59e0b'], ['rejected', 'Rejected', '#ef4444']];
const STREAM_EVENTS = ['device.created', 'device.updated', 'device.registration.updated', 'ownership.document.created', 'ownership.document.updated'];
const POLL_MS = 20000;
const SPARK_DAYS = 14;
const MAX_DEVICES = 15; // ownership documents are listed per device; cap the fan-out

function bucketOf(status?: string): Bucket {
  const value = String(status || '').toUpperCase();
  if (value === 'VERIFIED') return 'verified';
  if (value === 'REJECTED') return 'rejected';
  if (['UNDER_REVIEW', 'PENDING_REVIEW', 'PROCESSING', 'UPLOADED'].includes(value)) return 'review';
  return 'pending';
}
function humanize(value: string) {
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
function ago(seconds: number) {
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)}m ago`;
}
function addedLabel(value: string) {
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return '—';
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000));
  if (minutes < 2) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  if (hours < 48) return 'Yesterday';
  return new Date(value).toLocaleDateString();
}
function recordsFrom(devices: ApiDevice[], documents: ApiDocument[]): VaultRecord[] {
  const out: VaultRecord[] = [];
  for (const device of devices) {
    const meta = device.registrationMetadata || {};
    const bucket = bucketOf(meta.registrationStatus);
    const statusText = meta.registrationStatus ? humanize(meta.registrationStatus) : 'Pending';
    const identifiers: Array<[string, string | null | undefined]> = [
      ['IMEI', meta.imei1Masked || device.imei],
      ['IMEI 2', meta.imei2Masked],
      ['Serial number', meta.serialNumberMasked || device.serialNumber],
      ['EID', meta.eidMasked],
      ['ICCID', meta.iccidMasked],
    ];
    for (const [label, value] of identifiers) {
      if (!value) continue;
      out.push({id: `${device.id}:${label}`, kind: 'identifier', title: `${device.name} · ${label}`, value, device: device.name, at: device.createdAt || '', bucket, statusText});
    }
  }
  const names = new Map(devices.map(device => [device.id, device.name]));
  for (const doc of documents) {
    const status = doc.verificationStatus || doc.status;
    out.push({id: `doc:${doc.id}`, kind: 'document', title: humanize(doc.documentType), value: doc.originalName, device: (doc.deviceId && names.get(doc.deviceId)) || '—', at: doc.createdAt, bucket: bucketOf(status), statusText: status ? humanize(status) : 'Uploaded'});
  }
  return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

export default function VaultPage(): React.JSX.Element {
  const {t, tx} = useI18n();
  const [devices, setDevices] = useState<ApiDevice[]>([]);
  const [documents, setDocuments] = useState<ApiDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [streamConnected, setStreamConnected] = useState(false);
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const knownIds = useRef<Set<string> | null>(null);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true); else setLoading(true);
    try {
      const deviceList = await liveRequest<ApiDevice[]>('/devices');
      const list = Array.isArray(deviceList) ? deviceList : [];
      const results = await Promise.allSettled(list.slice(0, MAX_DEVICES).map(device => liveRequest<{documents?: ApiDocument[]}>(`/devices/${encodeURIComponent(device.id)}/ownership-documents`)));
      const docs = results.flatMap(result => (result.status === 'fulfilled' ? result.value.documents || [] : []));
      const next = recordsFrom(list, docs);
      // Flag records that were not in the previous load, so something added while the page is open is visible.
      if (knownIds.current) {
        const added = next.filter(record => !knownIds.current!.has(record.id)).map(record => record.id);
        if (added.length) {
          setFreshIds(previous => new Set([...previous, ...added]));
          window.setTimeout(() => setFreshIds(previous => { const copy = new Set(previous); added.forEach(id => copy.delete(id)); return copy; }), 20000);
        }
      }
      knownIds.current = new Set(next.map(record => record.id));
      setDevices(list);
      setDocuments(docs);
      setUpdatedAt(Date.now());
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load the vault.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(id); }, []);
  useEffect(() => {
    const tick = () => { if (!document.hidden) void load(true); };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [load]);
  // Real-time: the API pushes device and ownership-document events for this user; refresh shortly after one arrives.
  useEffect(() => {
    if (typeof EventSource === 'undefined') return undefined;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const source = new EventSource('/api/events', {withCredentials: true});
    const refresh = () => { if (debounce) return; debounce = setTimeout(() => { debounce = null; void load(true); }, 800); };
    source.onopen = () => setStreamConnected(true);
    source.onerror = () => setStreamConnected(false);
    source.addEventListener('connected', () => setStreamConnected(true));
    source.addEventListener('heartbeat', () => setStreamConnected(true));
    STREAM_EVENTS.forEach(name => source.addEventListener(name, refresh));
    return () => { if (debounce) clearTimeout(debounce); source.close(); };
  }, [load]);

  const records = useMemo(() => recordsFrom(devices, documents), [devices, documents]);
  const counts = useMemo(() => {
    const result: Record<Bucket, number> = {verified: 0, review: 0, pending: 0, rejected: 0};
    records.forEach(record => { result[record.bucket] += 1; });
    return result;
  }, [records]);
  const identifiers = records.filter(record => record.kind === 'identifier').length;
  const docCount = records.length - identifiers;
  const devicesWithProof = useMemo(() => new Set(documents.map(doc => doc.deviceId).filter(Boolean)).size, [documents]);
  const coverage = devices.length ? Math.round((devicesWithProof / devices.length) * 100) : 0;
  const series = useMemo(() => {
    const dayMs = 86400000, end = new Date().setHours(23, 59, 59, 999), start = end - SPARK_DAYS * dayMs;
    const buckets = Array<number>(SPARK_DAYS).fill(0);
    records.forEach(record => { const at = new Date(record.at).getTime(); if (!Number.isNaN(at) && at > start && at <= end) buckets[Math.min(SPARK_DAYS - 1, Math.floor((at - start) / dayMs))] += 1; });
    return buckets;
  }, [records]);
  const needsAttention = records.filter(record => record.bucket === 'pending' || record.bucket === 'rejected');
  const liveState: LiveState = error ? 'error' : streamConnected ? 'live' : 'polling';
  const secondsAgo = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;

  let cursor = 0;
  const stops = records.length ? BUCKETS.map(([key, , color]) => { const start = cursor; cursor += (counts[key] / records.length) * 100; return `${color} ${start}% ${cursor}%`; }).join(',') : '#193650 0 100%';

  return (
    <AppShell backgroundClassName="bg-slate-950 text-white" contentClassName="mx-auto flex max-w-7xl flex-col gap-6 p-4 md:p-8 xl:h-screen xl:max-w-none xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3">
      <header className="flex flex-col justify-between gap-3 rounded-4xl border border-white/10 bg-linear-to-br from-amber-950 via-slate-900 to-rose-950 p-6 md:p-8 xl:shrink-0 xl:flex-row xl:items-center xl:gap-3 xl:rounded-xl xl:px-4 xl:py-2.5">
        <div className="min-w-0">
          <p className="text-sm font-bold uppercase tracking-[0.2em] text-amber-200 xl:text-[10px] xl:tracking-[0.18em]">{t('web.vault.encryptedSensitiveRecords')}</p>
          <h1 className="mt-3 text-3xl font-black md:text-5xl xl:mt-0 xl:text-xl">{t('web.vault.vault')}</h1>
          <p className="mt-3 max-w-3xl text-slate-300 xl:mt-0 xl:hidden xl:text-xs 2xl:block">{t('web.vault.protectDeviceIdentifiersOwnershipProof')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/receipts" className="inline-flex items-center gap-1 rounded-xl border border-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/10"><FileText size={14} /> {tx('Receipt Vault')}</Link>
          <LivePill state={liveState} secondsAgo={secondsAgo} refreshing={refreshing} onRefresh={() => void load(true)} />
        </div>
      </header>

      {error ? <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-200 xl:shrink-0 xl:py-1">{error}</p> : null}

      <section className="grid gap-4 sm:grid-cols-2 xl:shrink-0 xl:grid-cols-4 xl:gap-2.5">
        <Card title={tx('Protected records')}>
          <div className="flex items-center gap-3">
            <b className="text-4xl font-black xl:text-2xl xl:leading-none">{records.length}</b>
            <div className="min-w-0 flex-1"><Sparkline series={series} /><p className="text-[10px] text-slate-500">{tx('Added, last 14 days')}</p></div>
          </div>
        </Card>
        <Card title={tx('Verification status')}>
          <div className="flex items-center gap-3">
            <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full p-2 xl:h-14 xl:w-14 xl:p-1.5" style={{background: `conic-gradient(${stops})`}}>
              <div className="grid h-full w-full place-items-center rounded-full bg-slate-950 text-sm font-black xl:text-xs">{records.length ? `${Math.round((counts.verified / records.length) * 100)}%` : '—'}</div>
            </div>
            <ul className="min-w-0 flex-1 space-y-0.5 text-[11px]">
              {BUCKETS.map(([key, label, color]) => <li key={key} className="flex items-center gap-1.5"><i className="h-2 w-2 shrink-0 rounded-full" style={{background: color}} /><span className="truncate text-slate-300">{tx(label)}</span><b className="ml-auto">{counts[key]}</b></li>)}
            </ul>
          </div>
        </Card>
        <Card title={tx('By type')}>
          <div className="space-y-2 xl:space-y-1">
            <Bar label={tx('Device identifiers')} value={identifiers} max={Math.max(1, identifiers, docCount)} color="#f59e0b" />
            <Bar label={tx('Ownership documents')} value={docCount} max={Math.max(1, identifiers, docCount)} color="#38bdf8" />
          </div>
        </Card>
        <Card title={tx('Ownership proof coverage')}>
          <div className="flex items-center gap-3">
            <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full p-2 xl:h-14 xl:w-14 xl:p-1.5" style={{background: `conic-gradient(#22c55e 0 ${coverage}%, #193650 ${coverage}% 100%)`}}>
              <div className="grid h-full w-full place-items-center rounded-full bg-slate-950 text-sm font-black xl:text-xs">{coverage}%</div>
            </div>
            <p className="text-xs text-slate-300 xl:text-[11px]">{devicesWithProof} {tx('of')} {devices.length} {tx('devices have at least one ownership document')}</p>
          </div>
        </Card>
      </section>

      <section className="grid gap-6 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-2.5 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col rounded-3xl border border-white/10 bg-white/4 p-5 xl:min-h-0 xl:rounded-xl xl:p-0">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 xl:shrink-0 xl:border-b xl:border-white/10 xl:px-4 xl:py-2">
            <h2 className="text-xl font-black xl:text-sm">{t('web.vault.vaultRecords')}</h2>
            <span className="truncate text-xs text-slate-500">{tx('Values are masked by the server; full values never reach this page.')}</span>
          </div>
          <div className="mt-5 overflow-x-auto xl:mt-0 xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            <table className="w-full min-w-[720px] text-left text-xs xl:min-w-0">
              <thead className="sticky top-0 z-10 bg-slate-950 text-slate-400">
                <tr>{[tx('Record'), tx('Type'), tx('Value (masked)'), tx('Device'), tx('Added'), tx('Status')].map(label => <th key={label} className={`px-4 py-3 font-medium uppercase xl:px-3 xl:py-1.5 ${label === tx('Type') ? 'xl:hidden 2xl:table-cell' : ''}`}>{label}</th>)}</tr>
              </thead>
              <tbody>
                {records.map(record => (
                  <tr key={record.id} className={`border-t border-white/10 ${freshIds.has(record.id) ? 'bg-amber-400/10' : ''}`}>
                    <td className="px-4 py-3 xl:px-3 xl:py-1.5"><span className="flex items-center gap-2">{record.kind === 'identifier' ? <Fingerprint className="h-4 w-4 shrink-0 text-amber-300" /> : <FileText className="h-4 w-4 shrink-0 text-sky-300" />}<b className="truncate xl:max-w-56">{record.title}</b>{freshIds.has(record.id) ? <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[9px] font-black text-slate-950">{tx('NEW')}</span> : null}</span></td>
                    <td className="px-4 py-3 text-slate-300 xl:hidden xl:px-3 xl:py-1.5 2xl:table-cell">{record.kind === 'identifier' ? tx('Device identifier') : tx('Ownership proof')}</td>
                    <td className="px-4 py-3 font-mono text-slate-300 xl:px-3 xl:py-1.5"><span className="block max-w-56 truncate">{record.value}</span></td>
                    <td className="px-4 py-3 text-slate-300 xl:px-3 xl:py-1.5"><span className="block max-w-32 truncate">{record.device}</span></td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-400 xl:px-3 xl:py-1.5">{addedLabel(record.at)}</td>
                    <td className="px-4 py-3 xl:px-3 xl:py-1.5"><StatusChip bucket={record.bucket} text={record.statusText} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && !records.length ? (
              <div className="p-10 text-center xl:p-6">
                <Lock className="mx-auto h-8 w-8 text-slate-600" />
                <p className="mt-3 text-sm font-semibold">{tx('No protected records yet')}</p>
                <p className="mt-1 text-xs text-slate-500">{tx('Register a device and upload its proof of ownership to see its identifiers and documents here.')}</p>
                <Link href="/register-device" className="mt-3 inline-block rounded-lg bg-amber-400 px-4 py-2 text-xs font-black text-slate-950">{tx('Register a device')}</Link>
              </div>
            ) : null}
            {loading ? <p className="p-10 text-center text-sm text-slate-400 xl:p-6">{tx('Loading your vault…')}</p> : null}
          </div>
        </div>

        <aside className="flex min-h-0 flex-col gap-4 xl:gap-2.5 xl:overflow-y-auto">
          <div className="rounded-3xl border border-white/10 bg-white/4 p-5 xl:shrink-0 xl:rounded-xl xl:p-3">
            <h2 className="text-xl font-black xl:text-sm">{tx('Needs attention')}</h2>
            <div className="mt-4 space-y-2 xl:mt-1.5 xl:space-y-1">
              {needsAttention.slice(0, 5).map(record => (
                <div key={record.id} className="flex items-center gap-2 rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-xs xl:py-1.5">
                  <span className="min-w-0 flex-1"><b className="block truncate">{record.title}</b><small className="text-slate-500">{record.statusText}</small></span>
                  <StatusChip bucket={record.bucket} text={tx(record.bucket === 'rejected' ? 'Rejected' : 'Action needed')} />
                </div>
              ))}
              {!needsAttention.length ? <p className="flex items-center gap-2 text-xs text-emerald-300"><ShieldCheck className="h-4 w-4" />{tx('Nothing needs your attention.')}</p> : null}
            </div>
          </div>
          <div className="rounded-3xl border border-white/10 bg-white/4 p-5 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:rounded-xl xl:p-3">
            <h2 className="text-xl font-black xl:text-sm">{t('web.vault.securityControls')}</h2>
            <ul className="mt-4 space-y-2 text-xs text-slate-300 xl:mt-1.5 xl:space-y-1.5">
              <li className="rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 xl:py-1.5">{tx('Device identifiers are stored encrypted and are shown masked.')}</li>
              <li className="rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 xl:py-1.5">{tx('Full values are never sent to your browser.')}</li>
              <li className="rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 xl:py-1.5">{tx('Revealing a full value needs a step-up check that is not available on the web yet.')}</li>
            </ul>
          </div>
        </aside>
      </section>
    </AppShell>
  );
}

/** Honest connection state: LIVE only while the server event stream is connected. */
function LivePill({state, secondsAgo, refreshing, onRefresh}: {state: LiveState; secondsAgo: number | null; refreshing: boolean; onRefresh: () => void}) {
  const {tx} = useI18n();
  const style = {
    live: {dot: 'bg-green-400', text: 'text-green-300', border: 'border-green-500/30', label: 'LIVE', title: 'Connected to the live event stream; new records appear within about a second.'},
    polling: {dot: 'bg-amber-400', text: 'text-amber-300', border: 'border-amber-500/30', label: 'POLLING', title: 'The live stream is not connected; checking every 20 seconds.'},
    error: {dot: 'bg-red-400', text: 'text-red-300', border: 'border-red-500/30', label: 'OFFLINE', title: 'The last refresh failed; retrying.'},
  }[state];
  return (
    <div className={`flex w-fit shrink-0 items-center gap-2 rounded-lg border ${style.border} bg-slate-950/60 px-3 py-1.5 text-xs`} title={tx(style.title)}>
      <span className="relative flex h-2.5 w-2.5">
        {state !== 'error' ? <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${style.dot}`} /> : null}
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${style.dot}`} />
      </span>
      <b className={`tracking-wide ${style.text}`}>{style.label}</b>
      <span className="text-slate-400">{secondsAgo === null ? tx('loading…') : `${tx('Updated')} ${ago(secondsAgo)}`}</span>
      <button onClick={onRefresh} aria-label={tx('Refresh now')} title={tx('Refresh now')} className="rounded p-0.5 text-slate-300 hover:bg-white/10"><RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /></button>
    </div>
  );
}

function Card({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <article className="rounded-3xl border border-white/10 bg-white/4 p-5 xl:rounded-xl xl:px-3 xl:py-2">
      <p className="text-xs font-bold uppercase tracking-[0.15em] text-amber-200 xl:mb-1 xl:text-[10px]">{title}</p>
      <div className="mt-3 xl:mt-0">{children}</div>
    </article>
  );
}
function Bar({label, value, max, color}: {label: string; value: number; max: number; color: string}) {
  return (
    <div>
      <p className="flex text-xs xl:text-[11px]"><span className="truncate text-slate-300">{label}</span><b className="ml-auto pl-2">{value}</b></p>
      <div className="mt-1 h-1.5 rounded bg-[#193650] xl:mt-0.5"><div className="h-full rounded transition-all duration-500" style={{width: `${(value / max) * 100}%`, background: color}} /></div>
    </div>
  );
}
function Sparkline({series}: {series: number[]}) {
  const max = Math.max(1, ...series), width = 200, height = 40, step = width / (series.length - 1);
  const points = series.map((value, index) => `${(index * step).toFixed(1)},${(height - 4 - (value / max) * (height - 8)).toFixed(1)}`).join(' ');
  return (
    <svg className="h-8 w-full xl:h-7" viewBox="0 0 200 40" preserveAspectRatio="none" role="img" aria-label={`Records added per day: ${series.join(', ')}`}>
      <polygon fill="#f59e0b" opacity=".14" points={`0,${height} ${points} ${width},${height}`} />
      <polyline fill="none" stroke="#f59e0b" strokeWidth="2" vectorEffect="non-scaling-stroke" points={points} />
    </svg>
  );
}
function StatusChip({bucket, text}: {bucket: Bucket; text: string}) {
  const color = BUCKETS.find(item => item[0] === bucket)?.[2] || '#94a3b8';
  return <span className="whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold" style={{borderColor: `${color}66`, color, background: `${color}14`}}>{text}</span>;
}
