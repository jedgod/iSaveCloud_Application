'use client';

import Link from 'next/link';
import {useCallback, useEffect, useMemo, useState} from 'react';
import type {ElementType} from 'react';
import {Bell, Check, Cloud, Globe, Minus, Search, Smartphone, Users} from 'lucide-react';
import {Modal, call} from './AutomationRowMenu';

type Status = 'connected' | 'attention' | 'not_connected' | 'unavailable';
type Item = {
  id: string; group: string; name: string; description: string; status: Status; statusLabel: string; account: string | null; lastSyncAt: string | null;
  permissions: Array<{label: string; granted: boolean}>; triggers: string[]; actions: string[]; usedBy?: number; canTest: boolean; canReconnect: boolean; canDisconnect: boolean; manageHref: string | null; note: string;
};
type Group = {key: string; label: string};
type Result = {ok: boolean; checkedAt: string; message: string};
type Filter = 'all' | 'connected' | 'attention' | 'not_connected';

const GROUP_ICON: Record<string, ElementType> = {cloud: Cloud, devices: Smartphone, notifications: Bell, family: Users, external: Globe};
const PILL: Record<Status, string> = {
  connected: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', attention: 'border-amber-400/40 bg-amber-500/10 text-amber-300',
  not_connected: 'border-slate-400/40 bg-slate-500/10 text-slate-300', unavailable: 'border-slate-500/40 bg-slate-500/5 text-slate-400',
};
const FILTERS: Array<{key: Filter; label: string}> = [{key: 'all', label: 'All'}, {key: 'connected', label: 'Connected'}, {key: 'attention', label: 'Needs attention'}, {key: 'not_connected', label: 'Not connected'}];
const when = (value: string | null) => (value ? new Date(value).toLocaleString([], {month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'}) : 'Never');
const btn = 'rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Integrations: what your automations can use. Devices, notification channels and trusted contacts come from your account.
 * Cloud and external services are listed but not connectable yet, and the page says so. Provider tokens and API secrets are never sent to the browser.
 */
export function UserIntegrations(): React.JSX.Element {
  const [data, setData] = useState<{groups: Group[]; items: Item[]} | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [testing, setTesting] = useState('');
  const [testError, setTestError] = useState('');

  const load = useCallback(async () => {
    try { setData(await call<{groups: Group[]; items: Item[]}>('/automation-integrations')); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Integrations are unavailable.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => {
    const out = {all: 0, connected: 0, attention: 0, not_connected: 0};
    for (const item of data?.items ?? []) { out.all += 1; if (item.status !== 'unavailable') out[item.status] += 1; else out.not_connected += 1; }
    return out;
  }, [data]);
  const visible = (item: Item) => (filter === 'all' || item.status === filter || (filter === 'not_connected' && item.status === 'unavailable'))
    && (!query.trim() || `${item.name} ${item.description} ${item.account ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const open = (data?.items ?? []).find(item => item.id === openId) ?? null;

  async function test(item: Item) {
    setTesting(item.id); setTestError('');
    try {
      const out = await call<Result>('/automation-integrations/test', {method: 'POST', body: {id: item.id}});
      setResults(current => ({...current, [item.id]: out}));
    } catch (cause) { setTestError(cause instanceof Error ? cause.message : 'The test could not run.'); }
    finally { setTesting(''); }
  }

  if (error) return <p role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-4 text-sm text-rose-100">{error} <button type="button" onClick={() => void load()} className="ml-2 font-semibold underline">Try again</button></p>;
  if (!data) return <p className="py-16 text-center text-sm text-slate-400">Loading integrations…</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1b3b59] bg-[#07192d] p-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
          <input type="search" aria-label="Search integrations" placeholder="Search integrations…" value={query} onChange={event => setQuery(event.target.value)} className="w-full rounded-lg border border-[#31516d] bg-[#04101e] py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-500" />
        </div>
        <div role="group" aria-label="Filter by connection" className="flex flex-wrap gap-1">
          {FILTERS.map(item => <button key={item.key} type="button" aria-pressed={filter === item.key} onClick={() => setFilter(item.key)} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${filter === item.key ? 'border-violet-400 bg-violet-600 text-white' : 'border-[#31516d] text-slate-300 hover:bg-white/10'}`}>{item.label} <span className="opacity-70">{counts[item.key]}</span></button>)}
        </div>
      </div>

      {data.groups.map(group => {
        const items = data.items.filter(item => item.group === group.key && visible(item));
        if (!items.length) return null;
        const Icon = GROUP_ICON[group.key] ?? Cloud;
        return (
          <section key={group.key} aria-labelledby={`integ-${group.key}`}>
            <h2 id={`integ-${group.key}`} className="mb-1.5 flex items-center gap-2 text-sm font-bold"><Icon aria-hidden="true" className="h-4 w-4 text-violet-300" /> {group.label}</h2>
            <ul className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">
              {items.map(item => {
                const result = results[item.id];
                return (
                  <li key={item.id} className={`flex flex-col gap-2 rounded-xl border border-[#1b3b59] bg-[#07192d] p-3 ${item.status === 'unavailable' ? 'opacity-70' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-bold">{item.name}</h3>
                        <p className="truncate text-xs text-slate-400">{item.description}</p>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PILL[item.status]}`}>{item.statusLabel}</span>
                    </div>
                    <p className="truncate text-xs text-slate-300">{item.account ?? (item.status === 'unavailable' ? 'No account connected' : '—')}{item.lastSyncAt ? ` · synced ${when(item.lastSyncAt)}` : ''}</p>
                    {result ? <p role="status" className={`text-xs ${result.ok ? 'text-emerald-300' : 'text-amber-300'}`}>{result.ok ? 'Test passed' : 'Test failed'}: {result.message}</p> : null}
                    <div className="mt-auto flex flex-wrap gap-2">
                      <button type="button" className={btn} onClick={() => setOpenId(item.id)}>Details</button>
                      <button type="button" className={btn} disabled={!item.canTest || testing === item.id} onClick={() => void test(item)} title={item.canTest ? 'Checks this connection without sending anything' : 'Not connected'}>{testing === item.id ? 'Testing…' : 'Test connection'}</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {data.items.filter(visible).length === 0 ? <p className="rounded-xl border border-dashed border-white/15 px-4 py-10 text-center text-sm text-slate-300">No integrations match.</p> : null}
      <p className="text-[11px] text-slate-500">Tokens and API secrets are never sent to your browser. A connection test only checks status; it does not send a message or a device command.</p>

      {open ? (
        <Modal title={open.name} onClose={() => { setOpenId(null); setTestError(''); }} footer={<button type="button" className={btn} onClick={() => { setOpenId(null); setTestError(''); }}>Close</button>}>
          <div className="flex flex-wrap items-center gap-2"><span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PILL[open.status]}`}>{open.statusLabel}</span><span className="text-xs text-slate-400">{open.description}</span></div>
          <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-slate-400">Account connected</dt><dd>{open.account ?? 'None'}</dd>
            <dt className="text-slate-400">Last synchronization</dt><dd>{open.status === 'unavailable' ? 'Never' : when(open.lastSyncAt)}</dd>
            {open.usedBy !== undefined ? <><dt className="text-slate-400">Used by</dt><dd>{open.usedBy} active workflow{open.usedBy === 1 ? '' : 's'}</dd></> : null}
          </dl>
          <div>
            <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{open.status === 'unavailable' ? 'Permissions it would ask for' : 'Permissions granted'}</h4>
            <ul className="mt-1 space-y-1 text-sm">{open.permissions.map(item => <li key={item.label} className="flex items-center gap-2">{item.granted ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-emerald-300" /> : <Minus aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />}<span className={item.granted ? '' : 'text-slate-400'}>{item.label}{item.granted ? '' : open.status === 'unavailable' ? '' : ' · off'}</span></li>)}</ul>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Available triggers</h4>{open.triggers.length ? <ul className="mt-1 space-y-0.5 text-xs">{open.triggers.map(item => <li key={item}>{item}</li>)}</ul> : <p className="mt-1 text-xs text-slate-500">None</p>}</div>
            <div><h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Available actions</h4>{open.actions.length ? <ul className="mt-1 space-y-0.5 text-xs">{open.actions.map(item => <li key={item}>{item}</li>)}</ul> : <p className="mt-1 text-xs text-slate-500">None</p>}</div>
          </div>
          <p className="text-xs text-slate-300">{open.note}</p>
          {results[open.id] ? <p role="status" className={`rounded-lg border p-2 text-xs ${results[open.id].ok ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100' : 'border-amber-400/40 bg-amber-500/10 text-amber-100'}`}>{results[open.id].ok ? 'Test passed' : 'Test failed'}: {results[open.id].message} <span className="text-slate-400">({when(results[open.id].checkedAt)})</span></p> : null}
          {testError ? <p role="alert" className="text-xs text-rose-300">{testError}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={!open.canTest || testing === open.id} onClick={() => void test(open)}>{testing === open.id ? 'Testing…' : 'Test connection'}</button>
            <button type="button" className={btn} disabled={!open.canReconnect} title={open.canReconnect ? undefined : 'Not available for this integration'}>Reconnect</button>
            <button type="button" className={btn} disabled={!open.canDisconnect} title={open.canDisconnect ? undefined : 'Not available for this integration'}>Disconnect</button>
            {open.manageHref ? <Link href={open.manageHref} className={btn}>Manage</Link> : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
