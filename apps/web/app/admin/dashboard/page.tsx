'use client';

import {useEffect, useRef, useState} from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  ChevronRight,
  CloudUpload,
  CreditCard,
  Crown,
  Database,
  Download,
  FileText,
  Folder,
  Globe,
  Headphones,
  Home,
  Link,
  Lock,
  Menu,
  Monitor,
  Search,
  Scale,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  UsersRound,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import OperationsMenus from '@/components/operations-menus';
import s from './dashboard.module.css';
import {useSidebarPin} from '@/lib/use-sidebar-pin';
import {ChevronLeft as EdgeLeft, ChevronRight as EdgeRight, PanelLeft as SideLeft, PanelRight as SideRight, Pin as PinIcon, PinOff as PinOffIcon} from 'lucide-react';
import OperationsPanel, {
  useOperationsSummary,
} from '@/components/operations-panel';
import {containDialogFocus} from '@/lib/dialog-focus';

type Overview = {
  updatedAt: string;
  administrator: {name: string; role: string};
  users: number | null;
  activeUsers: number | null;
  storageBytes: string | null;
  alerts: number | null;
  mfaEnabled: number | null;
  storageSeries: {date: string; bytes: string}[] | null;
  plans: {name: string; count: number}[] | null;
  activity:
    | {
        id: string;
        actor: string;
        action: string;
        severity: string;
        time: string;
      }[]
    | null;
  tickets:
    | {
        id: string;
        subject: string;
        category: string;
        status: string;
        time: string;
      }[]
    | null;
};
const navigation = [
  ['Overview', Home],
  ['Admin Center', Crown],
  ['Users & Teams', Users],
  ['Staff Management', UsersRound],
  ['Mapping', Globe],
  ['Complaints Map', Globe],
  ['Storage & Plans', Database],
  ['Files & Sharing', Folder],
  ['Security Center', ShieldCheck],
  ['Workflow & Automation', Workflow],
  ['Pending Approvals', ShieldCheck],
  ['Devices & Sessions', Monitor],
  ['Ownership Reviews', ShieldCheck],
  ['Billing', CreditCard],
  ['Device Catalog', Monitor],
  ['Support Tickets', Headphones],
  ['System Analytics', BarChart3],
  ['Audit Logs', FileText],
  ['Legal Holds', Scale],
  ['Integrations', Link],
  ['System Settings', Settings],
] as const;
// Same destinations as the shared AdminShell navigation, so the overview and every other admin page list the same pages.
const NAV_ROUTES: Record<string, string> = {
  'Admin Center': '/admin/admin-center',
  'Users & Teams': '/admin/users',
  'Staff Management': '/admin/staff',
  Mapping: '/admin/mapping',
  'Complaints Map': '/admin/complaints-map',
  'Storage & Plans': '/admin/storage',
  'Files & Sharing': '/admin/files',
  'Security Center': '/admin/security',
  'Workflow & Automation': '/admin/automation',
  'Pending Approvals': '/admin/reviews',
  'Devices & Sessions': '/admin/devices',
  'Ownership Reviews': '/admin/ownership-reviews',
  Billing: '/admin/billing',
  'Device Catalog': '/admin/catalog',
  'Support Tickets': '/admin/support',
  'System Analytics': '/admin/analytics',
  'Audit Logs': '/admin/audit',
  'Legal Holds': '/admin/legal-holds',
  Integrations: '/admin/integrations',
  'System Settings': '/admin/settings',
};
const controls = [
  [
    'User Access',
    'Invite, remove, and manage roles',
    Users,
    'Access changes require a dedicated, audited account-management workflow. No account changes can be made from this overview.',
  ],
  [
    'Quota Limits',
    'Set storage and file limits',
    Database,
    'Organization quota management is not connected yet. Storage shown here covers active secure files; device capacity is excluded.',
  ],
  [
    'Plan Management',
    'Manage plans and features',
    CreditCard,
    'The plan distribution shows assigned account plans. Subscription changes are not connected to this dashboard.',
  ],
  [
    'File & Share Governance',
    'Sharing, link settings, and DLP',
    Folder,
    'Organization sharing policies are not connected. Review the existing sharing controls before changing organization-wide access.',
  ],
  [
    'Retention Rules',
    'Configure data retention',
    Lock,
    'Organization retention controls are not connected. No retention or deletion jobs are triggered by this dashboard.',
  ],
  [
    'Maintenance Mode',
    'Manage service availability',
    SlidersHorizontal,
    'Maintenance switching is not connected. This dashboard cannot interrupt production services.',
  ],
  [
    'Feature Flags',
    'Review feature availability',
    Zap,
    'Organization feature-flag administration is not connected.',
  ],
  [
    'Webhook Integrations',
    'Manage external webhooks',
    Link,
    'Webhook configuration is not connected.',
  ],
] as const;
const number = (value: number | null | undefined) =>
  value == null ? '—' : value.toLocaleString();
const date = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

function StorageChart({series}: {series: Overview['storageSeries']}) {
  if (!series?.length)
    return (
      <div className={s.chartEmpty}>
        <div className={s.chartGrid} />
        <Database size={28} />
        <span>Storage monitoring unavailable</span>
      </div>
    );
  const maximum = Math.max(
    ...series.map(point => Number(point.bytes)),
    1024 ** 3,
  );
  const points = series.map(
    (point, index) =>
      `${50 + (index / Math.max(series.length - 1, 1)) * 630},${
        210 - (Number(point.bytes) / maximum) * 180
      }`,
  );
  return (
    <svg
      className={s.storageSvg}
      viewBox="0 0 710 260"
      role="img"
      aria-labelledby="storage-chart-title storage-chart-desc">
      <title id="storage-chart-title">
        Active secure-file storage by upload date
      </title>
      <desc id="storage-chart-desc">
        Cumulative size of currently active files uploaded by each date. Deleted
        files are excluded; this is not historical billed usage.
      </desc>
      <defs>
        <linearGradient id="admin-storage-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0866e8" stopOpacity=".24" />
          <stop offset="100%" stopColor="#0866e8" stopOpacity=".02" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3, 4].map(index => (
        <g key={index}>
          <line
            x1="50"
            x2="680"
            y1={210 - index * 45}
            y2={210 - index * 45}
            stroke="#e3eaf3"
          />
          <text
            x="40"
            y={214 - index * 45}
            textAnchor="end"
            fill="#687994"
            fontSize="10">
            {(((maximum / 1024 ** 3) * index) / 4).toLocaleString(undefined, {
              maximumFractionDigits: 1,
            })}
          </text>
        </g>
      ))}
      <text x="15" y="15" fill="#687994" fontSize="10">
        GB
      </text>
      <path
        d={`M${points[0]} L${points.join(' L')} L680,210 L50,210 Z`}
        fill="url(#admin-storage-fill)"
      />
      <polyline
        points={points.join(' ')}
        fill="none"
        stroke="#0866e8"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {series
        .map((point, index) => ({point, index}))
        // Label every 7th day, and the last day only when it will not collide with the previous label.
        .filter(({index}) => index % 7 === 0 || (index === series.length - 1 && index % 7 >= 4))
        .map(({point, index}) => (
          <text
            key={`${point.date}-${index}`}
            x={50 + (index / Math.max(series.length - 1, 1)) * 630}
            y="236"
            textAnchor="middle"
            fill="#687994"
            fontSize="10">
            {point.date}
          </text>
        ))}
    </svg>
  );
}

export default function AdminDashboard() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const workflow = useOperationsSummary(attempt);
  const [search, setSearch] = useState('');
  const [menu, setMenu] = useState(false);
  const {pinned, toggle: togglePin, side, toggleSide, moved} = useSidebarPin('admin');
  const [dialog, setDialog] = useState<{title: string; body: string} | null>(
    null,
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setLoading(true);
    setError('');
    setData(null);
    fetch('/api/admin/overview', {cache: 'no-store', signal: controller.signal})
      .then(async response => {
        if (response.status === 401) {
          window.location.assign('/login?redirectTo=%2Fadmin%2Fdashboard');
          return null;
        }
        if (!response.ok)
          throw new Error(
            response.status === 403
              ? 'Administrator access is required.'
              : 'Unable to load admin monitoring. Please retry.',
          );
        return response.json();
      })
      .then(result => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch(reason => {
        if (mounted)
          setError(
            reason.name === 'AbortError'
              ? 'Monitoring request timed out. Please retry.'
              : reason.message,
          );
      })
      .finally(() => {
        clearTimeout(timeout);
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  useEffect(() => {
    if (dialog) closeRef.current?.focus();
  }, [dialog]);
  const show = (title: string, body: string) => {
    setMenu(false);
    setDialog({title, body});
  };
  const exportReport = () => {
    if (!data) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `isavecloud-admin-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const matches = (value: string) =>
    value.toLowerCase().includes(search.toLowerCase());
  const storage =
    data?.storageBytes == null
      ? '—'
      : `${(Number(data.storageBytes) / 1024 ** 3).toLocaleString(undefined, {
          maximumFractionDigits: 2,
        })} GB`;
  const total = data?.plans?.reduce((sum, plan) => sum + plan.count, 0) || 0;
  const mfa =
    data?.users && data.mfaEnabled != null
      ? Math.round((data.mfaEnabled / data.users) * 100)
      : null;
  const activity = [
    ...(workflow?.audit.map(item => ({...item, severity: 'INFO'})) || []),
    ...(data?.activity || []),
  ]
    .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
    .slice(0, 8);
  return (
    <div className={`${s.shell} ${pinned ? '' : s.collapsed} ${side === 'right' ? s.right : ''} ${moved ? (side === 'right' ? s.movedRight : s.movedLeft) : ''}`}>
      <aside
        className={`${s.sidebar} ${menu ? s.open : ''}`}
        aria-label="Administration navigation">
        <a className={s.logo} href="/admin/dashboard">
          <CloudUpload size={30} /> <span>iSaveCloud</span>
        </a>
        <button
          type="button"
          className={`${s.pin} ${s.pinTop}`}
          onClick={toggleSide}
          aria-label={side === 'left' ? 'Move sidebar to the right side' : 'Move sidebar to the left side'}
          title={side === 'left' ? 'Move sidebar to the right' : 'Move sidebar to the left'}>
          {side === 'left' ? <SideRight size={15} /> : <SideLeft size={15} />}
        </button>
        <button
          type="button"
          className={`${s.pin} ${s.pinBottom}`}
          onClick={togglePin}
          aria-pressed={pinned}
          aria-label={pinned ? 'Unpin sidebar (collapse to icons)' : 'Pin sidebar open'}
          title={pinned ? 'Unpin sidebar' : 'Pin sidebar'}>
          {pinned ? <PinOffIcon size={15} /> : <PinIcon size={15} />}
        </button>
        <div className={s.workspaceLabel}>ADMIN WORKSPACE</div>
        <nav>
          {navigation.map(([label, Icon], index) => (
            <button
              key={label}
              className={index === 0 ? s.selected : ''}
              aria-current={index === 0 ? 'page' : undefined}
              onClick={() => {
                if (index === 0) {
                  setSearch('');
                  setMenu(false);
                } else if (NAV_ROUTES[label]) {
                  window.location.assign(NAV_ROUTES[label]);
                } else {
                  show(label, '');
                }
              }}>
              <Icon size={19} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className={s.sidebarBottom}>
          <ShieldCheck size={19} />
          <span>
            Administration
            <br />
            <small>Restricted workspace</small>
          </span>
        </div>
      </aside>
      <button
        type="button"
        className={s.edge}
        onClick={togglePin}
        aria-label={pinned ? 'Collapse sidebar' : 'Expand sidebar'}
        title={pinned ? 'Collapse sidebar' : 'Expand sidebar'}>
        {pinned === (side === 'left') ? <EdgeLeft size={15} /> : <EdgeRight size={15} />}
      </button>
      <header className={s.topbar}>
        <button
          className={s.menuButton}
          aria-label="Toggle navigation"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}>
          <Menu size={20} />
        </button>
        <label className={s.search}>
          <Search size={18} />
          <input
            ref={searchRef}
            aria-label="Search dashboard activity, tickets, and controls"
            placeholder="Search activity, tickets, or controls…"
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
          <kbd>⌘ K</kbd>
        </label>
        <OperationsMenus
          mode="admin"
          name={data?.administrator.name}
          role={data?.administrator.role}
        />
      </header>
      <main className={s.main}>
        <div className={s.heading}>
          <div>
            <span className={s.eyebrow}>WORKSPACE / OVERVIEW</span>
            <h1>Admin Overview</h1>
            <p>Application operations and governance</p>
          </div>
          <div className={s.actions}>
            <button
              className={s.primary}
              onClick={() =>
                show(
                  'Invite Admin',
                  'Administrator invitations are not connected yet. An invitation workflow must verify the recipient and record the role grant before access is enabled. No invitation has been sent.',
                )
              }>
              <Users size={16} />
              Invite Admin
            </button>
            <button
              onClick={() =>
                show(
                  'Manage Policies',
                  'Organization policy editing is not connected. Role authorization is enforced by the server; database operations retain separate privileged access.',
                )
              }>
              <ShieldCheck size={16} />
              Manage Policies
            </button>
            <button disabled={!data} onClick={exportReport}>
              <Download size={16} />
              Export Report
            </button>
          </div>
        </div>
        <div className={s.sync} role="status">
          {loading
            ? 'Loading live monitoring…'
            : data
            ? `Live snapshot · Updated ${date(data.updatedAt)}`
            : 'Monitoring unavailable'}
          <button
            onClick={() => setAttempt(value => value + 1)}
            disabled={loading}>
            Refresh
          </button>
        </div>
        {error && (
          <div className={s.error} role="alert">
            {error}{' '}
            <button onClick={() => setAttempt(value => value + 1)}>
              Retry
            </button>
          </div>
        )}
        <section className={s.kpis} aria-label="Key performance indicators">
          {[
            [
              Users,
              'Active Users',
              number(data?.activeUsers),
              'Active sessions used in the last 30 days',
            ],
            [
              Database,
              'Storage Used',
              storage,
              'Active secure files · quota not connected',
            ],
            [
              CreditCard,
              'Monthly Recurring Revenue',
              '—',
              'Billing revenue monitoring not connected',
            ],
            [
              ShieldCheck,
              'Security Alerts',
              number(data?.alerts),
              'Warning and critical signals · last 30 days',
            ],
          ].map(([Icon, title, value, hint]) => {
            const I = Icon as typeof Users;
            return (
              <article className={s.card} key={String(title)}>
                <div className={s.metricLabel}>
                  <span>{String(title)}</span>
                  <I size={20} />
                </div>
                <strong className={s.metric}>{String(value)}</strong>
                <p>{String(hint)}</p>
                {title === 'Storage Used' && (
                  <div
                    className={s.unknownProgress}
                    aria-label="Storage quota unavailable"
                  />
                )}
              </article>
            );
          })}
        </section>
        <div className={s.grid}>
          <section className={`${s.card} ${s.storage}`}>
            <div className={s.cardHeading}>
              <h2>
                <Database size={18} />
                Storage Usage
              </h2>
              <span>Last 30 days · GB</span>
            </div>
            <StorageChart series={data?.storageSeries} />
            <div className={s.legend}>
              <i />
              Active files by upload date
            </div>
            <p>
              Current files only; deleted files excluded. Historical usage and
              capacity are not connected.
            </p>
          </section>
          <section className={`${s.card} ${s.health}`}>
            <div className={s.cardHeading}>
              <h2>
                <Activity size={18} />
                Service Health
              </h2>
              <span>Current request</span>
            </div>
            {[
              ['API', data ? 'Responding' : 'Unavailable', !!data],
              ['Database', data ? 'Connected' : 'Unavailable', !!data],
              ['File Uploads', 'Not monitored', false],
              ['File Sync', 'Not monitored', false],
              ['Billing', 'Not monitored', false],
            ].map(([label, status, healthy]) => (
              <div className={s.service} key={String(label)}>
                <span>{label}</span>
                <span className={healthy ? s.healthy : s.muted}>
                  <i />
                  {status}
                </span>
              </div>
            ))}
            <p>Availability history is not connected.</p>
          </section>
          <section className={`${s.card} ${s.activity}`}>
            <div className={s.cardHeading}>
              <h2>
                <FileText size={18} />
                Recent Admin Activity
              </h2>
            </div>
            <div className={s.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Signal</th>
                  </tr>
                </thead>
                <tbody>
                  {activity
                    .filter(item => matches(`${item.actor} ${item.action}`))
                    .map(item => (
                      <tr key={item.id}>
                        <td>{date(item.time)}</td>
                        <td>{item.actor}</td>
                        <td>{item.action}</td>
                        <td>
                          <span className={s.badge}>{item.severity}</span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {!activity.length && (
              <p className={s.empty}>
                {data?.activity || workflow
                  ? 'No admin audit activity recorded.'
                  : 'Audit monitoring unavailable.'}
              </p>
            )}
          </section>
          <section className={`${s.card} ${s.compliance}`}>
            <div className={s.cardHeading}>
              <h2>
                <ShieldCheck size={18} />
                Security & Compliance
              </h2>
            </div>
            <div className={s.mfa}>
              <strong>{mfa == null ? '—' : `${mfa}%`}</strong>
              <span>
                MFA Adoption
                <small>
                  {number(data?.mfaEnabled)} of {number(data?.users)} accounts
                </small>
              </span>
            </div>
            {[
              ['Role-based access', 'Enforced on admin API'],
              ['Database privileges', 'Separate restricted access'],
              ['Encryption & backups', 'Verification required'],
              ['Compliance certification', 'Not verified'],
            ].map(([title, detail]) => (
              <div className={s.complianceItem} key={title}>
                <Lock size={16} />
                <div>
                  {title}
                  <small>{detail}</small>
                </div>
              </div>
            ))}
          </section>
          <section className={`${s.card} ${s.plans}`}>
            <div className={s.cardHeading}>
              <h2>
                <CreditCard size={18} />
                Storage Plan Distribution
              </h2>
            </div>
            {data?.plans?.map((plan, index) => (
              <div className={s.plan} key={plan.name}>
                <div>
                  <i
                    style={{
                      background: [
                        '#0866E8',
                        '#12B8A6',
                        '#8B5CF6',
                        '#F4A900',
                        '#94A3B8',
                      ][index % 5],
                    }}
                  />
                  {plan.name}
                  <span>{number(plan.count)}</span>
                </div>
                <div className={s.track}>
                  <span
                    style={{
                      width: `${total ? (plan.count / total) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
            ))}
            {!data?.plans?.length && (
              <p className={s.empty}>Plan distribution unavailable.</p>
            )}
            <p>Assigned plans across {number(total)} accounts</p>
          </section>
          <section className={`${s.card} ${s.support}`}>
            <div className={s.cardHeading}>
              <h2>
                <Headphones size={18} />
                Open Support Queue
              </h2>
              <span>Oldest 8 tickets</span>
            </div>
            <div className={s.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Subject</th>
                    <th>Status</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.tickets
                    ?.filter(ticket =>
                      matches(`${ticket.subject} ${ticket.id}`),
                    )
                    .map(ticket => (
                      <tr key={ticket.id}>
                        <td title={ticket.id}>{ticket.id.slice(0, 8)}</td>
                        <td>{ticket.subject}</td>
                        <td>
                          <span className={s.badge}>{ticket.status}</span>
                        </td>
                        <td>{date(ticket.time)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {!data?.tickets?.length && (
              <p className={s.empty}>
                {data?.tickets
                  ? 'No open support tickets.'
                  : 'Support monitoring unavailable.'}
              </p>
            )}
          </section>
          <section className={`${s.card} ${s.quick}`}>
            <div className={s.cardHeading}>
              <h2>
                <Zap size={18} />
                Quick Controls
              </h2>
              <span>Organization settings</span>
            </div>
            <div className={s.controls}>
              {controls
                .filter(([title, detail]) => matches(`${title} ${detail}`))
                .map(([title, detail, Icon, body]) => (
                  <button key={title} onClick={() => show(title, body)}>
                    <Icon size={22} />
                    <span>
                      {title}
                      <small>{detail}</small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                ))}
            </div>
          </section>
        </div>
        <footer className={s.footer}>
          iSaveCloud Administration<span>USA · Maryland</span>
        </footer>
      </main>
      {dialog && (
        <div className={s.overlay} onClick={() => setDialog(null)}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-dialog-title"
            className={`${s.dialog} ${s.workspaceDialog}`}
            onClick={event => event.stopPropagation()}
            onKeyDown={event => {
              if (event.key === 'Escape') setDialog(null);
              containDialogFocus(event);
            }}>
            <button
              ref={closeRef}
              className={s.close}
              aria-label="Close dialog"
              onClick={() => setDialog(null)}>
              <X size={20} />
            </button>
            <ShieldCheck size={28} />
            <h2 id="admin-dialog-title">{dialog.title}</h2>
            <OperationsPanel
              key={dialog.title}
              title={dialog.title}
              onChanged={() => setAttempt(value => value + 1)}
            />
          </section>
        </div>
      )}
    </div>
  );
}
