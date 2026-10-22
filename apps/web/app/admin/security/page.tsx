'use client';

import GeoScopeBar from '@/components/admin/geo-scope-bar';
import {readGeoScope, withGeo} from '@/lib/geo-scope';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Bell,
  ChevronRight,
  CircleAlert,
  Database,
  Download,
  FileText,
  Link2,
  Lock,
  Monitor,
  Settings,
  ShieldCheck,
  Skull,
  Users,
  Bug,
} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';
import s from './security.module.css';

type Severity = 'Critical' | 'High' | 'Medium' | 'Low';
type Status = 'OPEN' | 'INVESTIGATING' | 'RESOLVED';
type AlertRow = {
  key: string;
  type: 'audit' | 'signin' | 'file';
  time: string;
  title: string;
  user: string | null;
  source: string;
  severity: Severity;
  status: Status;
};
type Policy = {key: string; name: string; detail: string; enabled: boolean; href: string | null};
type Overview = {
  available: boolean;
  days: number;
  kpis: {
    openAlerts: number;
    openAlertsChange: number | null;
    mfaPercent: number;
    mfaUsers: number;
    totalUsers: number;
    riskySignIns: number;
    riskySignInsChange: number | null;
    protectedPercent: number | null;
    files: number;
  };
  series: {day: string; critical: number; high: number; medium: number; low: number; info: number}[];
  threats: {signIns: number; downloads: number | null; publicLinks: number; malware: number};
  alerts: AlertRow[];
  identity: {mfaUsers: number; totalUsers: number; privileged: number; liveSessions: number; flaggedSessions: number};
  policies: Policy[];
};
type Dialog = {kind: 'alert'; alert: AlertRow} | {kind: 'policies'} | null;
type SortKey = 'time' | 'title' | 'user' | 'source' | 'severity' | 'status';

const LEVELS = [
  {key: 'critical', label: 'Critical', color: '#e5303a'},
  {key: 'high', label: 'High', color: '#f2692c'},
  {key: 'medium', label: 'Medium', color: '#f7b731'},
  {key: 'low', label: 'Low', color: '#1f73e8'},
  {key: 'info', label: 'Informational', color: '#98a2b3'},
] as const;
const SEV_CLASS: Record<string, string> = {Critical: s.sevCritical, High: s.sevHigh, Medium: s.sevMedium, Low: s.sevLow};
const SEV_ORDER: Record<string, number> = {Critical: 0, High: 1, Medium: 2, Low: 3};
const STATUS_LABEL: Record<Status, string> = {OPEN: 'Open', INVESTIGATING: 'Investigating', RESOLVED: 'Resolved'};
const STATUS_CLASS: Record<Status, string> = {OPEN: s.stOpen, INVESTIGATING: s.stInvestigating, RESOLVED: s.stResolved};

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(withGeo(`/api/operations/${path}`, method === 'GET' ? readGeoScope() : {countryCode: '', regionCode: ''}), {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fsecurity');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok)
    throw new Error(result.error || (response.status === 403 ? 'Administrator access is required.' : 'Unable to complete the operation.'));
  return result;
}
function trendText(change: number | null) {
  if (change === null) return 'No previous data to compare';
  if (Math.abs(change) < 0.5) return '0% vs. previous period';
  return `${change > 0 ? '+' : ''}${change.toFixed(0)}% vs. previous period`;
}

function EventsChart({series}: {series: Overview['series']}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = 250;
  const pad = {l: 40, r: 10, t: 10, b: 28};
  const totals = series.map(point => LEVELS.reduce((sum, level) => sum + point[level.key], 0));
  const rawMax = Math.max(...totals, 4);
  const step = rawMax <= 10 ? 2 : rawMax <= 20 ? 5 : rawMax <= 50 ? 10 : Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = Math.ceil(rawMax / step) * step;
  const slot = (W - pad.l - pad.r) / series.length;
  const barW = Math.max(3, slot * 0.7);
  const y = (value: number) => pad.t + (1 - value / max) * (H - pad.t - pad.b);
  const labelEvery = Math.max(1, Math.round(series.length / 9));
  const ticks = Array.from({length: max / step + 1}, (_, index) => index * step);

  return (
    <div className={s.chartWrap}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Security events per day by severity"
        onMouseLeave={() => setHover(null)}
        onMouseMove={event => {
          const box = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - box.left) / box.width) * W;
          const index = Math.floor((px - pad.l) / slot);
          setHover(index >= 0 && index < series.length ? index : null);
        }}>
        {ticks.map(tick => (
          <g key={tick}>
            <line x1={pad.l} x2={W - pad.r} y1={y(tick)} y2={y(tick)} stroke="#e8edf5" />
            <text x={pad.l - 8} y={y(tick) + 4} textAnchor="end" fontSize="11" fill="#5d6d86">
              {tick}
            </text>
          </g>
        ))}
        {series.map((point, index) => {
          let base = 0;
          return (
            <g key={point.day}>
              {LEVELS.map(level => {
                const value = point[level.key];
                if (!value) return null;
                const top = y(base + value);
                const bottom = y(base);
                base += value;
                return <rect key={level.key} x={pad.l + index * slot + (slot - barW) / 2} y={top} width={barW} height={Math.max(0, bottom - top)} fill={level.color} />;
              })}
              {index % labelEvery === 0 ? (
                <text x={pad.l + index * slot + slot / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="#5d6d86">
                  {new Date(`${point.day}T00:00:00`).toLocaleDateString([], {month: 'short', day: 'numeric'})}
                </text>
              ) : null}
            </g>
          );
        })}
        {hover !== null ? <rect x={pad.l + hover * slot} y={pad.t} width={slot} height={H - pad.t - pad.b} fill="#132341" opacity="0.06" /> : null}
      </svg>
      {hover !== null && series[hover] ? (
        <div className={s.tip} style={{left: `${Math.min(76, Math.max(2, ((pad.l + hover * slot) / W) * 100 - 4))}%`}}>
          <b>{new Date(`${series[hover]!.day}T00:00:00`).toLocaleDateString([], {dateStyle: 'medium'})}</b>
          {LEVELS.map(level => (
            <div key={level.key}>
              <span style={{color: level.color}}>●</span> {level.label}: {series[hover]![level.key]}
            </div>
          ))}
        </div>
      ) : null}
      <div className={s.legend}>
        {LEVELS.map(level => (
          <span key={level.key}>
            <i style={{background: level.color}} />
            {level.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function SecurityCenterPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [me, setMe] = useState<{name: string} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [days, setDays] = useState(30);
  const [typeFilter, setTypeFilter] = useState<'' | AlertRow['type']>('');
  const [openOnly, setOpenOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [sort, setSort] = useState<{key: SortKey; desc: boolean}>({key: 'time', desc: true});
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const alertsRef = useRef<HTMLElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const [overview, summary] = await Promise.all([api(`security-overview?days=${days}`), api('summary')]);
      setData(overview);
      setMe({name: summary.user?.name || 'Administrator'});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load security data.');
    } finally {
      setLoading(false);
    }
  }, [days]);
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

  const rows = useMemo(() => {
    const list = (data?.alerts ?? []).filter(alert => (!typeFilter || alert.type === typeFilter) && (!openOnly || alert.status !== 'RESOLVED'));
    const dir = sort.desc ? -1 : 1;
    return [...list].sort((a, b) => {
      let diff = 0;
      if (sort.key === 'time') diff = new Date(a.time).getTime() - new Date(b.time).getTime();
      else if (sort.key === 'severity') diff = (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9);
      else diff = String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''));
      return diff * dir;
    });
  }, [data, typeFilter, openOnly, sort]);
  const visible = showAll ? rows : rows.slice(0, 5);

  function focusAlerts(type: '' | AlertRow['type'], open: boolean) {
    setTypeFilter(type);
    setOpenOnly(open);
    setShowAll(true);
    alertsRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
  function toggleSort(key: SortKey) {
    setSort(current => (current.key === key ? {key, desc: !current.desc} : {key, desc: key === 'time'}));
  }

  async function setStatus(alert: AlertRow, status: Status) {
    setBusy(true);
    try {
      await api('security-alerts', 'PATCH', {key: alert.key, status});
      setDialog(null);
      await load();
      notify(`Alert marked ${STATUS_LABEL[status].toLowerCase()} and recorded in the audit trail.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to update the alert.');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    if (!data) return;
    const lines = [['Time', 'Alert', 'User', 'Source', 'Severity', 'Status'], ...rows.map(a => [a.time, a.title, a.user ?? '', a.source, a.severity, STATUS_LABEL[a.status]])];
    const blob = new Blob([lines.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n')], {type: 'text/csv'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'security-alerts.csv';
    link.click();
    URL.revokeObjectURL(link.href);
    notify(`Exported ${rows.length} alerts.`);
  }

  const kpis = data?.kpis;
  const th = data?.threats;
  const identity = data?.identity;
  const mfaPct = identity && identity.totalUsers ? (identity.mfaUsers / identity.totalUsers) * 100 : 0;
  const trendClass = (change: number | null | undefined, badWhenUp = true) =>
    change == null || Math.abs(change) < 0.5 ? s.trendFlat : (change > 0) === badWhenUp ? s.trendBad : s.trendGood;

  const threatRows = [
    {
      title: 'Suspicious sign-ins',
      detail: 'Refresh-token reuse detected on a session',
      count: th?.signIns ?? 0,
      severity: (th?.signIns ?? 0) > 0 ? 'High' : 'None',
      icon: <Skull size={20} />,
      bg: '#fde4e5',
      fg: '#c63a3f',
      action: () => focusAlerts('signin', false),
    },
    {
      title: 'Unusual downloads',
      detail: 'Not monitored: download activity is not collected yet',
      count: null,
      severity: 'None',
      icon: <Download size={20} />,
      bg: '#ffeadb',
      fg: '#d9691c',
      action: null,
    },
    {
      title: 'Public link exposure',
      detail: 'Active links that anyone with the link can open',
      count: th?.publicLinks ?? 0,
      severity: (th?.publicLinks ?? 0) > 0 ? 'Medium' : 'None',
      icon: <Link2 size={20} />,
      bg: '#ece4fb',
      fg: '#6b43c9',
      action: () => window.location.assign('/admin/files'),
    },
    {
      title: 'Malware detections',
      detail: 'Files quarantined by scanning or review',
      count: th?.malware ?? 0,
      severity: (th?.malware ?? 0) > 0 ? 'Critical' : 'None',
      icon: <Bug size={20} />,
      bg: '#dcf5ea',
      fg: '#0a8a62',
      action: () => focusAlerts('file', false),
    },
  ];

  return (
    <AdminShell
      active="security"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? 'Admin' : 'Verifying access'}
      alerts={kpis?.openAlerts ?? 0}
      searchLabel="Search users, files, policies, or anything…"
      onBell={() => notify(kpis ? `${kpis.openAlerts} open security alert${kpis.openAlerts === 1 ? '' : 's'}.` : 'No new notifications.')}>
      <GeoScopeBar scope={readGeoScope()} page="security" />
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Security Center</h1>
            <p>Threat visibility, identity protection, and policy enforcement</p>
          </div>
          <div className={u.actions}>
            <button className={`${u.btn} ${u.primary}`} disabled={!data} onClick={() => focusAlerts('', true)}>
              <Bell size={16} /> Review Alerts
            </button>
            <button className={u.btn} onClick={() => setDialog({kind: 'policies'})}>
              <Settings size={16} /> Manage Policies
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
        {data && !data.available ? <div className={u.error}>Security event data is not available in this environment.</div> : null}

        <div className={u.kpis}>
          <div className={`${u.card} ${u.kpi}`}>
            <div className={u.kpiIcon} style={{background: '#fde4e5', color: '#c63a3f', width: 56, height: 56, borderRadius: '50%'}}>
              <CircleAlert size={26} />
            </div>
            <div>
              <span>Open Security Alerts</span>
              <strong>{kpis ? kpis.openAlerts : '—'}</strong>
              <small className={`${s.trend} ${trendClass(kpis?.openAlertsChange)}`}>{trendText(kpis?.openAlertsChange ?? null)}</small>
            </div>
          </div>
          <div className={`${u.card} ${u.kpi}`}>
            <div className={u.kpiIcon} style={{background: '#e4eefc', color: '#2a5db8', width: 56, height: 56, borderRadius: '50%'}}>
              <Users size={26} />
            </div>
            <div>
              <span>MFA Adoption</span>
              <strong>{kpis ? `${Math.round(kpis.mfaPercent)}%` : '—'}</strong>
              <small className={`${s.trend} ${kpis && kpis.mfaPercent >= 90 ? s.trendGood : s.trendBad}`}>
                {kpis ? `${kpis.mfaUsers} of ${kpis.totalUsers} accounts` : ''}
              </small>
            </div>
          </div>
          <div className={`${u.card} ${u.kpi}`}>
            <div className={u.kpiIcon} style={{background: '#ece4fb', color: '#6b43c9', width: 56, height: 56, borderRadius: '50%'}}>
              <ShieldCheck size={26} />
            </div>
            <div>
              <span>Risky Sign-ins</span>
              <strong>{kpis ? kpis.riskySignIns : '—'}</strong>
              <small className={`${s.trend} ${trendClass(kpis?.riskySignInsChange)}`}>{trendText(kpis?.riskySignInsChange ?? null)}</small>
            </div>
          </div>
          <div className={`${u.card} ${u.kpi}`}>
            <div className={u.kpiIcon} style={{background: '#dcf5ea', color: '#0a8a62', width: 56, height: 56, borderRadius: '50%'}}>
              <FileText size={26} />
            </div>
            <div>
              <span>Protected Files</span>
              <strong>{kpis?.protectedPercent == null ? '—' : `${Math.round(kpis.protectedPercent)}%`}</strong>
              <small className={`${s.trend} ${s.trendFlat}`}>{kpis ? `Encrypted and scanned · ${kpis.files} files` : ''}</small>
            </div>
          </div>
        </div>

        <div className={s.row1}>
          <section className={`${u.card} ${s.panel}`} aria-label="Security events">
            <div className={s.panelHead}>
              <h3>Security Events</h3>
              <select className={u.field} aria-label="Date range" value={days} onChange={event => setDays(Number(event.target.value))}>
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
              </select>
            </div>
            {data ? <EventsChart series={data.series} /> : <div className={u.empty}>{loading ? 'Loading events…' : 'No event data.'}</div>}
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Threat overview">
            <div className={s.panelHead}>
              <h3>Threat Overview</h3>
              <button className={s.linkBtn} onClick={() => focusAlerts('', false)}>
                View All Threats →
              </button>
            </div>
            {threatRows.map(row => (
              <div key={row.title} className={s.threat}>
                <span className={s.threatIcon} style={{background: row.bg, color: row.fg}}>
                  {row.icon}
                </span>
                <div className={s.threatBody}>
                  <b>{row.title}</b>
                  <small>{row.detail}</small>
                </div>
                <span className={s.count}>{row.count === null ? '—' : row.count}</span>
                <span className={`${s.sev} ${SEV_CLASS[row.severity] || s.sevNone}`}>{row.count === null ? 'n/a' : row.severity}</span>
                <button className={s.investigate} disabled={!row.action} onClick={() => row.action?.()}>
                  Investigate
                </button>
              </div>
            ))}
          </section>
        </div>

        <div className={s.row2}>
          <section className={`${u.card} ${s.panel}`} aria-label="Recent security alerts" ref={alertsRef}>
            <div className={s.panelHead}>
              <h3>Recent Security Alerts</h3>
              <span style={{display: 'flex', gap: 14, alignItems: 'center'}}>
                {typeFilter || openOnly ? (
                  <button className={s.linkBtn} onClick={() => { setTypeFilter(''); setOpenOnly(false); }}>
                    Clear filter
                  </button>
                ) : null}
                <button className={s.linkBtn} onClick={() => setShowAll(value => !value)}>
                  {showAll ? 'Show fewer' : 'View All Alerts →'}
                </button>
              </span>
            </div>
            <div className={u.tableWrap} style={{margin: 0}}>
              <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                <thead>
                  <tr>
                    {(
                      [
                        ['time', 'Time'],
                        ['title', 'Alert'],
                        ['user', 'User'],
                        ['source', 'Source'],
                        ['severity', 'Severity'],
                        ['status', 'Status'],
                      ] as [SortKey, string][]
                    ).map(([key, label]) => (
                      <th key={key}>
                        <button className={s.sortBtn} onClick={() => toggleSort(key)} aria-label={`Sort by ${label}`}>
                          {label} {sort.key === key ? (sort.desc ? '↓' : '↑') : '↕'}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map(alert => (
                    <tr key={alert.key} className={s.alertRow} onClick={() => setDialog({kind: 'alert', alert})}>
                      <td style={{whiteSpace: 'nowrap'}}>{new Date(alert.time).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})}</td>
                      <td className={s.alertTitle}>{alert.title}</td>
                      <td className={s.userCell} title={alert.user ?? undefined}>{alert.user ?? '—'}</td>
                      <td>{alert.source}</td>
                      <td>
                        <span className={`${s.sev} ${SEV_CLASS[alert.severity]}`}>{alert.severity}</span>
                      </td>
                      <td>
                        <span className={`${s.st} ${STATUS_CLASS[alert.status]}`}>{STATUS_LABEL[alert.status]}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {loading ? <div className={u.empty}>Loading alerts…</div> : null}
              {!loading && !rows.length ? <div className={u.empty}>{typeFilter || openOnly ? 'No alerts match this filter.' : 'No security alerts in this period.'}</div> : null}
            </div>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Identity protection">
            <div className={s.panelHead}>
              <h3>Identity Protection</h3>
            </div>
            <div className={s.idRow}>
              <span className={s.idIcon}>
                <Users size={20} />
              </span>
              <div className={s.idBody}>
                <span>MFA Coverage</span>
                <strong>{Math.round(mfaPct)}%</strong>
                <div className={s.bar} role="img" aria-label={`MFA coverage ${mfaPct.toFixed(0)} percent`}>
                  <span style={{width: `${mfaPct}%`}} />
                </div>
                <small style={{textAlign: 'right'}}>
                  {identity?.mfaUsers ?? 0} / {identity?.totalUsers ?? 0} users
                </small>
              </div>
            </div>
            <button className={s.idRow} onClick={() => window.location.assign('/admin/users')}>
              <span className={s.idIcon}>
                <Lock size={20} />
              </span>
              <div className={s.idBody}>
                <span>Privileged Accounts</span>
                <strong>{identity?.privileged ?? 0}</strong>
                <small>Admin, staff and high-privilege accounts</small>
              </div>
              <ChevronRight size={16} />
            </button>
            <button className={s.idRow} onClick={() => focusAlerts('signin', false)}>
              <span className={s.idIcon}>
                <Monitor size={20} />
              </span>
              <div className={s.idBody}>
                <span>Session Risk</span>
                <strong>{identity?.flaggedSessions ?? 0}</strong>
                <small>Of {identity?.liveSessions ?? 0} active sessions flagged for token reuse</small>
              </div>
              <ChevronRight size={16} />
            </button>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Security policies">
            <div className={s.panelHead}>
              <h3>Security Policies</h3>
              <button className={s.linkBtn} onClick={() => setDialog({kind: 'policies'})}>
                Manage All →
              </button>
            </div>
            {(data?.policies ?? []).map(policy => {
              const Icon = policy.key === 'password' ? Lock : policy.key === 'links' ? Link2 : policy.key === 'encryption' ? Database : FileText;
              return (
                <button key={policy.key} className={s.policyRow} disabled={!policy.href} onClick={() => policy.href && window.location.assign(policy.href)}>
                  <span className={s.idIcon}>
                    <Icon size={19} />
                  </span>
                  <span className={s.policyBody}>
                    <b>{policy.name}</b>
                    <small>{policy.detail}</small>
                  </span>
                  <span className={`${s.st} ${policy.enabled ? s.on : s.off}`}>{policy.enabled ? 'Enabled' : 'Review'}</span>
                  {policy.href ? <ChevronRight size={16} /> : null}
                </button>
              );
            })}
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
            {dialog.kind === 'alert' ? (
              <div>
                <h2 id="dialog-title">{dialog.alert.title}</h2>
                <p>Security alert details</p>
                <dl className={u.detail}>
                  <dt>Time</dt>
                  <dd>{new Date(dialog.alert.time).toLocaleString()}</dd>
                  <dt>User</dt>
                  <dd>{dialog.alert.user ?? 'Unknown'}</dd>
                  <dt>Source</dt>
                  <dd>{dialog.alert.source}</dd>
                  <dt>Severity</dt>
                  <dd>{dialog.alert.severity}</dd>
                  <dt>Status</dt>
                  <dd>{STATUS_LABEL[dialog.alert.status]}</dd>
                </dl>
                <p className={s.muted}>Status changes are recorded in the audit trail with your name.</p>
                <div className={u.dialogActions}>
                  <button className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Close
                  </button>
                  {dialog.alert.status !== 'INVESTIGATING' && dialog.alert.status !== 'RESOLVED' ? (
                    <button className={u.btn} onClick={() => void setStatus(dialog.alert, 'INVESTIGATING')} disabled={busy}>
                      Mark investigating
                    </button>
                  ) : null}
                  {dialog.alert.status !== 'RESOLVED' ? (
                    <button className={`${u.btn} ${u.primary}`} onClick={() => void setStatus(dialog.alert, 'RESOLVED')} disabled={busy} autoFocus>
                      Resolve
                    </button>
                  ) : (
                    <button className={`${u.btn} ${u.primary}`} onClick={() => void setStatus(dialog.alert, 'OPEN')} disabled={busy} autoFocus>
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            ) : null}

            {dialog.kind === 'policies' ? (
              <div>
                <h2 id="dialog-title">Security policies</h2>
                <p>Where each control is managed.</p>
                <div className={s.alertDetail}>
                  {(data?.policies ?? []).map(policy => (
                    <div key={policy.key} className={s.policyRow} style={{cursor: 'default'}}>
                      <span className={s.policyBody}>
                        <b>{policy.name}</b>
                        <small>{policy.detail}</small>
                      </span>
                      <span className={`${s.st} ${policy.enabled ? s.on : s.off}`}>{policy.enabled ? 'Enabled' : 'Review'}</span>
                    </div>
                  ))}
                </div>
                <p className={s.muted}>Link sharing and data loss settings change in Files &amp; Sharing, where policy changes go through review. Password rules and encryption are enforced by the platform and are not editable here.</p>
                <div className={u.dialogActions}>
                  <button className={u.btn} onClick={() => setDialog(null)}>
                    Close
                  </button>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => window.location.assign('/admin/files')} autoFocus>
                    Open Files &amp; Sharing
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
