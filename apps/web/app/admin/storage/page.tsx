'use client';

import GeoScopeBar from '@/components/admin/geo-scope-bar';
import {readGeoScope, withGeo} from '@/lib/geo-scope';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Building2,
  CircleAlert,
  CircleCheck,
  Database,
  Download,
  HardDrive,
  Settings,
  TrendingUp,
  TriangleAlert,
  User,
  Users,
} from 'lucide-react';
import AdminShell, {initials} from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';
import s from './storage.module.css';

type Plan = {
  id: string;
  name: string;
  tier: string;
  priceCents: number;
  storageGb: number;
  deviceLimit: number | null;
  recoveryCaseLimit: number | null;
  evidenceExport: string;
  accounts: number;
  allocatedGb: number;
  avgUtilization: number;
};
type Alert = {
  id: string;
  name: string;
  email: string;
  fullEmail: string;
  plan: string;
  quotaGb: number;
  usedBytes: number;
  percent: number;
  severity: 'Critical' | 'Warning';
};
type Policy = {
  defaultPlan: string;
  maxFileSizeMb: number;
  inactivePolicy: 'none' | 'warn80' | 'warn90';
  deletedRetentionDays: number;
};
type Pending = {
  id: string;
  ownerId: string;
  requestedBy: string;
  payload: {scope: 'storage' | 'plan'; changes: Record<string, unknown>; planId?: string; note: string};
  createdAt: string;
};
type Point = {day: string; user: number; shared: number; backups: number; other: number};
type Overview = {
  available: boolean;
  rangeDays: number;
  forecastDays: number;
  kpis: {capacityBytes: number; usedBytes: number; availableBytes: number; percentUsed: number; nearLimit: number};
  series: Point[];
  health: {status: 'Normal' | 'Elevated' | 'Critical'; message: string};
  forecast: {days: number; growthBytes: number; projectedBytes: number; capacityBytes: number; changePercent: number | null};
  plans: Plan[];
  alerts: Alert[];
  policy: Policy;
  pending: Pending[];
};
type Dialog =
  | {kind: 'manage'; alert: Alert}
  | {kind: 'plan'}
  | {kind: 'review'; scope: 'storage' | 'plan'; title: string; planId?: string; changes: Record<string, unknown>}
  | null;

const SERIES = [
  {key: 'user', label: 'User Files', color: '#1f5fbf'},
  {key: 'shared', label: 'Shared Files', color: '#2f8cf0'},
  {key: 'backups', label: 'Backups', color: '#2cc7b8'},
  {key: 'other', label: 'Other', color: '#d5dde9'},
] as const;
const GB = 1024 ** 3;
const PLAN_ICON = [User, User, Users, Building2];

function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 100 * GB ? 0 : 1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}
function formatGb(gb: number) {
  return gb >= 1024 ? `${(gb / 1024).toFixed(1)} TB` : `${Math.round(gb * 10) / 10} GB`;
}
function money(cents: number) {
  return cents === 0 ? '$0' : `$${(cents / 100).toFixed(2)}`;
}
function describe(key: string, value: unknown, plans: Plan[]) {
  switch (key) {
    case 'defaultPlan':
      return `Default plan for new users: ${plans.find(plan => plan.id === value)?.name || String(value)}`;
    case 'maxFileSizeMb':
      return `Global file size limit: ${Number(value) >= 1024 ? `${Number(value) / 1024} GB` : `${value} MB`}`;
    case 'inactivePolicy':
      return `Quota notifications: ${value === 'none' ? 'Off' : value === 'warn80' ? 'Warn at 80%' : 'Warn at 90%'}`;
    case 'deletedRetentionDays':
      return `Deleted files retained: ${value} days`;
    case 'storageGb':
      return `Storage limit per account: ${formatGb(Number(value))}`;
    case 'deviceLimit':
      return `Device limit: ${value}`;
    case 'recoveryCaseLimit':
      return `Recovery case limit: ${value}`;
    case 'priceCents':
      return `Monthly price: ${money(Number(value))}`;
    default:
      return `${key}: ${String(value)}`;
  }
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(withGeo(`/api/operations/${path}`, method === 'GET' ? readGeoScope() : {countryCode: '', regionCode: ''}), {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fstorage');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok)
    throw new Error(
      result.error || (response.status === 403 ? 'Administrator access is required.' : 'Unable to complete the operation.'),
    );
  return result;
}

function Ring({percent}: {percent: number}) {
  const value = Math.max(0, Math.min(100, percent));
  return (
    <div className={s.ring} role="img" aria-label={`${value.toFixed(1)} percent used`}>
      <svg viewBox="0 0 42 42" width="60" height="60">
        <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#e1ebfa" strokeWidth="5" />
        <circle
          cx="21"
          cy="21"
          r="15.9155"
          fill="none"
          stroke="#1a73e8"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={`${value} ${100 - value}`}
          strokeDashoffset="25"
        />
      </svg>
    </div>
  );
}

function TrendChart({series}: {series: Point[]}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = 250;
  const pad = {l: 56, r: 12, t: 10, b: 28};
  const totals = series.map(point => point.user + point.shared + point.backups + point.other);
  const rawMax = Math.max(...totals, 1);
  // Round the axis up to a tidy 1/2/5 step.
  const unit = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = [1, 2, 5, 10].map(step => step * unit).find(value => value >= rawMax * 1.05) || rawMax * 1.1;
  const x = (index: number) => pad.l + (series.length > 1 ? (index / (series.length - 1)) * (W - pad.l - pad.r) : 0);
  const y = (value: number) => pad.t + (1 - value / max) * (H - pad.t - pad.b);
  const layers = [...SERIES].map((item, layer) => {
    const below = (point: Point) => SERIES.slice(0, layer).reduce((sum, other) => sum + point[other.key], 0);
    const top = series.map((point, index) => `${x(index)},${y(below(point) + point[item.key])}`);
    const bottom = series.map((point, index) => `${x(index)},${y(below(point))}`).reverse();
    return {...item, d: `M${top.join('L')}L${bottom.join('L')}Z`};
  });
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const labelEvery = Math.max(1, Math.round(series.length / 7));

  return (
    <div className={s.chartWrap}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Stored bytes by category over time"
        onMouseLeave={() => setHover(null)}
        onMouseMove={event => {
          const box = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - box.left) / box.width) * W;
          const index = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (series.length - 1));
          setHover(index >= 0 && index < series.length ? index : null);
        }}>
        {ticks.map(tick => (
          <g key={tick}>
            <line x1={pad.l} x2={W - pad.r} y1={y(max * tick)} y2={y(max * tick)} stroke="#e8edf5" />
            <text x={pad.l - 8} y={y(max * tick) + 4} textAnchor="end" fontSize="11" fill="#5d6d86">
              {formatBytes(max * tick)}
            </text>
          </g>
        ))}
        {layers.reverse().map(layer => (
          <path key={layer.key} d={layer.d} fill={layer.color} opacity={0.92} />
        ))}
        {series.map((point, index) =>
          index % labelEvery === 0 ? (
            <text key={point.day} x={x(index)} y={H - 8} textAnchor={index === series.length - 1 ? 'end' : index === 0 ? 'start' : 'middle'} fontSize="11" fill="#5d6d86">
              {new Date(`${point.day}T00:00:00`).toLocaleDateString([], {month: 'short', day: 'numeric'})}
            </text>
          ) : null,
        )}
        {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="#132341" strokeOpacity="0.35" /> : null}
      </svg>
      {hover !== null && series[hover] ? (
        <div className={s.tip} style={{left: `${Math.min(78, Math.max(2, (x(hover) / W) * 100 - 6))}%`}}>
          <b>{new Date(`${series[hover]!.day}T00:00:00`).toLocaleDateString([], {dateStyle: 'medium'})}</b>
          {SERIES.map(item => (
            <div key={item.key}>
              <span style={{color: item.color}}>●</span> {item.label}: {formatBytes(series[hover]![item.key])}
            </div>
          ))}
        </div>
      ) : null}
      <div className={s.legend}>
        {SERIES.map(item => (
          <span key={item.key}>
            <i style={{background: item.color}} />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function StorageAndPlansPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [me, setMe] = useState<{id: string; name: string} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [range, setRange] = useState(30);
  const [forecast, setForecast] = useState(90);
  const [draft, setDraft] = useState<Partial<Policy>>({});
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const policyRef = useRef<HTMLElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const [overview, summary] = await Promise.all([
        api(`storage-overview?days=${range}&forecast=${forecast}`),
        api('summary'),
      ]);
      setData(overview);
      setMe({id: summary.user?.id || '', name: summary.user?.name || 'Administrator'});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load storage.');
    } finally {
      setLoading(false);
    }
  }, [range, forecast]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDialog(null);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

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

  async function submitReview(dialogState: Extract<Dialog, {kind: 'review'}>, note: string) {
    setBusy(true);
    setFormError('');
    try {
      await api('records', 'POST', {
        kind: 'policy_change',
        payload: {scope: dialogState.scope, planId: dialogState.planId, changes: dialogState.changes, note},
      });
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
    try {
      await api(`records/${encodeURIComponent(record.id)}/decision`, 'POST', {decision});
      await load();
      notify(decision === 'APPROVED' ? 'Change approved and applied. It appears in the audit trail.' : 'Change rejected.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to record the decision.');
    }
  }

  async function saveQuota(alert: Alert, gb: number) {
    setBusy(true);
    setFormError('');
    try {
      await api(`users/${encodeURIComponent(alert.id)}`, 'PATCH', {action: 'quota', value: gb});
      setDialog(null);
      await load();
      notify(`Quota for ${alert.name} set to ${formatGb(gb)}. Recorded in the audit trail.`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to change the quota.');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    if (!data) return;
    const rows: string[][] = [
      ['Section', 'Name', 'Value', 'Detail'],
      ['Capacity', 'Total allocated', formatBytes(data.kpis.capacityBytes), ''],
      ['Capacity', 'Used', formatBytes(data.kpis.usedBytes), `${data.kpis.percentUsed.toFixed(2)}%`],
      ['Capacity', 'Near-limit accounts', String(data.kpis.nearLimit), '90% of quota or more'],
      ...data.plans.map(plan => ['Plan', plan.name, `${plan.accounts} accounts`, `${formatGb(plan.allocatedGb)} allocated, ${plan.avgUtilization.toFixed(1)}% avg, ${money(plan.priceCents)}/mo`]),
      ...data.alerts.map(alert => ['Quota alert', alert.name, `${formatBytes(alert.usedBytes)} / ${formatGb(alert.quotaGb)}`, `${alert.percent.toFixed(1)}% ${alert.severity}`]),
    ];
    const blob = new Blob([rows.map(row => row.map(cell => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n')], {type: 'text/csv'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'storage-report.csv';
    link.click();
    URL.revokeObjectURL(link.href);
    notify('Storage report exported (account emails masked).');
  }

  const kpis = data?.kpis;
  const plans = data?.plans ?? [];
  const forecastData = data?.forecast;
  const projectedPercent = forecastData && forecastData.capacityBytes ? Math.min(100, (forecastData.projectedBytes / forecastData.capacityBytes) * 100) : 0;
  const healthClass = data?.health.status === 'Normal' ? s.healthOk : data?.health.status === 'Elevated' ? s.healthWarn : s.healthBad;
  const rangeLabel = range === 7 ? 'last 7 days' : range === 30 ? 'last 30 days' : range === 90 ? 'last 90 days' : 'last 12 months';

  return (
    <AdminShell
      active="storage"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? 'Admin' : 'Verifying access'}
      alerts={(kpis?.nearLimit ?? 0) + (data?.pending.length ?? 0)}
      searchLabel="Search users, files, plans, or settings…"
      onBell={() => notify(kpis ? `${kpis.nearLimit} account${kpis.nearLimit === 1 ? '' : 's'} near their limit and ${data?.pending.length ?? 0} change${data?.pending.length === 1 ? '' : 's'} awaiting review.` : 'No new notifications.')}>
      <GeoScopeBar scope={readGeoScope()} page="storage" />
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Storage &amp; Plans</h1>
            <p>Capacity, subscriptions, quotas, and storage health</p>
          </div>
          <div className={u.actions}>
            <button
              className={u.btn}
              disabled={!data}
              onClick={() => {
                policyRef.current?.scrollIntoView({behavior: 'smooth', block: 'center'});
                policyRef.current?.querySelector<HTMLElement>('select')?.focus();
              }}>
              <Settings size={16} /> Adjust Global Quota
            </button>
            <button className={`${u.btn} ${u.primary}`} onClick={exportCsv} disabled={!data}>
              <Download size={16} /> Export Report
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
        {data && !data.available ? <div className={u.error}>Account storage data is not available in this environment.</div> : null}

        <div className={u.kpis}>
          <div className={`${u.card} ${u.kpi}`}>
            <div className={u.kpiIcon} style={{background: '#e4eefc', color: '#2a5db8', width: 56, height: 56, borderRadius: '50%'}}>
              <Database size={24} />
            </div>
            <div>
              <span>Total Capacity</span>
              <strong>{kpis ? formatBytes(kpis.capacityBytes) : '—'}</strong>
              <small>Allocated across {plans.reduce((sum, plan) => sum + plan.accounts, 0)} accounts</small>
            </div>
          </div>
          <div className={`${u.card} ${u.kpi}`}>
            <Ring percent={kpis?.percentUsed ?? 0} />
            <div>
              <span>Used Storage</span>
              <strong>{kpis ? formatBytes(kpis.usedBytes) : '—'}</strong>
              <small>{kpis ? `${kpis.percentUsed < 0.01 && kpis.usedBytes > 0 ? '<0.01' : kpis.percentUsed.toFixed(2)}% of total capacity` : ''}</small>
            </div>
          </div>
          <div className={`${u.card} ${u.kpi}`}>
            <div className={u.kpiIcon} style={{background: '#dcf5ea', color: '#0a8a62', width: 56, height: 56, borderRadius: '50%'}}>
              <HardDrive size={24} />
            </div>
            <div>
              <span>Available Storage</span>
              <strong>{kpis ? formatBytes(kpis.availableBytes) : '—'}</strong>
              <small>{kpis ? `${(100 - kpis.percentUsed).toFixed(2)}% remaining` : ''}</small>
            </div>
          </div>
          <div className={`${u.card} ${u.kpi} ${s.kpiWarn}`}>
            <div className={u.kpiIcon} style={{background: '#fff1dc', color: '#e8890c', width: 56, height: 56, borderRadius: '50%'}}>
              <TriangleAlert size={24} />
            </div>
            <div>
              <span>Near Limit Accounts</span>
              <strong>{kpis ? kpis.nearLimit.toLocaleString() : '—'}</strong>
              <small>≥ 90% of quota used</small>
            </div>
          </div>
        </div>

        <div className={s.grid2}>
          <section className={`${u.card} ${s.panel}`} aria-label="Storage usage trend">
            <div className={s.panelHead}>
              <div>
                <h3>Storage Usage Trend</h3>
                <p>Stored bytes by category ({rangeLabel}). Current files by upload date; deleted files are not counted.</p>
              </div>
              <select className={`${u.field} ${s.dateSelect}`} aria-label="Date range" value={range} onChange={event => setRange(Number(event.target.value))}>
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
                <option value={365}>Last 12 months</option>
              </select>
            </div>
            {data ? <TrendChart series={data.series} /> : <div className={u.empty}>{loading ? 'Loading usage…' : 'No usage data.'}</div>}
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Storage health and forecast">
            <div className={s.panelHead}>
              <h3>Storage Health &amp; Forecast</h3>
              <select className={u.field} aria-label="Forecast period" value={forecast} onChange={event => setForecast(Number(event.target.value))}>
                <option value={30}>Next 30 days</option>
                <option value={60}>Next 60 days</option>
                <option value={90}>Next 90 days</option>
              </select>
            </div>
            <div className={s.healthBox}>
              {data?.health.status === 'Normal' ? <CircleCheck size={30} color="#0ea878" /> : <CircleAlert size={30} color="#e94b50" />}
              <div>
                <b>Storage Health</b>
                <small>{data?.health.message ?? 'Loading…'}</small>
              </div>
              <span className={healthClass}>{data?.health.status ?? '—'}</span>
            </div>
            <div className={s.growth}>
              <div className={s.growthTop}>
                <div>
                  <b>
                    <TrendingUp size={16} style={{verticalAlign: '-3px'}} /> Usage Growth Estimate
                  </b>
                  <strong>+{formatBytes(forecastData?.growthBytes ?? 0)}</strong>
                  <small>Over the next {forecast} days</small>
                </div>
                <div style={{textAlign: 'right'}}>
                  <span className={s.badgeBlue}>
                    {forecastData?.changePercent == null ? 'No baseline' : `${forecastData.changePercent >= 0 ? '+' : ''}${forecastData.changePercent.toFixed(0)}%`}
                  </span>
                  <br />
                  <small>vs. previous {forecast} days</small>
                </div>
              </div>
            </div>
            <div className={s.projection}>
              <div className={s.bar} role="img" aria-label={`Projected usage ${projectedPercent.toFixed(2)} percent of capacity`}>
                <span style={{width: `${Math.max(projectedPercent, projectedPercent > 0 ? 1 : 0)}%`, background: '#1a73e8'}} />
              </div>
              <p>
                Projected usage in {forecast} days: {formatBytes(forecastData?.projectedBytes ?? 0)} / {formatBytes(forecastData?.capacityBytes ?? 0)}
              </p>
            </div>
            <p className={s.note}>The projection assumes the volume uploaded in the last {forecast} days repeats over the next {forecast} days.</p>
          </section>
        </div>

        <div className={s.half}>
          <section className={`${u.card} ${s.panel}`} aria-label="Plan distribution">
            <div className={s.panelHead}>
              <div>
                <h3>Plan Distribution</h3>
                <p>Accounts and storage allocation by plan</p>
              </div>
            </div>
            <div className={u.tableWrap} style={{margin: 0}}>
              <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                <thead>
                  <tr>
                    <th>Plan</th>
                    <th>Accounts</th>
                    <th>Total Allocated</th>
                    <th>Avg. Utilization</th>
                    <th>Monthly Price</th>
                  </tr>
                </thead>
                <tbody>
                  {plans.map((plan, index) => {
                    const Icon = PLAN_ICON[Math.min(index, PLAN_ICON.length - 1)]!;
                    const util = Math.min(100, plan.avgUtilization);
                    return (
                      <tr key={plan.id}>
                        <td>
                          <span className={s.planName}>
                            <Icon size={18} /> {plan.name}
                          </span>
                        </td>
                        <td>{plan.accounts.toLocaleString()}</td>
                        <td>{formatGb(plan.allocatedGb)}</td>
                        <td>
                          <span className={s.utilCell}>
                            {plan.avgUtilization < 0.1 && plan.accounts ? '<0.1' : plan.avgUtilization.toFixed(1)}%
                            <span className={s.bar}>
                              <span style={{width: `${util}%`, background: ['#12ad9c', '#2f8cf0', '#7c4dff', '#102039'][index % 4]}} />
                            </span>
                          </span>
                        </td>
                        <td>{money(plan.priceCents)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!loading && !plans.length ? <div className={u.empty}>No plans found.</div> : null}
            </div>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Quota alerts">
            <div className={s.panelHead}>
              <h3>Quota Alerts</h3>
              <span className={u.empty} style={{padding: 0, fontSize: 12}}>
                Accounts at 80% of quota or more
              </span>
            </div>
            <div className={u.tableWrap} style={{margin: 0}}>
              <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Plan</th>
                    <th>Usage</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.alerts ?? []).map(alert => (
                    <tr key={alert.id}>
                      <td>
                        <span className={u.person}>
                          <span className={u.avatar}>{initials(alert.name)}</span>
                          <span>
                            {alert.name}
                            <br />
                            <small style={{color: '#71819b', fontWeight: 400}}>{alert.email}</small>
                          </span>
                        </span>
                      </td>
                      <td>{plans.find(plan => plan.id === alert.plan)?.name ?? alert.plan}</td>
                      <td>
                        <div style={{minWidth: 130}}>
                          {formatBytes(alert.usedBytes)} / {formatGb(alert.quotaGb)} · {alert.percent.toFixed(0)}%
                          <div className={s.bar} style={{marginTop: 4, height: 5}}>
                            <span style={{width: `${Math.min(100, alert.percent)}%`, background: alert.severity === 'Critical' ? '#e94b50' : '#f08a24'}} />
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={`${s.sev} ${alert.severity === 'Critical' ? s.sevCritical : s.sevWarning}`}>{alert.severity}</span>
                      </td>
                      <td>
                        <button className={s.manage} onClick={() => { setFormError(''); setDialog({kind: 'manage', alert}); }}>
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!loading && !(data?.alerts ?? []).length ? <div className={u.empty}>No accounts are close to their quota.</div> : null}
            </div>
          </section>
        </div>

        <div className={s.half}>
          <section className={`${u.card} ${s.panel}`} aria-label="Plan configuration">
            <div className={s.panelHead}>
              <div>
                <h3>Plan Configuration</h3>
                <p>Storage limits and entitlements for each plan</p>
              </div>
              <button className={u.btn} style={{height: 32}} disabled={!plans.length} onClick={() => { setFormError(''); setDialog({kind: 'plan'}); }}>
                <Settings size={14} /> Edit Plan Settings
              </button>
            </div>
            <div className={u.tableWrap} style={{margin: 0}}>
              <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                <thead>
                  <tr>
                    <th>Plan</th>
                    <th>Storage (per account)</th>
                    <th>Devices</th>
                    <th>Recovery cases</th>
                    <th>Evidence export</th>
                  </tr>
                </thead>
                <tbody>
                  {plans.map((plan, index) => {
                    const Icon = PLAN_ICON[Math.min(index, PLAN_ICON.length - 1)]!;
                    return (
                      <tr key={plan.id}>
                        <td>
                          <span className={s.planName}>
                            <Icon size={16} /> {plan.name}
                          </span>
                        </td>
                        <td>{formatGb(plan.storageGb)}</td>
                        <td>{plan.deviceLimit ?? 'Unlimited'}</td>
                        <td>{plan.recoveryCaseLimit ?? 'Unlimited'}</td>
                        <td>{plan.evidenceExport}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Global quota policy" ref={policyRef}>
            <div className={s.panelHead}>
              <div>
                <h3>Global Quota Policy</h3>
                <p>Default quotas and storage policies applied to all accounts</p>
              </div>
            </div>
            {merged ? (
              <div className={s.policyGrid}>
                <label>
                  Default plan for new users
                  <select className={u.field} value={merged.defaultPlan} onChange={event => setDraft({...draft, defaultPlan: event.target.value})}>
                    {plans.map(plan => (
                      <option key={plan.id} value={plan.id}>
                        {plan.name} ({formatGb(plan.storageGb)})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Global file size limit
                  <select className={u.field} value={merged.maxFileSizeMb} onChange={event => setDraft({...draft, maxFileSizeMb: Number(event.target.value)})}>
                    {[50, 100, 250, 500, 1024, 5120].map(mb => (
                      <option key={mb} value={mb}>
                        {mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}
                      </option>
                    ))}
                  </select>
                  <small>Applies to all plans unless a plan overrides it.</small>
                </label>
                <label>
                  Quota notifications
                  <select className={u.field} value={merged.inactivePolicy} onChange={event => setDraft({...draft, inactivePolicy: event.target.value as Policy['inactivePolicy']})}>
                    <option value="none">Off</option>
                    <option value="warn80">Warn at 80%</option>
                    <option value="warn90">Warn at 90%</option>
                  </select>
                  <small>Notify account owners when storage reaches this level.</small>
                </label>
                <label>
                  Retention for deleted files
                  <select className={u.field} value={merged.deletedRetentionDays} onChange={event => setDraft({...draft, deletedRetentionDays: Number(event.target.value)})}>
                    {[7, 14, 30, 60, 90].map(days => (
                      <option key={days} value={days}>
                        {days} days
                      </option>
                    ))}
                  </select>
                  <small>Files are permanently deleted after this period.</small>
                </label>
              </div>
            ) : (
              <div className={u.empty}>Loading policy…</div>
            )}
            <div className={s.policyActions}>
              <button className={u.btn} disabled={!hasDraft} onClick={() => setDraft({})}>
                Reset
              </button>
              <button
                className={`${u.btn} ${u.primary}`}
                disabled={!hasDraft}
                onClick={() => {
                  setFormError('');
                  setDialog({kind: 'review', scope: 'storage', title: 'Review global quota policy', changes: dirty});
                }}>
                Review &amp; Save Changes
              </button>
            </div>
            {(data?.pending ?? []).map(record => (
              <div key={record.id} className={s.pendingBox}>
                <b>{record.payload.scope === 'plan' ? 'Plan change' : 'Policy change'} awaiting approval</b>
                <small>
                  Requested by {record.requestedBy}
                  <br />
                  {Object.entries(record.payload.changes)
                    .map(([key, value]) => describe(key, value, plans))
                    .join(' · ')}
                  {record.payload.planId ? ` (${plans.find(plan => plan.id === record.payload.planId)?.name ?? record.payload.planId})` : ''}
                </small>
                <button className={s.smallBtn} disabled={record.ownerId === me?.id} title={record.ownerId === me?.id ? 'Another administrator must review your request' : undefined} onClick={() => void decide(record, 'APPROVED')}>
                  Approve
                </button>
                <button className={s.smallBtn} disabled={record.ownerId === me?.id} onClick={() => void decide(record, 'REJECTED')}>
                  Reject
                </button>
              </div>
            ))}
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
            {dialog.kind === 'manage' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void saveQuota(dialog.alert, Number(new FormData(event.currentTarget).get('quota')));
                }}>
                <h2 id="dialog-title">{dialog.alert.name}</h2>
                <p>{dialog.alert.fullEmail}</p>
                <dl className={u.detail}>
                  <dt>Plan</dt>
                  <dd>{plans.find(plan => plan.id === dialog.alert.plan)?.name ?? dialog.alert.plan}</dd>
                  <dt>Used</dt>
                  <dd>
                    {formatBytes(dialog.alert.usedBytes)} of {formatGb(dialog.alert.quotaGb)} ({dialog.alert.percent.toFixed(1)}%)
                  </dd>
                  <dt>Status</dt>
                  <dd>{dialog.alert.severity}</dd>
                </dl>
                <label>
                  New storage quota (GB)
                  <input className={u.field} name="quota" type="number" step="0.1" min="0.1" max="100000" required defaultValue={Math.max(dialog.alert.quotaGb * 2, 1)} autoFocus />
                </label>
                <p className={s.usageLine}>Account-level quota changes apply immediately and are recorded in the audit trail.</p>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Saving…' : 'Set quota'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'plan' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const plan = plans.find(item => item.id === form.get('planId'));
                  if (!plan) return;
                  const changes: Record<string, number> = {};
                  const storageGb = Number(form.get('storageGb'));
                  const deviceLimit = Number(form.get('deviceLimit'));
                  const recoveryCaseLimit = Number(form.get('recoveryCaseLimit'));
                  const priceCents = Math.round(Number(form.get('price')) * 100);
                  if (storageGb !== plan.storageGb) changes.storageGb = storageGb;
                  if (plan.deviceLimit !== null && deviceLimit !== plan.deviceLimit) changes.deviceLimit = deviceLimit;
                  if (plan.recoveryCaseLimit !== null && recoveryCaseLimit !== plan.recoveryCaseLimit) changes.recoveryCaseLimit = recoveryCaseLimit;
                  if (priceCents !== plan.priceCents) changes.priceCents = priceCents;
                  if (!Object.keys(changes).length) {
                    setFormError('Change at least one setting.');
                    return;
                  }
                  setFormError('');
                  setDialog({kind: 'review', scope: 'plan', planId: plan.id, title: `Review changes to ${plan.name}`, changes});
                }}>
                <PlanForm plans={plans} formError={formError} onCancel={() => setDialog(null)} />
              </form>
            ) : null}

            {dialog.kind === 'review' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitReview(dialog, String(new FormData(event.currentTarget).get('note') || '').trim());
                }}>
                <h2 id="dialog-title">{dialog.title}</h2>
                <p>Another administrator must approve this before it takes effect. It is recorded in the audit trail.</p>
                <ul className={s.changeList}>
                  {Object.entries(dialog.changes).map(([key, value]) => (
                    <li key={key}>{describe(key, value, plans)}</li>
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

function PlanForm({plans, formError, onCancel}: {plans: Plan[]; formError: string; onCancel: () => void}) {
  const [planId, setPlanId] = useState(plans[0]?.id ?? '');
  const plan = plans.find(item => item.id === planId) ?? plans[0];
  return (
    <>
      <h2 id="dialog-title">Edit plan settings</h2>
      <p>Changes go through review before they apply.</p>
      <label>
        Plan
        <select className={u.field} name="planId" value={planId} onChange={event => setPlanId(event.target.value)} autoFocus>
          {plans.map(item => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {plan ? (
        <div key={plan.id}>
          <div className={s.fieldRow}>
            <label>
              Storage per account (GB)
              <input className={u.field} name="storageGb" type="number" min="1" max="100000" step="1" defaultValue={plan.storageGb} required />
            </label>
            <label>
              Monthly price (USD)
              <input className={u.field} name="price" type="number" min="0" max="10000" step="0.01" defaultValue={(plan.priceCents / 100).toFixed(2)} required />
            </label>
          </div>
          <div className={s.fieldRow}>
            <label>
              Device limit
              <input className={u.field} name="deviceLimit" type="number" min="1" max="100000" step="1" defaultValue={plan.deviceLimit ?? ''} disabled={plan.deviceLimit === null} placeholder="Unlimited" />
            </label>
            <label>
              Recovery case limit
              <input className={u.field} name="recoveryCaseLimit" type="number" min="1" max="100000" step="1" defaultValue={plan.recoveryCaseLimit ?? ''} disabled={plan.recoveryCaseLimit === null} placeholder="Unlimited" />
            </label>
          </div>
        </div>
      ) : null}
      {formError ? (
        <div className={u.error} role="alert">
          {formError}
        </div>
      ) : null}
      <div className={u.dialogActions}>
        <button type="button" className={u.btn} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className={`${u.btn} ${u.primary}`}>
          Review changes
        </button>
      </div>
    </>
  );
}
