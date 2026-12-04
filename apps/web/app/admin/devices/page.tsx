'use client';

import GeoScopeBar from '@/components/admin/geo-scope-bar';
import {readGeoScope, withGeo} from '@/lib/geo-scope';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Apple,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Download,
  Laptop,
  MoreVertical,
  Monitor,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  Users,
} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';
import s from './devices.module.css';

type Device = {
  id: string;
  name: string;
  owner: string;
  userId: string | null;
  platform: string;
  model: string | null;
  trust: 'Trusted' | 'Pending' | 'Untrusted';
  status: string;
  lastSeen: string | null;
  createdAt: string;
  location: string | null;
};
type RiskSession = {id: string; email: string | null; client: string; ip: string | null; lastUsedAt: string | null; reason: string; current: boolean};
type SessionRow = RiskSession & {createdAt: string};
type Policy = {idleTimeoutMinutes: number; requireTrustedDevices: boolean; maxSessionsPerUser: number; newDeviceVerification: boolean};
type Pending = {
  id: string;
  ownerId: string;
  requestedBy: string;
  payload: {changes: Partial<Policy>; note: string};
  createdAt: string;
};
type Overview = {
  available: boolean;
  days: number;
  kpis: {
    devices: number;
    devicesChange: number | null;
    devicesNew: number;
    activeSessions: number;
    sessionsChange: number | null;
    untrusted: number;
    highRisk: number;
    highRiskChange: number | null;
  };
  devices: Device[];
  series: {day: string; count: number; average: number}[];
  riskSessions: RiskSession[];
  sessions: SessionRow[];
  activity: {id: string; action: string; time: string; device: string | null; email: string | null}[];
  policy: Policy;
  pending: Pending[];
};
type LockReadiness = {available:boolean; reason?:string; summary?:Array<{platform:string;enrollmentState:string;isSupervised:boolean;_count:{_all:number}}>; commands?:Array<{id:string;tenantId:string;deviceId:string;commandType:string;status:string;risk:string;queuedAt:string;completedAt:string|null;errorCode:string|null;correlationId:string|null;device:{platform:string;model:string|null;osVersion:string|null}}>};
type Dialog =
  | {kind: 'device'; device: Device}
  | {kind: 'revoke'; deviceIds: string[]; title: string; body: string}
  | {kind: 'review'; changes: Partial<Policy>}
  | null;

const ACTIVITY_COLOR: Record<string, string> = {SESSION: '#12ad9c', REGISTER: '#1a73e8', LOCK: '#f3a500', ALERT: '#e94b50'};
const IDLE_OPTIONS = [5, 15, 30, 60, 120, 480];
const MAX_OPTIONS = [1, 3, 5, 10, 25];

function maskEmail(email: string) {
  if (!email.includes('@')) return email;
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 4)}***@${domain}`;
}
function relative(value: string | null) {
  if (!value) return 'Never';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  for (const [size, name] of [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ] as [number, string][]) {
    if (seconds >= size) {
      const n = Math.floor(seconds / size);
      return `${n} ${name}${n === 1 ? '' : 's'} ago`;
    }
  }
  return 'Just now';
}
function idleLabel(minutes: number) {
  return minutes >= 60 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minutes`;
}
function describe(key: string, value: unknown) {
  switch (key) {
    case 'idleTimeoutMinutes':
      return `Idle session timeout: ${idleLabel(Number(value))}`;
    case 'requireTrustedDevices':
      return `Require trusted devices: ${value ? 'Enabled' : 'Disabled'}`;
    case 'maxSessionsPerUser':
      return `Maximum sessions per user: ${value}`;
    case 'newDeviceVerification':
      return `New device verification: ${value ? 'Enabled' : 'Disabled'}`;
    default:
      return `${key}: ${String(value)}`;
  }
}
function activityLabel(action: string) {
  const text = action.toLowerCase().replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
function activityColor(action: string) {
  const upper = action.toUpperCase();
  if (/LOCK|LOST/.test(upper)) return ACTIVITY_COLOR.LOCK;
  if (/REGISTER|ENROLL/.test(upper)) return ACTIVITY_COLOR.REGISTER;
  if (/ALERT|TAMPER|SUSPICIOUS|FAIL/.test(upper)) return ACTIVITY_COLOR.ALERT;
  return ACTIVITY_COLOR.SESSION;
}
function trendInfo(change: number | null, badWhenUp: boolean) {
  if (change === null) return {text: 'No previous data', className: s.flat, arrow: ''};
  if (Math.abs(change) < 0.5) return {text: '0%', className: s.flat, arrow: '–'};
  const up = change > 0;
  return {text: `${Math.abs(change).toFixed(0)}%`, className: up === badWhenUp ? s.bad : s.good, arrow: up ? '↑' : '↓'};
}
function PlatformIcon({device}: {device: Device}) {
  const text = `${device.platform} ${device.name} ${device.model ?? ''}`;
  if (/iOS|iPhone|iPad|mac/i.test(text)) return <Apple size={18} />;
  if (/tablet/i.test(text)) return <Tablet size={18} />;
  if (/Android|phone|pixel|samsung/i.test(text)) return <Smartphone size={18} />;
  if (/laptop|book/i.test(text)) return <Laptop size={18} />;
  return <Monitor size={18} />;
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(withGeo(`/api/operations/${path}`, method === 'GET' ? readGeoScope() : {countryCode: '', regionCode: ''}), {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fdevices');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok)
    throw new Error(result.error || (response.status === 403 ? 'Administrator access is required.' : 'Unable to complete the operation.'));
  return result;
}

function RiskChart({series}: {series: Overview['series']}) {
  const W = 480;
  const H = 190;
  const pad = {l: 30, r: 8, t: 8, b: 24};
  const rawMax = Math.max(...series.map(point => Math.max(point.count, point.average)), 2);
  const step = rawMax <= 4 ? 1 : rawMax <= 10 ? 2 : rawMax <= 20 ? 5 : 10;
  const max = Math.ceil(rawMax / step) * step;
  const x = (index: number) => pad.l + (series.length > 1 ? (index / (series.length - 1)) * (W - pad.l - pad.r) : 0);
  const y = (value: number) => pad.t + (1 - value / max) * (H - pad.t - pad.b);
  const line = (key: 'count' | 'average') => series.map((point, index) => `${index ? 'L' : 'M'}${x(index)},${y(point[key])}`).join('');
  const area = `${line('count')}L${x(series.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const ticks = Array.from({length: max / step + 1}, (_, index) => index * step);
  const every = Math.max(1, Math.round(series.length / 5));
  return (
    <div className={s.chartWrap}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="High-risk sessions created per day">
        {ticks.map(tick => (
          <g key={tick}>
            <line x1={pad.l} x2={W - pad.r} y1={y(tick)} y2={y(tick)} stroke="#e8edf5" />
            <text x={pad.l - 6} y={y(tick) + 4} textAnchor="end" fontSize="10.5" fill="#5d6d86">
              {tick}
            </text>
          </g>
        ))}
        <path d={area} fill="#e94b50" opacity="0.1" />
        <path d={line('average')} fill="none" stroke="#f3a9ad" strokeWidth="1.8" strokeDasharray="4 3" />
        <path d={line('count')} fill="none" stroke="#e5303a" strokeWidth="2" />
        {series.map((point, index) =>
          index % every === 0 ? (
            <text key={point.day} x={x(index)} y={H - 6} textAnchor={index === 0 ? 'start' : index > series.length - every ? 'end' : 'middle'} fontSize="10.5" fill="#5d6d86">
              {new Date(`${point.day}T00:00:00`).toLocaleDateString([], {month: 'short', day: 'numeric'})}
            </text>
          ) : null,
        )}
      </svg>
      <div className={s.legend}>
        <span>
          <i style={{background: '#e5303a'}} />
          High-risk sessions
        </span>
        <span>
          <i style={{background: '#f3a9ad'}} />
          7-day average
        </span>
      </div>
    </div>
  );
}

export default function DevicesAndSessionsPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [me, setMe] = useState<{id: string; name: string} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [days, setDays] = useState(30);
  const [query, setQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState('');
  const [trustFilter, setTrustFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const [exportMenu, setExportMenu] = useState(false);
  const [menuPos, setMenuPos] = useState({x: 0, y: 0, up: false});
  const [draft, setDraft] = useState<Partial<Policy>>({});
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [lockReadiness, setLockReadiness] = useState<LockReadiness | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const [overview, summary] = await Promise.all([api(`devices-overview?days=${days}`), api('summary')]);
      setData(overview);
      setMe({id: summary.user?.id || '', name: summary.user?.name || 'Administrator'});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load devices.');
    } finally {
      setLoading(false);
    }
  }, [days]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    fetch('/api/mdm/admin/command-center', {credentials:'same-origin', cache:'no-store'})
      .then(async response => {const value=await response.json().catch(()=>({}));return response.ok?value:{available:false,reason:value.message||value.error||'MDM command center access is unavailable.'};})
      .then(value => setLockReadiness(value))
      .catch(() => setLockReadiness(null));
  }, []);

  useEffect(() => {
    const close = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-menu-root]')) return;
      setRowMenu(null);
      setExportMenu(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRowMenu(null);
        setExportMenu(false);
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

  const devices = useMemo(() => data?.devices ?? [], [data]);
  const platforms = useMemo(() => Array.from(new Set(devices.map(device => device.platform))).sort(), [devices]);
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return devices.filter(
      device =>
        (!platformFilter || device.platform === platformFilter) &&
        (!trustFilter || device.trust === trustFilter) &&
        (!statusFilter || device.status === statusFilter) &&
        (!term || device.name.toLowerCase().includes(term) || device.owner.toLowerCase().includes(term)),
    );
  }, [devices, query, platformFilter, trustFilter, statusFilter]);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  const pageIds = pageRows.map(device => device.id);
  const allOnPage = pageIds.length > 0 && pageIds.every(id => selected.has(id));
  useEffect(() => setPage(0), [query, platformFilter, trustFilter, statusFilter, pageSize]);

  const policy = data?.policy;
  const merged = policy ? {...policy, ...draft} : null;
  const dirty = useMemo(() => {
    if (!policy) return {} as Partial<Policy>;
    const changes: Record<string, unknown> = {};
    (Object.keys(draft) as (keyof Policy)[]).forEach(key => {
      if (draft[key] !== undefined && draft[key] !== policy[key]) changes[key] = draft[key];
    });
    return changes as Partial<Policy>;
  }, [draft, policy]);
  const hasDraft = Object.keys(dirty).length > 0;

  async function run(action: () => Promise<unknown>, success: string) {
    try {
      await action();
      await load();
      notify(success);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The action could not be completed.');
    }
  }

  function askRevoke(deviceIds: string[], label: string) {
    setDialog({
      kind: 'revoke',
      deviceIds,
      title: 'Revoke sessions',
      body: `Sign out every active session belonging to the owner${deviceIds.length === 1 ? '' : 's'} of ${label}. They must sign in again. Your own sessions are not affected.`,
    });
  }

  async function submitReview(changes: Partial<Policy>, note: string) {
    setBusy(true);
    setFormError('');
    try {
      await api('records', 'POST', {kind: 'policy_change', payload: {scope: 'session', changes, note}});
      setDraft({});
      setDialog(null);
      await load();
      notify('Change submitted. It takes effect after another administrator approves it.');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to submit the change.');
    } finally {
      setBusy(false);
    }
  }

  async function decide(record: Pending, decision: 'APPROVED' | 'REJECTED') {
    await run(() => api(`records/${encodeURIComponent(record.id)}/decision`, 'POST', {decision}), decision === 'APPROVED' ? 'Change approved and applied. It appears in the audit trail.' : 'Change rejected.');
  }

  function download(name: string, lines: string[][]) {
    const blob = new Blob([lines.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], {type: 'text/csv'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  function exportDevices() {
    download('devices.csv', [['Device', 'Owner (masked)', 'Platform', 'Trust', 'Last seen', 'Location', 'Status'], ...rows.map(d => [d.name, maskEmail(d.owner), d.platform, d.trust, d.lastSeen ?? '', d.location ?? '', d.status])]);
    notify(`Exported ${rows.length} devices (owner emails masked).`);
  }
  function exportSessions() {
    const list = data?.sessions ?? [];
    download('sessions.csv', [['Account (masked)', 'Client', 'IP address', 'Signed in', 'Last used', 'Risk'], ...list.map(x => [x.email ? maskEmail(x.email) : '', x.client, x.ip ?? '', x.createdAt, x.lastUsedAt ?? '', x.reason ?? ''])]);
    notify(`Exported ${list.length} active sessions (account emails masked).`);
  }

  const kpis = data?.kpis;
  const trends = {
    devices: trendInfo(kpis?.devicesChange ?? null, false),
    sessions: trendInfo(kpis?.sessionsChange ?? null, false),
    risk: trendInfo(kpis?.highRiskChange ?? null, true),
  };
  const selectedIds = Array.from(selected);
  const pageNumbers = useMemo(() => {
    const numbers = new Set([0, pageCount - 1, safePage - 1, safePage, safePage + 1]);
    return Array.from(numbers).filter(n => n >= 0 && n < pageCount).sort((a, b) => a - b);
  }, [pageCount, safePage]);

  return (
    <AdminShell
      active="devices"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? 'Admin' : 'Verifying access'}
      alerts={kpis?.highRisk ?? 0}
      search={query}
      onSearch={setQuery}
      searchLabel="Search users, files, devices, or settings…"
      onBell={() => notify(kpis ? `${kpis.highRisk} high-risk session${kpis.highRisk === 1 ? '' : 's'} are active.` : 'No new notifications.')}>
      <GeoScopeBar scope={readGeoScope()} page="devices" />
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Devices &amp; Sessions</h1>
            <p>Review registered devices and active account sessions</p>
          </div>
          <div className={u.actions}>
            <button className={u.btn} disabled={!selectedIds.length} onClick={() => askRevoke(selectedIds, `${selectedIds.length} selected device${selectedIds.length === 1 ? '' : 's'}`)}>
              <ShieldCheck size={16} /> Revoke Selected{selectedIds.length ? ` (${selectedIds.length})` : ''}
            </button>
            <span className={u.rowMenuWrap} data-menu-root>
              <button className={`${u.btn} ${u.primary}`} disabled={!data} aria-haspopup="menu" aria-expanded={exportMenu} onClick={() => setExportMenu(value => !value)}>
                <Download size={16} /> Export <ChevronDown size={14} />
              </button>
              {exportMenu ? (
                <div className={u.menu} role="menu">
                  <button role="menuitem" onClick={() => { setExportMenu(false); exportDevices(); }}>
                    Devices (CSV)
                  </button>
                  <button role="menuitem" onClick={() => { setExportMenu(false); exportSessions(); }}>
                    Active sessions (CSV)
                  </button>
                </div>
              ) : null}
            </span>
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
        <section className={`${u.card} ${s.panel}`} aria-label="Remote lock readiness" style={{marginBottom:20,padding:20}}>
          <div className={s.panelHead}><div><h3>Tenant Action Command Center</h3><p>Unified MDM request and delivery ledger across managed platforms.</p></div></div>
          {!lockReadiness ? <p className={s.note}>Loading tenant action status…</p> : !lockReadiness.available ? <p className={s.note}>{lockReadiness.reason || 'MDM command center is unavailable.'}</p> : <>
            <div className={u.kpis} style={{margin:'12px 0'}}>
              {['ANDROID','IOS','IPADOS'].map(platform=>{const count=(lockReadiness.summary ?? []).filter(row=>row.platform===platform).reduce((sum,row)=>sum+row._count._all,0);return <div key={platform} className={`${u.card} ${u.kpi}`}><div><span>{platform} managed devices</span><strong>{count.toLocaleString()}</strong></div></div>;})}
            </div>
            <p className={s.note}>One tenant-scoped ledger tracks requests, platform dispatch and device/provider responses. Android uses Android Management API; Apple uses supervised Apple MDM.</p>
            <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[660px] text-left text-xs"><thead><tr><th className="p-2">Requested</th><th className="p-2">Tenant</th><th className="p-2">Platform / device</th><th className="p-2">Action</th><th className="p-2">Status</th><th className="p-2">Result</th></tr></thead><tbody>{(lockReadiness.commands ?? []).slice(0,10).map(command=><tr key={command.id} className="border-t border-slate-700"><td className="p-2">{new Date(command.queuedAt).toLocaleString()}</td><td className="p-2 font-mono">{command.tenantId}</td><td className="p-2">{command.device.platform} · {command.device.model || command.deviceId}</td><td className="p-2">{command.commandType}</td><td className="p-2">{command.status}</td><td className="p-2">{command.errorCode || (command.completedAt ? 'Device/provider response received' : 'Awaiting device response')}</td></tr>)}</tbody></table>{!lockReadiness.commands?.length ? <p className={s.note}>No tenant actions recorded yet.</p> : null}</div>
          </>}
        </section>
        {data && !data.available ? <div className={u.error}>Device data is not available in this environment.</div> : null}

        <div className={u.kpis}>
          {[
            {label: 'Registered Devices', value: kpis?.devices, icon: Laptop, bg: '#e4eefc', fg: '#2a5db8', trend: trends.devices, sub: `last ${days} days`},
            {label: 'Active Sessions', value: kpis?.activeSessions, icon: Users, bg: '#e4eefc', fg: '#2a5db8', trend: trends.sessions, sub: `new sessions, last ${days} days`},
            {label: 'Untrusted Devices', value: kpis?.untrusted, icon: CircleAlert, bg: '#fde4e5', fg: '#c63a3f', trend: null, sub: 'Pending or untrusted'},
            {label: 'High Risk Sessions', value: kpis?.highRisk, icon: ShieldAlert, bg: '#ece4fb', fg: '#6b43c9', trend: trends.risk, sub: `new risky sessions, last ${days} days`},
          ].map(({label, value, icon: Icon, bg, fg, trend, sub}) => (
            <div key={label} className={`${u.card} ${u.kpi}`}>
              <div className={u.kpiIcon} style={{background: bg, color: fg, width: 52, height: 52, borderRadius: '50%'}}>
                <Icon size={24} />
              </div>
              <div>
                <span>{label}</span>
                <strong>{loading || value === undefined ? '—' : value.toLocaleString()}</strong>
                {trend ? (
                  <small className={`${s.trend} ${trend.className}`}>
                    {trend.arrow} {trend.text} · {sub}
                  </small>
                ) : (
                  <small className={`${s.trend} ${s.flat}`}>{sub}</small>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className={s.row1}>
          <section className={`${u.card} ${s.panel}`} aria-label="Device inventory">
            <div className={s.panelHead}>
              <h3>
                Device Inventory <span className={s.chip}>{devices.length.toLocaleString()} devices</span>
              </h3>
            </div>
            <div className={u.filters} style={{padding: '0 0 12px'}}>
              <label className={`${u.field} ${u.searchBox}`}>
                <Search size={16} />
                <input aria-label="Search devices or users" placeholder="Search devices or users…" value={query} onChange={event => setQuery(event.target.value)} />
              </label>
              <select className={u.field} aria-label="Filter by platform" value={platformFilter} onChange={event => setPlatformFilter(event.target.value)}>
                <option value="">All Platforms</option>
                {platforms.map(platform => (
                  <option key={platform}>{platform}</option>
                ))}
              </select>
              <select className={u.field} aria-label="Filter by trust level" value={trustFilter} onChange={event => setTrustFilter(event.target.value)}>
                <option value="">All Trust Levels</option>
                <option>Trusted</option>
                <option>Pending</option>
                <option>Untrusted</option>
              </select>
              <select className={u.field} aria-label="Filter by status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
                <option value="">All Statuses</option>
                <option>Online</option>
                <option>Offline</option>
                <option>Locked</option>
              </select>
            </div>
            <div className={u.tableWrap} style={{margin: 0}}>
              <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                <thead>
                  <tr>
                    <th style={{width: 30}}>
                      <input
                        type="checkbox"
                        aria-label="Select all devices on this page"
                        checked={allOnPage}
                        onChange={() =>
                          setSelected(current => {
                            const next = new Set(current);
                            pageIds.forEach(id => (allOnPage ? next.delete(id) : next.add(id)));
                            return next;
                          })
                        }
                      />
                    </th>
                    <th>Device / User</th>
                    <th>Platform</th>
                    <th>Device Trust</th>
                    <th>Last Seen</th>
                    <th>Location</th>
                    <th>Status</th>
                    <th style={{width: 34}} />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map(device => (
                    <tr key={device.id} data-selected={selected.has(device.id)}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${device.name}`}
                          checked={selected.has(device.id)}
                          onChange={() =>
                            setSelected(current => {
                              const next = new Set(current);
                              if (next.has(device.id)) next.delete(device.id);
                              else next.add(device.id);
                              return next;
                            })
                          }
                        />
                      </td>
                      <td>
                        <span className={s.deviceCell}>
                          <span className={s.platformIcon}>
                            <PlatformIcon device={device} />
                          </span>
                          <span>
                            <b>{device.name}</b>
                            <small title={device.owner}>{maskEmail(device.owner)}</small>
                          </span>
                        </span>
                      </td>
                      <td>
                        {device.platform}
                        {device.model ? <small style={{display: 'block', color: '#71819b'}}>{device.model}</small> : null}
                      </td>
                      <td>
                        <span className={`${s.badge} ${device.trust === 'Trusted' ? s.trusted : device.trust === 'Pending' ? s.pending : s.untrusted}`}>{device.trust}</span>
                      </td>
                      <td>{relative(device.lastSeen)}</td>
                      <td className={s.ellipsis} title={device.location ?? undefined}>
                        {device.location ?? '—'}
                      </td>
                      <td>
                        <span className={`${s.badge} ${device.status === 'Online' ? s.online : device.status === 'Locked' ? s.locked : s.offline}`}>{device.status}</span>
                      </td>
                      <td>
                        <span className={u.rowMenuWrap} data-menu-root>
                          <button
                            className={u.iconBtn}
                            aria-label={`Actions for ${device.name}`}
                            aria-haspopup="menu"
                            aria-expanded={rowMenu === device.id}
                            onClick={event => {
                              const rect = event.currentTarget.getBoundingClientRect();
                              setMenuPos({x: Math.max(8, rect.right - 214), y: rect.bottom + 4, up: rect.bottom > window.innerHeight - 220});
                              setRowMenu(rowMenu === device.id ? null : device.id);
                            }}>
                            <MoreVertical size={17} />
                          </button>
                          {rowMenu === device.id ? (
                            <div
                              className={u.menu}
                              role="menu"
                              style={menuPos.up ? {position: 'fixed', left: menuPos.x, top: 'auto', right: 'auto', bottom: window.innerHeight - menuPos.y + 36} : {position: 'fixed', left: menuPos.x, top: menuPos.y, right: 'auto'}}>
                              <button role="menuitem" onClick={() => { setRowMenu(null); setDialog({kind: 'device', device}); }}>
                                Device details
                              </button>
                              <button
                                role="menuitem"
                                disabled={device.trust === 'Trusted'}
                                onClick={() => { setRowMenu(null); void run(() => api(`devices/${encodeURIComponent(device.id)}`, 'PATCH', {action: 'trust'}), `${device.name} marked trusted and recorded in the audit trail.`); }}>
                                Mark as trusted
                              </button>
                              <button
                                role="menuitem"
                                disabled={device.trust === 'Untrusted'}
                                onClick={() => { setRowMenu(null); void run(() => api(`devices/${encodeURIComponent(device.id)}`, 'PATCH', {action: 'untrust'}), `${device.name} marked untrusted and recorded in the audit trail.`); }}>
                                Mark as untrusted
                              </button>
                              <button role="menuitem" disabled={!device.userId} onClick={() => { setRowMenu(null); askRevoke([device.id], device.name); }}>
                                Revoke owner&apos;s sessions
                              </button>
                            </div>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {loading ? <div className={u.empty}>Loading devices…</div> : null}
              {!loading && !rows.length ? <div className={u.empty}>{devices.length ? 'No devices match these filters.' : 'No devices are registered yet.'}</div> : null}
            </div>
            <div className={u.bulk} style={{padding: '12px 0 0'}}>
              <span style={{color: '#71819b'}}>
                Showing {rows.length ? start + 1 : 0}–{Math.min(start + pageSize, rows.length)} of {rows.length.toLocaleString()} devices
              </span>
              <span className={u.spacer} />
              <select className={u.field} style={{height: 30}} aria-label="Rows per page" value={pageSize} onChange={event => setPageSize(Number(event.target.value))}>
                {[10, 25, 50, 100].map(size => (
                  <option key={size}>{size}</option>
                ))}
              </select>
              <span className={s.pages}>
                <button className={s.pageBtn} aria-label="Previous page" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                  ‹
                </button>
                {pageNumbers.map((number, index) => (
                  <span key={number} style={{display: 'contents'}}>
                    {index > 0 && number - (pageNumbers[index - 1] ?? 0) > 1 ? <span>…</span> : null}
                    <button className={s.pageBtn} aria-current={number === safePage ? 'page' : undefined} onClick={() => setPage(number)}>
                      {number + 1}
                    </button>
                  </span>
                ))}
                <button className={s.pageBtn} aria-label="Next page" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
                  ›
                </button>
              </span>
            </div>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Session risk">
            <div className={s.panelHead}>
              <h3>Session Risk</h3>
              <select className={u.field} aria-label="Date range" value={days} onChange={event => setDays(Number(event.target.value))}>
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
              </select>
            </div>
            {data ? <RiskChart series={data.series} /> : <div className={u.empty}>{loading ? 'Loading…' : 'No data.'}</div>}
            <div className={s.panelHead} style={{marginTop: 4}}>
              <h3>
                High-Risk Sessions <span className={`${s.chip} ${s.chipRed}`}>{kpis?.highRisk ?? 0}</span>
              </h3>
            </div>
            {(data?.riskSessions ?? []).slice(0, 5).map(session => (
              <div key={session.id} className={s.risk}>
                <span className={s.platformIcon}>
                  <Monitor size={18} />
                </span>
                <div>
                  <b>{session.client}</b>
                  <small>{session.email ? maskEmail(session.email) : 'Unknown account'}</small>
                  <small>{session.reason}</small>
                </div>
                <div style={{flex: 'none', textAlign: 'right', color: '#3c4c68'}}>
                  {relative(session.lastUsedAt)}
                  <small>{session.ip ?? 'No IP'}</small>
                </div>
                <button
                  className={s.revoke}
                  disabled={session.current}
                  title={session.current ? 'This is your current session' : undefined}
                  onClick={() => void run(() => api(`sessions/${encodeURIComponent(session.id)}`, 'DELETE'), 'Session revoked and recorded in the audit trail.')}>
                  {session.current ? 'Current' : 'Revoke'}
                </button>
              </div>
            ))}
            {!loading && !(data?.riskSessions ?? []).length ? <div className={u.empty}>No active high-risk sessions.</div> : null}
            {(data?.riskSessions.length ?? 0) > 5 ? <p className={s.note}>Showing 5 of {data?.riskSessions.length} high-risk sessions. Export active sessions to see all of them.</p> : null}
          </section>
        </div>

        <div className={s.row2}>
          <section className={`${u.card} ${s.panel}`} aria-label="Session policy">
            <div className={s.panelHead}>
              <div>
                <h3>Session Policy</h3>
                <p>Configure device and session security policies for your organization.</p>
              </div>
            </div>
            {merged ? (
              <div className={s.policyGrid}>
                <div>
                  <b>Idle Session Timeout</b>
                  <select className={u.field} aria-label="Idle session timeout" value={merged.idleTimeoutMinutes} onChange={event => setDraft({...draft, idleTimeoutMinutes: Number(event.target.value)})}>
                    {IDLE_OPTIONS.map(minutes => (
                      <option key={minutes} value={minutes}>
                        {idleLabel(minutes)}
                      </option>
                    ))}
                  </select>
                  <small>Automatically sign out inactive sessions</small>
                </div>
                <div>
                  <b>Require Trusted Devices</b>
                  <span className={s.toggleRow}>
                    <button type="button" role="switch" aria-checked={merged.requireTrustedDevices} aria-label="Require trusted devices" className={s.toggle} onClick={() => setDraft({...draft, requireTrustedDevices: !merged.requireTrustedDevices})} />
                    {merged.requireTrustedDevices ? 'Enabled' : 'Disabled'}
                  </span>
                  <small>Only trusted devices can access sensitive data</small>
                </div>
                <div>
                  <b>Maximum Sessions per User</b>
                  <select className={u.field} aria-label="Maximum sessions per user" value={merged.maxSessionsPerUser} onChange={event => setDraft({...draft, maxSessionsPerUser: Number(event.target.value)})}>
                    {MAX_OPTIONS.map(count => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ))}
                  </select>
                  <small>Limit concurrent active sessions</small>
                </div>
                <div>
                  <b>New Device Verification</b>
                  <span className={s.toggleRow}>
                    <button type="button" role="switch" aria-checked={merged.newDeviceVerification} aria-label="New device verification" className={s.toggle} onClick={() => setDraft({...draft, newDeviceVerification: !merged.newDeviceVerification})} />
                    {merged.newDeviceVerification ? 'Enabled' : 'Disabled'}
                  </span>
                  <small>Require email verification for new devices</small>
                </div>
              </div>
            ) : (
              <div className={u.empty}>Loading policy…</div>
            )}
            <div className={s.policyActions}>
              <button className={u.btn} disabled={!hasDraft} onClick={() => setDraft({})}>
                Reset
              </button>
              <button className={`${u.btn} ${u.primary}`} disabled={!hasDraft} onClick={() => { setFormError(''); setDialog({kind: 'review', changes: dirty}); }}>
                Review &amp; Save Changes
              </button>
            </div>
            {(data?.pending ?? []).map(record => (
              <div key={record.id} className={s.pendingBox}>
                <b>Policy change awaiting approval</b>
                <small>
                  Requested by {record.requestedBy}
                  <br />
                  {Object.entries(record.payload.changes).map(([key, value]) => describe(key, value)).join(' · ')}
                </small>
                <button className={s.smallBtn} disabled={record.ownerId === me?.id} title={record.ownerId === me?.id ? 'Another administrator must review your request' : undefined} onClick={() => void decide(record, 'APPROVED')}>
                  Approve
                </button>
                <button className={s.smallBtn} disabled={record.ownerId === me?.id} onClick={() => void decide(record, 'REJECTED')}>
                  Reject
                </button>
              </div>
            ))}
            <p className={s.note}>Policy changes are recorded and reviewed by a second administrator. Enforcement of these settings at sign-in is not connected yet.</p>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Recent device activity">
            <div className={s.panelHead}>
              <h3>Recent Device Activity</h3>
            </div>
            <div className={u.tableWrap} style={{margin: 0}}>
              <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Event</th>
                    <th>User</th>
                    <th>Device</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.activity ?? []).map(item => (
                    <tr key={item.id}>
                      <td>{relative(item.time)}</td>
                      <td>
                        <span className={s.dot} style={{background: activityColor(item.action)}} />
                        {activityLabel(item.action)}
                      </td>
                      <td className={s.ellipsis} title={item.email ?? undefined}>{item.email ?? '—'}</td>
                      <td className={s.ellipsis}>{item.device ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!loading && !(data?.activity ?? []).length ? <div className={u.empty}>No device activity recorded yet.</div> : null}
            </div>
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
          <div className={u.dialog} style={{width: 'min(520px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'device' ? (
              <div>
                <h2 id="dialog-title">{dialog.device.name}</h2>
                <p>Device details</p>
                <dl className={u.detail}>
                  <dt>Owner</dt>
                  <dd>{dialog.device.owner}</dd>
                  <dt>Platform</dt>
                  <dd>{dialog.device.platform}</dd>
                  <dt>Model</dt>
                  <dd>{dialog.device.model ?? '—'}</dd>
                  <dt>Trust</dt>
                  <dd>{dialog.device.trust}</dd>
                  <dt>Status</dt>
                  <dd>{dialog.device.status}</dd>
                  <dt>Last seen</dt>
                  <dd>{dialog.device.lastSeen ? new Date(dialog.device.lastSeen).toLocaleString() : 'Never'}</dd>
                  <dt>Location</dt>
                  <dd>{dialog.device.location ?? 'No location recorded'}</dd>
                  <dt>Registered</dt>
                  <dd>{new Date(dialog.device.createdAt).toLocaleDateString()}</dd>
                </dl>
                <div className={u.dialogActions}>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'revoke' ? (
              <div>
                <h2 id="dialog-title">{dialog.title}</h2>
                <p>{dialog.body}</p>
                <div className={u.dialogActions}>
                  <button className={u.btn} onClick={() => setDialog(null)} disabled={busy} autoFocus>
                    Cancel
                  </button>
                  <button
                    className={`${u.btn} ${u.primary}`}
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const result = await api('devices/revoke-sessions', 'POST', {deviceIds: dialog.deviceIds});
                        setSelected(new Set());
                        setDialog(null);
                        await load();
                        notify(`${result.revoked} session${result.revoked === 1 ? '' : 's'} revoked and recorded in the audit trail.`);
                      } catch (e) {
                        setDialog(null);
                        notify(e instanceof Error ? e.message : 'Unable to revoke sessions.');
                      } finally {
                        setBusy(false);
                      }
                    }}>
                    {busy ? 'Revoking…' : 'Revoke sessions'}
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'review' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitReview(dialog.changes, String(new FormData(event.currentTarget).get('note') || '').trim());
                }}>
                <h2 id="dialog-title">Review session policy</h2>
                <p>Another administrator must approve this before it takes effect. It is recorded in the audit trail.</p>
                <ul className={s.changeList}>
                  {Object.entries(dialog.changes).map(([key, value]) => (
                    <li key={key}>{describe(key, value)}</li>
                  ))}
                </ul>
                <label>
                  Reason for the change
                  <textarea className={`${u.field} ${s.textarea}`} name="note" required maxLength={2000} autoFocus />
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Submitting…' : 'Submit for review'}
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
