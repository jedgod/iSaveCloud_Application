'use client';

import {useEffect, useRef, useState} from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  BookOpen,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Globe,
  CloudUpload,
  CreditCard,
  Database,
  Download,
  Ellipsis,
  Headphones,
  Home,
  Info,
  List,
  LockKeyhole,
  Mail,
  Menu,
  MessageCircle,
  RefreshCw,
  Save,
  Search,
  Send,
  Scale,
  ShieldCheck,
  Ticket,
  TriangleAlert,
  UserCheck,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import OperationsMenus from '@/components/operations-menus';
import s from './staff.module.css';
import {useSidebarPin} from '@/lib/use-sidebar-pin';
import {ChevronLeft as EdgeLeft, ChevronRight as EdgeRight, PanelLeft as SideLeft, PanelRight as SideRight, Pin as PinIcon, PinOff as PinOffIcon} from 'lucide-react';
import OperationsPanel, {
  operationsRequest,
  useOperationsSummary,
} from '@/components/operations-panel';
import {containDialogFocus} from '@/lib/dialog-focus';

type Case = {
  id: string;
  customer: string;
  subject: string;
  priority: string;
  status: string;
  time: string;
};
type Snapshot = {
  updatedAt: string;
  staff: {id?: string; name: string; role: string};
  stats: {
    open: number;
    high: number;
    impacted: number;
    today: number;
    yesterday: number;
  } | null;
  cases: Case[] | null;
  impact: {label: string; count: number}[] | null;
  services: {api: string; uploads: string; sync: string; sharing: string};
};
const nav = [
  ['Staff Overview', Home, 'overview'],
  ['Customer Queue', List, 'cases'],
  ['User Lookup', Search, 'cases'],
  ['Ownership Reviews', ShieldCheck, 'cases'],
  ['Device Disputes', Scale, 'cases'],
  ['Storage Assistance', Database, 'assistance'],
  ['Sharing & Recovery', Users, 'assistance'],
  ['Incident Monitor', TriangleAlert, 'monitor'],
  ['Customer Communications', Mail, 'communications'],
  ['Request Reviews', ClipboardList, 'communications'],
  ['Knowledge Base', BookOpen, 'assistance'],
  ['Reports', ChartNoAxesColumn, 'impact'],
  ['Complaints Map', Globe, 'impact'],
  ['Shift Handoff', ClipboardList, 'handoff'],
  ['Staff User Mgt', UsersRound, 'overview'],
] as const;
const assistance = [
  [
    'Verify account status',
    'Check account access and plan',
    UserCheck,
    'Verify account status through the approved identity-check process. Never request a password, MFA code, or recovery secret in a support message. Account changes are not available in this overview.',
  ],
  [
    'Guide password recovery',
    'Help reset or recover access',
    LockKeyhole,
    'Direct the customer to the password recovery page. The customer must complete the recovery link themselves. Staff should never collect reset tokens or choose a password for a customer.',
  ],
  [
    'Restore access',
    'Review an access request',
    LockKeyhole,
    'Complete identity verification and request supervisor approval before restoring account access. Direct unlock controls are not connected to this page.',
  ],
  [
    'Review storage quota',
    'Check usage and limits',
    Database,
    'Confirm the account plan and measured storage usage before requesting a quota adjustment. Quota increases require an approved operational workflow.',
  ],
  [
    'Explain plan & billing',
    'Plans, charges, and receipts',
    CreditCard,
    'Ask the customer to review their billing page and receipts. Do not request full payment-card details. Billing changes and refunds are not available in this staff overview.',
  ],
  [
    'Escalate security concern',
    'Report and escalate securely',
    ShieldCheck,
    'Use the established security escalation channel and include the case ID, observed behavior, and time. Exclude passwords, authentication codes, and unnecessary personal information. Escalation delivery is not connected here.',
  ],
] as const;
const count = (value: number | undefined | null) =>
  value == null ? '—' : value.toLocaleString();
const when = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const readable = (value: string) => value.toLowerCase().replaceAll('_', ' ');
const high = (value: string) =>
  ['HIGH', 'URGENT', 'CRITICAL'].includes(value.toUpperCase());

function ImpactChart({points}: {points: Snapshot['impact']}) {
  if (!points?.length)
    return (
      <div className={s.chartEmpty}>
        Customer impact monitoring unavailable.
      </div>
    );
  const max = Math.max(...points.map(point => point.count), 1);
  const coords = points.map(
    (point, index) =>
      `${34 + (index / Math.max(points.length - 1, 1)) * 350},${
        142 - (point.count / max) * 120
      }`,
  );
  return (
    <svg
      viewBox="0 0 400 176"
      role="img"
      aria-labelledby="staff-impact-title staff-impact-description"
      className={s.chart}>
      <title id="staff-impact-title">
        Customers opening cases in the last 24 hours
      </title>
      <desc id="staff-impact-description">
        Distinct customers per hour based on support case creation. This does
        not represent measured service incident impact.
      </desc>
      <defs>
        <linearGradient id="staff-impact-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2196f3" stopOpacity=".25" />
          <stop offset="100%" stopColor="#2196f3" stopOpacity=".03" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3].map(index => (
        <g key={index}>
          <line
            x1="34"
            x2="384"
            y1={142 - index * 40}
            y2={142 - index * 40}
            stroke="#e3eaf2"
          />
          <text
            x="24"
            y={146 - index * 40}
            textAnchor="end"
            fontSize="10"
            fill="#71819b">
            {Math.ceil((max * index) / 3)}
          </text>
        </g>
      ))}
      <path
        d={`M${coords[0]} L${coords.join(' L')} L384,142 L34,142 Z`}
        fill="url(#staff-impact-fill)"
      />
      <polyline
        points={coords.join(' ')}
        stroke="#0866e8"
        strokeWidth="2"
        fill="none"
      />
      {points
        .filter((_, index) => index % 6 === 0 || index === points.length - 1)
        .map(point => (
          <text
            key={point.label}
            x={
              34 +
              (points.indexOf(point) / Math.max(points.length - 1, 1)) * 350
            }
            y="164"
            textAnchor="middle"
            fontSize="10"
            fill="#71819b">
            {point.label}
          </text>
        ))}
    </svg>
  );
}

export default function StaffDashboard() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const workflow = useOperationsSummary(attempt);
  const [messageBusy, setMessageBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState('Staff Overview');
  const [menu, setMenu] = useState(false);
  const {pinned, toggle: togglePin, side, toggleSide, moved} = useSidebarPin('staff');
  const [allCases, setAllCases] = useState(false);
  const [dialog, setDialog] = useState<{title: string; body: string} | null>(
    null,
  );
  const [subject, setSubject] = useState('Update on your support case');
  const [message, setMessage] = useState(
    'Hi {{customer_name}},\n\nWe are following up on your support case. Please reply with any additional details that may help our team investigate.\n\n— The iSaveCloud Support Team',
  );
  const [draftStatus, setDraftStatus] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setLoading(true);
    setError('');
    setData(null);
    fetch('/api/staff/overview', {cache: 'no-store', signal: controller.signal})
      .then(async response => {
        if (response.status === 401) {
          window.location.assign('/login?redirectTo=%2Fstaff%2Fdashboard');
          return null;
        }
        if (!response.ok)
          throw new Error(
            response.status === 403
              ? 'Staff access is required.'
              : 'Unable to load staff monitoring. Please retry.',
          );
        return response.json();
      })
      .then(result => {
        if (mounted) setData(result);
      })
      .catch(reason => {
        if (mounted)
          setError(
            reason.name === 'AbortError'
              ? 'Monitoring timed out. Please retry.'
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
  const savedDraft = workflow?.records.find(
    item => item.kind === 'draft' && item.owner_id === workflow.user.id,
  );
  const savedSubject = savedDraft?.payload.subject;
  const savedMessage = savedDraft?.payload.message;
  useEffect(() => {
    if (typeof savedSubject === 'string' && typeof savedMessage === 'string') {
      setSubject(savedSubject);
      setMessage(savedMessage);
    }
  }, [savedSubject, savedMessage]);
  useEffect(() => {
    if (!dialog) return;
    closeRef.current?.focus();
    return () => openerRef.current?.focus();
  }, [dialog]);
  const show = (title: string, body: string) => {
    openerRef.current = document.activeElement as HTMLElement;
    setDialog({title, body});
    setMenu(false);
  };
  const saveMessage = async (kind: 'draft' | 'message_review') => {
    if (messageBusy) return;
    setMessageBusy(true);
    setDraftStatus('');
    try {
      await operationsRequest('records', 'POST', {
        kind,
        payload: {subject, message},
      });
      setDraftStatus(
        kind === 'draft'
          ? 'Draft saved to your account.'
          : 'Submitted to the supervisor review queue. Not sent to the customer.',
      );
      setAttempt(value => value + 1);
    } catch (reason) {
      setDraftStatus(
        reason instanceof Error ? reason.message : 'Unable to save message.',
      );
    } finally {
      setMessageBusy(false);
    }
  };
  const saveDraft = () => void saveMessage('draft');
  const exportReport = () => {
    if (!data) return;
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              updatedAt: data.updatedAt,
              stats: data.stats,
              cases: data.cases,
              impact: data.impact,
            },
            null,
            2,
          ),
        ],
        {type: 'application/json'},
      ),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `isavecloud-staff-${data.updatedAt.slice(0, 10)}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const filtered = data?.cases?.filter(item =>
    `${item.id} ${item.customer} ${item.subject} ${item.status}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  return (
    <div className={`${s.shell} ${pinned ? '' : s.collapsed} ${side === 'right' ? s.right : ''} ${moved ? (side === 'right' ? s.movedRight : s.movedLeft) : ''}`}>
      <aside
        className={`${s.sidebar} ${menu ? s.open : ''}`}
        aria-label="Staff navigation">
        <a className={s.logo} href="/staff/dashboard">
          <CloudUpload size={40} />
          <span>
            iSaveCloud<small>Staff Center</small>
          </span>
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
        <nav>
          {nav.map(([label, Icon, target]) => (
            <a
              key={label}
              href={`#${target}`}
              className={active === label ? s.selected : ''}
              aria-current={active === label ? 'location' : undefined}
              title={label}
              onClick={event => {
                setActive(label);
                setMenu(false);
                if (label === 'Reports') {
                  event.preventDefault();
                  window.location.assign('/staff/reports');
                  return;
                }
                if (label === 'Ownership Reviews') {
                  event.preventDefault();
                  window.location.assign('/staff/ownership-reviews');
                  return;
                }
                if (label === 'Device Disputes') {
                  event.preventDefault();
                  window.location.assign('/staff/device-disputes');
                  return;
                }
                if (label === 'Request Reviews') {
                  event.preventDefault();
                  window.location.assign('/staff/reviews');
                  return;
                }
                if (label === 'Complaints Map') {
                  event.preventDefault();
                  window.location.assign('/staff/complaints-map');
                  return;
                }
                if (label === 'Shift Handoff') {
                  event.preventDefault();
                  window.location.assign('/staff/handoff');
                  return;
                }
                if (label === 'Staff User Mgt') {
                  event.preventDefault();
                  window.location.assign('/staff/staff-management');
                  return;
                }
                if (label === 'Customer Communications') {
                  event.preventDefault();
                  window.location.assign('/staff/communications');
                  return;
                }
                if (label === 'Knowledge Base') {
                  event.preventDefault();
                  window.location.assign('/staff/knowledge');
                  return;
                }
                if (label === 'Sharing & Recovery') {
                  event.preventDefault();
                  window.location.assign('/staff/sharing');
                  return;
                }
                if (label === 'Incident Monitor') {
                  event.preventDefault();
                  window.location.assign('/staff/incidents');
                  return;
                }
                if (label === 'Storage Assistance') {
                  event.preventDefault();
                  window.location.assign('/staff/storage');
                  return;
                }
                if (label === 'User Lookup') {
                  event.preventDefault();
                  window.location.assign('/staff/lookup');
                  return;
                }
                if (label === 'Customer Queue') {
                  event.preventDefault();
                  window.location.assign('/staff/queue');
                  return;
                }
                if (label !== 'Staff Overview') {
                  event.preventDefault();
                  show(label, '');
                }
              }}>
              <Icon size={20} />
              <span>{label}</span>
            </a>
          ))}
        </nav>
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
          <Search size={20} />
          <input
            ref={inputRef}
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              setAllCases(true);
            }}
            placeholder="Search customers, tickets, or accounts…"
            aria-label="Search loaded cases by case ID, masked customer, or issue"
          />
        </label>
        <span className={s.searchHint}>Case ID, masked email, or issue</span>
        <OperationsMenus
          mode="staff"
          name={data?.staff.name}
          role={data?.staff.role}
        />
      </header>
      <main className={s.main} id="overview">
        <div className={s.heading}>
          <div>
            <h1>Staff Operations Center</h1>
            <p>
              Customer support, service monitoring, and operational
              follow-through
            </p>
          </div>
          <div className={s.clock}>
            {data
              ? new Date(data.updatedAt).toLocaleDateString(undefined, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })
              : 'Live workspace'}
            <span>
              {data
                ? `${new Date(data.updatedAt).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'UTC',
                  })} (UTC)`
                : loading
                ? 'Loading monitoring…'
                : 'Monitoring unavailable'}
            </span>
          </div>
        </div>
        {error && (
          <div className={s.error} role="alert">
            {error}
            <button onClick={() => setAttempt(value => value + 1)}>
              Retry
            </button>
          </div>
        )}
        <section
          className={s.kpis}
          aria-label="Staff key performance indicators">
          {[
            [
              MessageCircle,
              'Open Customer Cases',
              count(data?.stats?.open),
              'Current open queue',
              s.blue,
            ],
            [
              TriangleAlert,
              'High Priority',
              count(data?.stats?.high),
              'High, urgent, and critical',
              s.red,
            ],
            [
              Users,
              'Customers Impacted',
              count(data?.stats?.impacted),
              'Customers with open cases',
              s.blue,
            ],
            [
              Activity,
              'Current Service Status',
              data ? 'Partial visibility' : 'Unavailable',
              'Full service telemetry not connected',
              s.green,
            ],
          ].map(([Icon, title, value, detail, tint]) => {
            const I = Icon as typeof Users;
            return (
              <article className={s.kpi} key={String(title)}>
                <div className={`${s.iconTile} ${tint}`}>
                  <I size={30} />
                </div>
                <div>
                  <h2>{String(title)}</h2>
                  <strong
                    className={
                      title === 'Current Service Status' ? s.statusValue : ''
                    }>
                    {String(value)}
                  </strong>
                  <small>{String(detail)}</small>
                </div>
              </article>
            );
          })}
        </section>
        <div className={s.grid}>
          <section className={`${s.card} ${s.monitor}`} id="monitor">
            <div className={s.cardHeading}>
              <h2>
                <span>
                  <Activity size={19} />
                </span>
                Service Monitor
              </h2>
              <div>
                {data
                  ? `Updated ${new Date(data.updatedAt).toLocaleTimeString(
                      undefined,
                      {hour: '2-digit', minute: '2-digit'},
                    )}`
                  : 'Awaiting data'}
                <button
                  aria-label="Refresh staff monitoring"
                  disabled={loading}
                  onClick={() => setAttempt(value => value + 1)}>
                  <RefreshCw size={16} />
                </button>
              </div>
            </div>
            <div className={s.services}>
              {[
                ['API (Core Services)', data?.services.api],
                ['Uploads', data?.services.uploads],
                ['Sync', data?.services.sync],
                ['Sharing', data?.services.sharing],
              ].map(([label, status]) => (
                <div className={s.service} key={label}>
                  <i
                    className={
                      status === 'Responding' ? s.goodDot : s.unknownDot
                    }
                  />
                  <strong>{label}</strong>
                  <div className={s.serviceTrack}>
                    <span
                      style={{width: status === 'Responding' ? '100%' : '0%'}}
                    />
                  </div>
                  <span
                    className={status === 'Responding' ? s.goodText : s.muted}>
                    {status || 'Unavailable'}
                  </span>
                  <ChevronRight size={15} />
                </div>
              ))}
            </div>
            <div className={s.incident}>
              <Info size={25} />
              <div>
                <strong>Latest Incident</strong>
                <small>
                  {workflow?.records.find(item => item.kind === 'incident')
                    ?.payload.title ||
                    'No incidents recorded in the operations workspace.'}
                </small>
              </div>
              <button
                onClick={() =>
                  show(
                    'Incident monitoring',
                    'The API response verifies connectivity at the time of this snapshot. Upload, sync, sharing availability, incident history, and service-level measurements require connected monitoring feeds.',
                  )
                }>
                View Details
              </button>
            </div>
          </section>
          <section className={`${s.card} ${s.impact}`} id="impact">
            <div className={s.cardHeading}>
              <h2>
                <span>
                  <Users size={19} />
                </span>
                Customer Impact
              </h2>
              <select aria-label="Impact time window">
                <option>Last 24 hours</option>
              </select>
            </div>
            <div className={s.impactGrid}>
              <div>
                <h3>Customers opening cases (last 24 hours)</h3>
                <ImpactChart points={data?.impact} />
              </div>
              <div className={s.regions}>
                <h3>Impact by Region</h3>
                <div className={s.regionEmpty}>
                  <span>Regional telemetry unavailable</span>
                  <small>
                    Customer location is not inferred from support records.
                  </small>
                </div>
                <button
                  className={s.softButton}
                  onClick={() => {
                    setAllCases(true);
                    document
                      .getElementById('cases')
                      ?.scrollIntoView({behavior: 'smooth'});
                  }}>
                  <Users size={17} />
                  View Impacted Accounts
                </button>
              </div>
            </div>
            <p className={s.chartNote}>
              Support case activity; measured service incident impact is not
              connected.
            </p>
          </section>
          <section className={`${s.card} ${s.cases}`} id="cases">
            <div className={s.cardHeading}>
              <h2>
                <span>
                  <Ticket size={19} />
                </span>
                Priority Customer Cases
              </h2>
              <button onClick={() => setAllCases(!allCases)}>
                {allCases ? 'Show Priority Cases' : 'View All Cases'}
                <ArrowRight size={15} />
              </button>
            </div>
            <div className={s.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>Case</th>
                    <th>Customer</th>
                    <th>Issue</th>
                    <th>Priority</th>
                    <th>Last Update</th>
                    <th>Status</th>
                    <th>
                      <span className={s.srOnly}>Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered?.slice(0, allCases ? 100 : 5).map(item => (
                    <tr key={item.id}>
                      <td>
                        <button
                          className={s.caseLink}
                          onClick={() =>
                            show(
                              `Case ${item.id}`,
                              `${item.subject}\nCustomer: ${
                                item.customer
                              }\nStatus: ${readable(
                                item.status,
                              )}\nPriority: ${readable(item.priority)}`,
                            )
                          }>
                          {item.id}
                        </button>
                      </td>
                      <td>{item.customer}</td>
                      <td>{item.subject}</td>
                      <td>
                        <span
                          className={`${s.badge} ${
                            high(item.priority) ? s.high : s.medium
                          }`}>
                          {readable(item.priority)}
                        </span>
                      </td>
                      <td>{when(item.time)}</td>
                      <td>
                        <span className={`${s.badge} ${s.caseStatus}`}>
                          {readable(item.status)}
                        </span>
                      </td>
                      <td>
                        <button
                          className={s.rowMenu}
                          aria-label={`Details for case ${item.id}`}
                          onClick={() =>
                            show(
                              `Case ${item.id}`,
                              `${item.subject}\n${item.customer} · ${readable(
                                item.status,
                              )}\nCase assignment and updates are not connected to this overview.`,
                            )
                          }>
                          <Ellipsis size={18} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!filtered?.length && (
              <div className={s.empty}>
                {loading
                  ? 'Loading customer cases…'
                  : data?.cases
                  ? query
                    ? 'No cases match your search.'
                    : 'No open customer cases.'
                  : 'Customer queue unavailable.'}
              </div>
            )}
            <div className={s.queueNote}>
              {data?.stats
                ? `${data.stats.today} cases opened today · ${data.stats.yesterday} yesterday`
                : 'Daily case comparison unavailable'}
              <span>Up to 100 open cases · customer emails masked</span>
            </div>
          </section>
          <section className={`${s.card} ${s.assistance}`} id="assistance">
            <div className={s.cardHeading}>
              <h2>
                <span>
                  <Headphones size={19} />
                </span>
                Customer Assistance
              </h2>
            </div>
            <div className={s.assistanceGrid}>
              {assistance.map(([title, detail, Icon, body]) => (
                <button key={title} onClick={() => show(title, body)}>
                  <div>
                    <Icon size={24} />
                    <strong>{title}</strong>
                    <ChevronRight size={14} />
                  </div>
                  <small>{detail}</small>
                </button>
              ))}
            </div>
          </section>
          <section className={`${s.card} ${s.operations}`}>
            <div className={s.cardHeading}>
              <h2>
                <span>
                  <SettingsIcon />
                </span>
                Approved Operations
              </h2>
              <button
                className={s.pending}
                onClick={() => show('Approved Operations', '')}>
                {workflow?.records.filter(
                  item =>
                    ['review', 'message_review'].includes(item.kind) &&
                    item.status === 'PENDING',
                ).length ?? '—'}{' '}
                pending · Open
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Requested By</th>
                  <th>Status</th>
                </tr>
              </thead>
            </table>
            <div className={s.approvalEmpty}>
              <ClipboardList size={27} />
              <strong>Supervisor review queue</strong>
              <p>
                {workflow
                  ? `${
                      workflow.records.filter(item =>
                        ['review', 'message_review'].includes(item.kind),
                      ).length
                    } requests in the shared review queue.`
                  : 'Loading review queue…'}
              </p>
              <span className={s.badge}>Approval required before action</span>
            </div>
          </section>
          <section className={`${s.card} ${s.message}`} id="communications">
            <div className={s.cardHeading}>
              <h2>
                <span>
                  <Mail size={19} />
                </span>
                Customer Message Preview
              </h2>
            </div>
            <label className={s.subject}>
              <span>Subject</span>
              <input
                maxLength={160}
                value={subject}
                onChange={event => {
                  setSubject(event.target.value);
                  setDraftStatus('');
                }}
              />
            </label>
            <label className={s.messageLabel}>
              <span className={s.srOnly}>Customer message</span>
              <textarea
                maxLength={500}
                value={message}
                onChange={event => {
                  setMessage(event.target.value);
                  setDraftStatus('');
                }}
              />
            </label>
            <div className={s.characterCount}>{message.length}/500</div>
            <div className={s.messageActions}>
              <button
                className={s.primary}
                disabled={messageBusy || !subject.trim() || !message.trim()}
                onClick={() => void saveMessage('message_review')}>
                <Send size={15} />
                Send for Review
              </button>
              <button
                disabled={messageBusy || !subject.trim() || !message.trim()}
                onClick={saveDraft}>
                <Save size={15} />
                Save Draft
              </button>
            </div>
            <p className={s.draftStatus} role="status">
              {draftStatus ||
                'Save a server draft or submit to the supervisor review queue.'}
            </p>
          </section>
          <section className={`${s.card} ${s.handoff}`} id="handoff">
            <div className={s.cardHeading}>
              <h2>
                <span>
                  <ClipboardList size={19} />
                </span>
                Shift Handoff
              </h2>
            </div>
            <div className={s.handoffNote}>
              <i className={s.unknownDot} />
              <div>
                <strong>
                  {workflow?.records.find(item => item.kind === 'handoff')
                    ?.payload.title || 'Shared shift notes'}
                </strong>
                <p>
                  {workflow?.records.find(item => item.kind === 'handoff')
                    ?.payload.note ||
                    'Open the handoff workspace to publish a note for the next shift.'}
                </p>
              </div>
            </div>
            <div className={s.handoffNote}>
              <i className={s.goodDot} />
              <div>
                <strong>Current queue snapshot</strong>
                <p>
                  {count(data?.stats?.open)} open cases
                  <br />
                  {count(data?.stats?.high)} high priority
                </p>
                {data && <small>{when(data.updatedAt)}</small>}
              </div>
            </div>
            <button
              className={s.handoffLink}
              onClick={() =>
                show(
                  'Shift handoff notes',
                  'A shared handoff-notes feed is not connected yet. Record the current queue, active incidents, pending approvals, owner, and next action through your established team handoff process.',
                )
              }>
              View Full Handoff Notes
              <ArrowRight size={13} />
            </button>
          </section>
        </div>
        <footer className={s.footer}>
          iSaveCloud Staff Center
          <span>
            Customer information stays masked in list views.
            <button disabled={!data} onClick={exportReport}>
              <Download size={13} />
              Export Snapshot
            </button>
          </span>
        </footer>
      </main>
      {dialog && (
        <div className={s.overlay} onClick={() => setDialog(null)}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="staff-dialog-title"
            className={`${s.dialog} ${s.workspaceDialog}`}
            onClick={event => event.stopPropagation()}
            onKeyDown={event => {
              if (event.key === 'Escape') setDialog(null);
              containDialogFocus(event);
            }}>
            <button
              ref={closeRef}
              aria-label="Close dialog"
              className={s.close}
              onClick={() => setDialog(null)}>
              <X size={20} />
            </button>
            <ShieldCheck size={28} />
            <h2 id="staff-dialog-title">{dialog.title}</h2>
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
function SettingsIcon() {
  return <ShieldCheck size={19} />;
}
