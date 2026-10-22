'use client';

import GeoScopeBar from '@/components/admin/geo-scope-bar';
import {readGeoScope, withGeo} from '@/lib/geo-scope';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Bell, CircleAlert, CircleCheck, Download, FileText, Flag, Lock, MoreHorizontal, Search, Settings, UserRound} from 'lucide-react';
import AdminShell, {initials} from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';
import s from './audit.module.css';

type Severity = 'Info' | 'Warning' | 'Critical';
type AuditEvent = {
  id: string;
  time: string;
  actor: {name: string | null; email: string | null};
  action: string;
  type: string;
  target: string | null;
  source: string;
  ip: string | null;
  result: 'Success' | 'Failed';
  severity: Severity;
  detail: Record<string, unknown>;
};
type Filters = {days?: number; actor?: string; type?: string; result?: string; severity?: string; q?: string};
type Saved = {id: string; name: string; filters: Filters; alert: boolean; matches24h: number | null; builtin?: boolean};
type Kpi = {value: number; change: number | null};
type Overview = {
  total: number;
  page: number;
  size: number;
  events: AuditEvent[];
  kpis: {eventsToday: Kpi; adminActions: Kpi; policyChanges: Kpi; flagged: Kpi};
  series: {day: string; total: number; admin: number; policy: number; flagged: number}[];
  actors: {value: string; label: string}[];
  types: string[];
  saved: Saved[];
};
type Dialog = {kind: 'event'; event: AuditEvent} | {kind: 'save'; alert: boolean} | null;

const SERIES = [
  {key: 'total', label: 'Total Events', color: '#1a73e8'},
  {key: 'admin', label: 'Admin Actions', color: '#12ad9c'},
  {key: 'policy', label: 'Policy Changes', color: '#f3a500'},
  {key: 'flagged', label: 'Flagged Events', color: '#e5303a'},
] as const;
const BUILT_IN: Saved[] = [
  {id: 'b1', name: 'Failed events', filters: {result: 'Failed', days: 30}, alert: false, matches24h: null, builtin: true},
  {id: 'b2', name: 'Policy changes (7 days)', filters: {type: 'Policy change', days: 7}, alert: false, matches24h: null, builtin: true},
  {id: 'b3', name: 'High severity events', filters: {severity: 'Warning,Critical', days: 7}, alert: false, matches24h: null, builtin: true},
];
const RANGES: [number, string][] = [
  [1, 'Last 24 hours'],
  [7, 'Last 7 days'],
  [30, 'Last 30 days'],
  [90, 'Last 90 days'],
];

function describeFilters(filters: Filters) {
  const parts: string[] = [];
  if (filters.result) parts.push(`Result: ${filters.result}`);
  if (filters.type) parts.push(`Type: ${filters.type}`);
  if (filters.severity) parts.push(`Severity: ${filters.severity.replace(',', ', ')}`);
  if (filters.actor) parts.push(`Actor: ${filters.actor}`);
  if (filters.q) parts.push(`Search: “${filters.q}”`);
  parts.push(RANGES.find(([days]) => days === (filters.days ?? 7))?.[1] ?? 'Last 7 days');
  return parts.join(' · ');
}
function change(value: number | null, badWhenUp: boolean) {
  if (value === null) return {cls: s.info, text: 'no prior data'};
  if (Math.abs(value) < 0.5) return {cls: s.info, text: '0%'};
  const up = value > 0;
  return {cls: up === badWhenUp ? s.failed : s.ok, text: `${up ? '↑' : '↓'} ${Math.abs(value).toFixed(0)}%`};
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(withGeo(`/api/operations/${path}`, method === 'GET' ? readGeoScope() : {countryCode: '', regionCode: ''}), {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Faudit');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || (response.status === 403 ? 'Administrator access is required.' : 'Unable to complete the operation.'));
  return result;
}
function queryString(filters: Filters, extra: Record<string, string | number> = {}) {
  const params = new URLSearchParams();
  Object.entries({...filters, ...extra}).forEach(([key, value]) => {
    if (value !== undefined && value !== '') params.set(key, String(value));
  });
  return params.toString();
}

function TrendChart({series}: {series: Overview['series']}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 760;
  const H = 210;
  const pad = {l: 44, r: 12, t: 10, b: 26};
  const rawMax = Math.max(...series.map(point => point.total), 4);
  const unit = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = [1, 2, 2.5, 5, 10].map(step => step * unit).find(value => value >= rawMax * 1.05) || rawMax * 1.1;
  const x = (index: number) => pad.l + (series.length > 1 ? (index / (series.length - 1)) * (W - pad.l - pad.r) : (W - pad.l - pad.r) / 2);
  const y = (value: number) => pad.t + (1 - value / max) * (H - pad.t - pad.b);
  const line = (key: (typeof SERIES)[number]['key']) => series.map((point, index) => `${index ? 'L' : 'M'}${x(index)},${y(point[key])}`).join('');
  const every = Math.max(1, Math.round(series.length / 8));
  return (
    <div className={s.chartWrap}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Audit events per day"
        onMouseLeave={() => setHover(null)}
        onMouseMove={event => {
          const box = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - box.left) / box.width) * W;
          const index = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (series.length - 1));
          setHover(index >= 0 && index < series.length ? index : null);
        }}>
        {[0, 0.25, 0.5, 0.75, 1].map(tick => (
          <g key={tick}>
            <line x1={pad.l} x2={W - pad.r} y1={y(max * tick)} y2={y(max * tick)} stroke="#e8edf5" />
            <text x={pad.l - 8} y={y(max * tick) + 4} textAnchor="end" fontSize="11" fill="#5d6d86">
              {Math.round(max * tick).toLocaleString()}
            </text>
          </g>
        ))}
        <path d={`${line('total')}L${x(series.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill="#1a73e8" opacity="0.1" />
        {SERIES.map(item => (
          <g key={item.key}>
            <path d={line(item.key)} fill="none" stroke={item.color} strokeWidth="2" />
            {series.map((point, index) => (
              <circle key={point.day} cx={x(index)} cy={y(point[item.key])} r="3" fill={item.color} />
            ))}
          </g>
        ))}
        {series.map((point, index) =>
          index % every === 0 ? (
            <text key={point.day} x={x(index)} y={H - 6} textAnchor={index === 0 ? 'start' : index > series.length - every ? 'end' : 'middle'} fontSize="11" fill="#5d6d86">
              {new Date(`${point.day}T00:00:00`).toLocaleDateString([], {month: 'short', day: 'numeric'})}
            </text>
          ) : null,
        )}
        {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="#132341" strokeOpacity="0.3" /> : null}
      </svg>
      {hover !== null && series[hover] ? (
        <div className={s.tip} style={{left: `${Math.min(70, Math.max(2, (x(hover) / W) * 100 - 8))}%`}}>
          <b>{new Date(`${series[hover]!.day}T00:00:00`).toLocaleDateString([], {dateStyle: 'medium'})}</b>
          {SERIES.map(item => (
            <div key={item.key}>
              <span style={{color: item.color}}>●</span> {item.label}: {series[hover]![item.key].toLocaleString()}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function AuditLogsPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [me, setMe] = useState<{name: string} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [filters, setFilters] = useState<Filters>({days: 7});
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(10);
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState({x: 0, y: 0, up: false});
  const [savedMenu, setSavedMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  // The top-bar search is the text filter; apply it shortly after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters(current => {
        const next = {...current};
        if (searchText.trim()) next.q = searchText.trim();
        else delete next.q;
        return JSON.stringify(next) === JSON.stringify(current) ? current : next;
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [searchText]);
  useEffect(() => setPage(0), [filters, size]);

  const load = useCallback(async () => {
    setError('');
    try {
      const [overview, summary] = await Promise.all([api(`audit-logs?${queryString(filters, {page, size})}`), api('summary')]);
      setData(overview);
      setMe({name: summary.user?.name || 'Administrator'});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [filters, page, size]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const close = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-menu-root]')) return;
      setRowMenu(null);
      setSavedMenu(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRowMenu(null);
        setSavedMenu(null);
        setDialog(null);
      }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', key);
    };
  }, []);

  const setFilter = (key: keyof Filters, value: string) =>
    setFilters(current => {
      const next: Filters = {...current};
      if (value === '') delete next[key];
      else if (key === 'days') next.days = Number(value);
      else (next as Record<string, string>)[key] = value;
      return next;
    });
  const applySaved = (saved: Saved) => {
    setFilters({days: 7, ...saved.filters});
    setSearchText(saved.filters.q ?? '');
    notify(`Applied “${saved.name}”.`);
  };

  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const pageNumbers = useMemo(() => {
    const numbers = new Set([0, pageCount - 1, page - 1, page, page + 1]);
    return Array.from(numbers).filter(n => n >= 0 && n < pageCount).sort((a, b) => a - b);
  }, [pageCount, page]);
  const savedAll = useMemo(() => [...(data?.saved ?? []), ...BUILT_IN], [data]);
  const customized = Boolean(filters.actor || filters.type || filters.result || filters.severity || filters.q || (filters.days ?? 7) !== 7);

  async function exportCsv() {
    try {
      const rows: AuditEvent[] = [];
      for (let p = 0; p < 20; p += 1) {
        const batch: Overview = await api(`audit-logs?${queryString(filters, {page: p, size: 100})}`);
        rows.push(...batch.events);
        if (rows.length >= batch.total || !batch.events.length) break;
      }
      const lines = [
        ['Timestamp', 'Actor', 'Actor email', 'Action', 'Type', 'Target', 'Source', 'IP', 'Result', 'Severity'],
        ...rows.map(e => [e.time, e.actor.name ?? '', e.actor.email ?? '', e.action, e.type, e.target ?? '', e.source, e.ip ?? '', e.result, e.severity]),
      ];
      const blob = new Blob([lines.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n')], {type: 'text/csv'});
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'audit-logs.csv';
      link.click();
      URL.revokeObjectURL(link.href);
      notify(`Exported ${rows.length} events${rows.length >= 2000 ? ' (first 2,000)' : ''}.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to export logs.');
    }
  }

  async function submitSave(form: FormData, alert: boolean) {
    setBusy(true);
    setFormError('');
    try {
      await api('audit-saved', 'POST', {name: String(form.get('name') || '').trim(), filters, alert});
      setDialog(null);
      await load();
      notify(alert ? 'Alert rule saved and recorded in the audit trail.' : 'Search saved.');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }
  async function removeSaved(item: Saved) {
    try {
      await api(`audit-saved/${encodeURIComponent(item.id)}`, 'DELETE');
      await load();
      notify(`Removed “${item.name}”.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to remove it.');
    }
  }

  const kpiCards = [
    {label: 'Events Today', kpi: data?.kpis.eventsToday, icon: FileText, bg: '#e4eefc', fg: '#2a5db8', badWhenUp: false},
    {label: 'Admin Actions', kpi: data?.kpis.adminActions, icon: UserRound, bg: '#dff1fb', fg: '#1976a8', badWhenUp: false},
    {label: 'Policy Changes', kpi: data?.kpis.policyChanges, icon: Settings, bg: '#fff1dc', fg: '#d98a00', badWhenUp: true},
    {label: 'Flagged Events', kpi: data?.kpis.flagged, icon: Flag, bg: '#fde4e5', fg: '#c63a3f', badWhenUp: true},
  ];

  return (
    <AdminShell
      active="audit"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? 'Admin' : 'Verifying access'}
      alerts={data?.saved.filter(item => item.alert && (item.matches24h ?? 0) > 0).length ?? 0}
      search={searchText}
      onSearch={setSearchText}
      searchLabel="Search users, files, settings, or audit logs…"
      onBell={() => {
        const hot = (data?.saved ?? []).filter(item => item.alert && (item.matches24h ?? 0) > 0);
        notify(hot.length ? hot.map(item => `${item.name}: ${item.matches24h}`).join(' · ') + ' matching events in the last 24 hours.' : 'No alert rules have matched in the last 24 hours.');
      }}>
      <GeoScopeBar scope={readGeoScope()} page="audit" />
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Audit Logs</h1>
            <p>Search and review administrative and security activity</p>
          </div>
          <div className={u.actions}>
            <button className={u.btn} disabled={!data || !total} onClick={() => void exportCsv()}>
              <Download size={16} /> Export Logs
            </button>
            <button
              className={`${u.btn} ${u.primary}`}
              disabled={!data}
              onClick={() => {
                setFormError('');
                setDialog({kind: 'save', alert: true});
              }}>
              <Bell size={16} /> Create Alert
            </button>
          </div>
        </div>

        {error ? (
          <div className={u.error} role="alert">
            {error}{' '}
            <button className={u.link} onClick={() => void load()}>
              Retry
            </button>
          </div>
        ) : null}

        <div className={u.kpis}>
          {kpiCards.map(({label, kpi, icon: Icon, bg, fg, badWhenUp}) => {
            const c = change(kpi?.change ?? null, badWhenUp);
            return (
              <div key={label} className={`${u.card} ${u.kpi}`}>
                <div className={u.kpiIcon} style={{background: bg, color: fg, width: 54, height: 54, borderRadius: '50%'}}>
                  <Icon size={24} />
                </div>
                <div>
                  <span>{label}</span>
                  <strong>{loading || !kpi ? '—' : kpi.value.toLocaleString()}</strong>
                  <small>
                    <span className={`${s.result} ${c.cls}`} style={{padding: '1px 8px', fontSize: 11}}>
                      {c.text}
                    </span>{' '}
                    vs. previous 24 hours
                  </small>
                </div>
              </div>
            );
          })}
        </div>

        <section className={u.card} style={{marginBottom: 12}} aria-label="Filters">
          <div className={s.filters}>
            <label>
              Date Range
              <select className={u.field} value={filters.days ?? 7} onChange={event => setFilter('days', event.target.value)}>
                {RANGES.map(([days, label]) => (
                  <option key={days} value={days}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Actor
              <select className={u.field} value={filters.actor ?? ''} onChange={event => setFilter('actor', event.target.value)}>
                <option value="">All actors</option>
                {(data?.actors ?? []).map(actor => (
                  <option key={actor.value} value={actor.value}>
                    {actor.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Action Type
              <select className={u.field} value={filters.type ?? ''} onChange={event => setFilter('type', event.target.value)}>
                <option value="">All actions</option>
                {(data?.types ?? []).map(type => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            </label>
            <label>
              Result
              <select className={u.field} value={filters.result ?? ''} onChange={event => setFilter('result', event.target.value)}>
                <option value="">All results</option>
                <option>Success</option>
                <option>Failed</option>
              </select>
            </label>
            <label>
              Severity
              <select className={u.field} value={filters.severity ?? ''} onChange={event => setFilter('severity', event.target.value)}>
                <option value="">All severities</option>
                <option value="Info">Info</option>
                <option value="Warning">Warning</option>
                <option value="Critical">Critical</option>
                <option value="Warning,Critical">Warning and Critical</option>
              </select>
            </label>
            {customized ? (
              <div className={s.actions}>
                <span style={{color: '#3c4c68', fontWeight: 400}}>{describeFilters(filters)}</span>
                <span style={{display: 'flex', gap: 14}}>
                  <button
                    className={s.linkBtn}
                    onClick={() => {
                      setFormError('');
                      setDialog({kind: 'save', alert: false});
                    }}>
                    Save this search
                  </button>
                  <button
                    className={s.linkBtn}
                    onClick={() => {
                      setFilters({days: 7});
                      setSearchText('');
                    }}>
                    Reset filters
                  </button>
                </span>
              </div>
            ) : null}
          </div>
        </section>

        <section className={u.card} aria-label="Audit events">
          <div className={u.tableWrap} style={{margin: '8px 12px 0'}}>
            <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
              <thead>
                <tr>
                  <th>Timestamp ↓</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Source / IP</th>
                  <th>Result</th>
                  <th>Severity</th>
                  <th style={{width: 34}} />
                </tr>
              </thead>
              <tbody>
                {(data?.events ?? []).map(event => (
                  <tr key={event.id} className={s.row} onClick={() => setDialog({kind: 'event', event})}>
                    <td style={{whiteSpace: 'normal', minWidth: 130}}>{new Date(event.time).toLocaleString([], {year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false})}</td>
                    <td>
                      <span className={s.person}>
                        <span className={s.avatar}>{initials(event.actor.name || event.actor.email || '?')}</span>
                        <span>
                          <b>{event.actor.name || 'Unknown'}</b>
                          <small>{event.actor.email ?? '—'}</small>
                        </span>
                      </span>
                    </td>
                    <td>{event.action}</td>
                    <td className={s.ellipsis} title={event.target ?? undefined}>
                      {event.target ?? '–'}
                    </td>
                    <td className={s.source}>
                      {event.source}
                      <small>{event.ip ?? '–'}</small>
                    </td>
                    <td>
                      <span className={`${s.result} ${event.result === 'Success' ? s.ok : s.failed}`}>
                        {event.result === 'Success' ? <CircleCheck size={13} /> : <CircleAlert size={13} />}
                        {event.result}
                      </span>
                    </td>
                    <td>
                      <span className={`${s.sev} ${event.severity === 'Info' ? s.info : event.severity === 'Warning' ? s.warning : s.critical}`}>
                        <span style={{width: 8, height: 8, borderRadius: '50%', background: 'currentColor', display: 'inline-block'}} />
                        {event.severity}
                      </span>
                    </td>
                    <td onClick={clickEvent => clickEvent.stopPropagation()}>
                      <span className={u.rowMenuWrap} data-menu-root>
                        <button
                          className={u.iconBtn}
                          aria-label="Event actions"
                          aria-haspopup="menu"
                          aria-expanded={rowMenu === event.id}
                          onClick={clickEvent => {
                            const rect = clickEvent.currentTarget.getBoundingClientRect();
                            setMenuPos({x: Math.max(8, rect.right - 214), y: rect.bottom + 4, up: rect.bottom > window.innerHeight - 200});
                            setRowMenu(rowMenu === event.id ? null : event.id);
                          }}>
                          <MoreHorizontal size={17} />
                        </button>
                        {rowMenu === event.id ? (
                          <div className={u.menu} role="menu" style={menuPos.up ? {position: 'fixed', left: menuPos.x, top: 'auto', right: 'auto', bottom: window.innerHeight - menuPos.y + 36} : {position: 'fixed', left: menuPos.x, top: menuPos.y, right: 'auto'}}>
                            <button role="menuitem" onClick={() => { setRowMenu(null); setDialog({kind: 'event', event}); }}>
                              View details
                            </button>
                            <button
                              role="menuitem"
                              disabled={!event.actor.email && !event.actor.name}
                              onClick={() => {
                                setRowMenu(null);
                                setFilter('actor', event.actor.email || event.actor.name || '');
                              }}>
                              Filter by this actor
                            </button>
                            <button role="menuitem" onClick={() => { setRowMenu(null); void navigator.clipboard?.writeText(event.id); notify('Event ID copied.'); }}>
                              Copy event ID
                            </button>
                          </div>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loading ? <div className={u.empty}>Loading events…</div> : null}
            {!loading && !(data?.events ?? []).length ? <div className={u.empty}>No events match these filters.</div> : null}
          </div>
          <div className={s.notice}>
            <Lock size={15} />
            <span>Audit entries are read-only here. Administrator actions are stored in an append-only table that rejects edits and deletes; other sources are written by their own services and are never changed from this console.</span>
          </div>
          <div className={s.foot}>
            <span className={s.count}>
              Showing {total ? page * size + 1 : 0}–{Math.min(page * size + size, total)} of {total.toLocaleString()} events
            </span>
            <select className={u.field} style={{height: 30}} aria-label="Rows per page" value={size} onChange={event => setSize(Number(event.target.value))}>
              {[10, 25, 50, 100].map(count => (
                <option key={count}>{count}</option>
              ))}
            </select>
            <span className={s.pages}>
              <button className={s.pageBtn} aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>
                ‹
              </button>
              {pageNumbers.map((number, index) => (
                <span key={number} style={{display: 'contents'}}>
                  {index > 0 && number - (pageNumbers[index - 1] ?? 0) > 1 ? <span>…</span> : null}
                  <button className={s.pageBtn} aria-current={number === page ? 'page' : undefined} onClick={() => setPage(number)}>
                    {(number + 1).toLocaleString()}
                  </button>
                </span>
              ))}
              <button className={s.pageBtn} aria-label="Next page" disabled={page >= pageCount - 1} onClick={() => setPage(page + 1)}>
                ›
              </button>
            </span>
          </div>
        </section>

        <div className={s.bottom}>
          <section className={`${u.card} ${s.panel}`} aria-label="Activity trend">
            <div className={s.panelHead}>
              <h3>Activity Trend</h3>
              <div className={s.legend}>
                {SERIES.map(item => (
                  <span key={item.key}>
                    <i style={{background: item.color}} />
                    {item.label}
                  </span>
                ))}
              </div>
            </div>
            {data ? <TrendChart series={data.series} /> : <div className={u.empty}>{loading ? 'Loading…' : 'No data.'}</div>}
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Saved searches">
            <div className={s.panelHead}>
              <h3>Saved Searches</h3>
            </div>
            <div className={s.savedList}>
              {savedAll.map(item => (
                <div key={item.id} style={{display: 'flex', alignItems: 'center'}}>
                  <button className={s.saved} onClick={() => applySaved(item)}>
                    <span className={s.savedIcon}>{item.alert ? <Bell size={15} /> : <Search size={15} />}</span>
                    <span className={s.savedBody}>
                      <b>
                        {item.name}{' '}
                        {item.alert ? (
                          <span className={s.badge} title="Alert rule: events in the last 24 hours">
                            {item.matches24h ?? 0} in 24h
                          </span>
                        ) : null}
                      </b>
                      <small>{describeFilters(item.filters)}</small>
                    </span>
                  </button>
                  {!item.builtin ? (
                    <span className={u.rowMenuWrap} data-menu-root>
                      <button className={u.iconBtn} aria-label={`Actions for ${item.name}`} aria-haspopup="menu" aria-expanded={savedMenu === item.id} onClick={() => setSavedMenu(savedMenu === item.id ? null : item.id)}>
                        <MoreHorizontal size={16} />
                      </button>
                      {savedMenu === item.id ? (
                        <div className={u.menu} role="menu" style={{top: 30}}>
                          <button role="menuitem" onClick={() => { setSavedMenu(null); applySaved(item); }}>
                            Apply
                          </button>
                          <button role="menuitem" onClick={() => { setSavedMenu(null); void removeSaved(item); }}>
                            Delete
                          </button>
                        </div>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
            <p className={s.note}>Alert rules are checked when this page loads and counted over the last 24 hours. Notifications are not sent yet.</p>
          </section>
        </div>
      </div>

      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(560px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'event' ? (
              <div>
                <h2 id="dialog-title">{dialog.event.action}</h2>
                <p>Event details. This recorded entry is read-only.</p>
                <dl className={u.detail}>
                  <dt>Time</dt>
                  <dd>{new Date(dialog.event.time).toLocaleString()}</dd>
                  <dt>Actor</dt>
                  <dd>
                    {dialog.event.actor.name ?? 'Unknown'}
                    {dialog.event.actor.email ? ` (${dialog.event.actor.email})` : ''}
                  </dd>
                  <dt>Type</dt>
                  <dd>{dialog.event.type}</dd>
                  <dt>Target</dt>
                  <dd>{dialog.event.target ?? '—'}</dd>
                  <dt>Source</dt>
                  <dd>{dialog.event.source}</dd>
                  <dt>IP address</dt>
                  <dd>{dialog.event.ip ?? '—'}</dd>
                  <dt>Result</dt>
                  <dd>{dialog.event.result}</dd>
                  <dt>Severity</dt>
                  <dd>{dialog.event.severity}</dd>
                  <dt>Event ID</dt>
                  <dd>{dialog.event.id}</dd>
                </dl>
                {dialog.event.detail && Object.keys(dialog.event.detail).length ? <pre className={s.json}>{JSON.stringify(dialog.event.detail, null, 2)}</pre> : <p className={s.note}>No additional detail was recorded.</p>}
                <div className={u.dialogActions}>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'save' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitSave(new FormData(event.currentTarget), dialog.alert);
                }}>
                <h2 id="dialog-title">{dialog.alert ? 'Create alert' : 'Save search'}</h2>
                <p>{dialog.alert ? 'Counts matching events over the last 24 hours whenever this page loads. No notification is sent yet.' : 'Keep these filters for quick access.'}</p>
                <label>
                  Name
                  <input className={u.field} name="name" required maxLength={80} autoFocus />
                </label>
                <p className={s.note} style={{marginTop: -4, marginBottom: 12}}>
                  Filters: {describeFilters(filters)}
                </p>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Saving…' : dialog.alert ? 'Create alert' : 'Save search'}
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
