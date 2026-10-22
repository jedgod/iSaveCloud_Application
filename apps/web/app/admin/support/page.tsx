'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock,
  Download,
  MessageCircle,
  MoreVertical,
  Plus,
  Search,
  TrendingUp,
  TriangleAlert,
} from 'lucide-react';
import AdminShell, {initials} from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import GeoScopeBar from '@/components/admin/geo-scope-bar';
import {readGeoScope, withGeo, type GeoScope} from '@/lib/geo-scope';
import u from '../users/users.module.css';
import s from './support.module.css';

type Ticket = {
  id: string;
  no: number;
  userId: string;
  subject: string;
  category: string | null;
  priority: 'High' | 'Medium' | 'Low';
  status: string;
  assigneeId: string | null;
  assigneeName: string | null;
  escalatedAt: string | null;
  escalatedBy: string | null;
  escalationReason: string | null;
  firstResponseAt: string | null;
  createdAt: string;
  updatedAt: string;
  resolved: boolean;
  escalated: boolean;
  overdue: boolean;
  overdueReason: string | null;
  customer: string;
  customerEmail: string | null;
};
type Agent = {id: string; name: string; role: string; team: string | null; status: 'Online' | 'Away' | 'Offline'; openCases: number};
type Overview = {
  sla: {firstResponseMinutes: number; resolutionHours: number};
  slaRangeHours: number;
  kpis: {
    open: number;
    openChange: number | null;
    highPriority: number;
    highChange: number | null;
    firstResponseMinutes: number | null;
    firstResponseChange: number | null;
    resolutionRate: number | null;
    resolutionChange: number | null;
  };
  counts: {all: number; unassigned: number; escalated: number; resolved: number};
  slaMonitor: {
    firstResponseAvgMinutes: number | null;
    firstWithin: number;
    firstTotal: number;
    resolutionAvgHours: number | null;
    resolutionWithin: number;
    resolutionTotal: number;
    overdue: number;
  };
  tickets: Ticket[];
  escalations: Ticket[];
  agents: Agent[];
  categories: string[];
  admin: boolean;
};
type Detail = {id: string; no: number; subject: string; message: string; customer: string; customerEmail: string | null; replies: {id: string; authorName: string; body: string; internal: boolean; createdAt: string}[]};
type Tab = 'all' | 'unassigned' | 'mine' | 'escalated' | 'resolved';
type Dialog =
  | {kind: 'create'}
  | {kind: 'thread'; ticket: Ticket}
  | {kind: 'escalate'; ticket: Ticket}
  | null;

const ticketNo = (no: number) => `#${1000 + no}`;
function displayStatus(ticket: Ticket) {
  if (ticket.resolved) return ticket.status === 'CLOSED' ? 'Closed' : 'Resolved';
  if (ticket.escalated) return 'Escalated';
  if (!ticket.assigneeId) return 'Unassigned';
  if (ticket.status === 'IN_PROGRESS') return 'In Progress';
  return ticket.status === 'OPEN' ? 'Open' : ticket.status.charAt(0) + ticket.status.slice(1).toLowerCase().replace(/_/g, ' ');
}
const STATUS_CLASS: Record<string, string> = {Open: s.sOpen, Escalated: s.sEscalated, 'In Progress': s.sProgress, Unassigned: s.sUnassigned, Resolved: s.sResolved, Closed: s.sClosed};
const PRIORITY_CLASS = {High: s.pHigh, Medium: s.pMedium, Low: s.pLow};

function relative(value: string | null) {
  if (!value) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  for (const [size, name] of [
    [86400, 'd'],
    [3600, 'h'],
    [60, 'm'],
  ] as [number, string][]) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${name} ago`;
  }
  return 'now';
}
function minutesText(minutes: number | null) {
  if (minutes === null) return '—';
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  return `${Math.floor(minutes / 60)}h ${Math.round(minutes % 60)}m`;
}
function hoursText(hours: number | null) {
  return hours === null ? '—' : minutesText(hours * 60);
}
function change(value: number | null, lowerIsBetter: boolean, unit = '%') {
  if (value === null) return {cls: s.flat, text: 'No prior data'};
  if (Math.abs(value) < 0.5) return {cls: s.flat, text: `0${unit}`};
  const up = value > 0;
  return {cls: up === lowerIsBetter ? s.bad : s.good, text: `${up ? '↑' : '↓'} ${Math.abs(value).toFixed(0)}${unit}`};
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fsupport');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}

export default function SupportTicketsPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [geo, setGeo] = useState<GeoScope>({countryCode: '', regionCode: ''});
  const [me, setMe] = useState<{id: string; name: string; role: string} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [slaRange, setSlaRange] = useState<'24h' | '7d'>('24h');
  const [tab, setTab] = useState<Tab>('all');
  const [priority, setPriority] = useState('');
  const [category, setCategory] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [query, setQuery] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(0);
  const [menu, setMenu] = useState<{kind: 'assign' | 'more'; id: string} | null>(null);
  const [menuPos, setMenuPos] = useState({x: 0, y: 0, up: false});
  const [dialog, setDialog] = useState<Dialog>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerResults, setCustomerResults] = useState<{id: string; email: string; name: string}[]>([]);
  const [customer, setCustomer] = useState<{id: string; email: string; name: string} | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const [overview, summary] = await Promise.all([api(withGeo(`support-overview?sla=${slaRange}`, readGeoScope())), api('summary')]);
      setData(overview);
      setGeo(readGeoScope());
      setMe({id: summary.user?.id || '', name: summary.user?.name || 'Staff', role: String(summary.user?.role || 'STAFF').toUpperCase()});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load tickets.');
    } finally {
      setLoading(false);
    }
  }, [slaRange]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const close = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-menu-root]')) return;
      setMenu(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(null);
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

  // Customer lookup for Create Ticket (emails are masked for non-admins by the server).
  useEffect(() => {
    if (dialog?.kind !== 'create' || customerQuery.trim().length < 2) {
      setCustomerResults([]);
      return;
    }
    const timer = setTimeout(() => {
      api(`users?q=${encodeURIComponent(customerQuery.trim())}`)
        .then(result => setCustomerResults((result.users || []).slice(0, 20)))
        .catch(() => setCustomerResults([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [customerQuery, dialog]);

  const agentById = useMemo(() => new Map((data?.agents ?? []).map(agent => [agent.id, agent])), [data]);
  const teams = useMemo(() => Array.from(new Set((data?.agents ?? []).map(agent => agent.team).filter((team): team is string => Boolean(team)))).sort(), [data]);
  const tickets = useMemo(() => data?.tickets ?? [], [data]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return tickets.filter(ticket => {
      if (tab === 'all' && ticket.resolved) return false;
      if (tab === 'unassigned' && (ticket.resolved || ticket.assigneeId)) return false;
      if (tab === 'mine' && (ticket.resolved || ticket.assigneeId !== me?.id)) return false;
      if (tab === 'escalated' && !ticket.escalated) return false;
      if (tab === 'resolved' && !ticket.resolved) return false;
      if (overdueOnly && !ticket.overdue) return false;
      if (priority && ticket.priority !== priority) return false;
      if (category && ticket.category !== category) return false;
      if (statusFilter && displayStatus(ticket) !== statusFilter) return false;
      if (teamFilter && (ticket.assigneeId ? agentById.get(ticket.assigneeId)?.team : null) !== teamFilter) return false;
      return !term || ticket.subject.toLowerCase().includes(term) || String(1000 + ticket.no).includes(term) || ticket.customer.toLowerCase().includes(term);
    });
  }, [tickets, tab, overdueOnly, priority, category, statusFilter, teamFilter, query, me, agentById]);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  useEffect(() => setPage(0), [tab, overdueOnly, priority, category, statusFilter, teamFilter, query, pageSize]);
  const myCount = tickets.filter(ticket => !ticket.resolved && ticket.assigneeId === me?.id).length;

  async function act(path: string, method: string, body: unknown, success: string) {
    try {
      await api(path, method, body);
      await load();
      notify(`${success} Recorded in the audit trail.`);
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The action could not be completed.');
      return false;
    }
  }

  async function openThread(ticket: Ticket) {
    setDetail(null);
    setFormError('');
    setDialog({kind: 'thread', ticket});
    try {
      setDetail(await api(`tickets/${encodeURIComponent(ticket.id)}`));
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to load the ticket.');
    }
  }

  async function submitReply(ticket: Ticket, form: FormData) {
    setBusy(true);
    setFormError('');
    try {
      await api(`tickets/${encodeURIComponent(ticket.id)}/replies`, 'POST', {body: String(form.get('body') || ''), internal: form.get('internal') === 'on'});
      setDetail(await api(`tickets/${encodeURIComponent(ticket.id)}`));
      await load();
      notify('Reply recorded in the audit trail.');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to send the reply.');
    } finally {
      setBusy(false);
    }
  }

  async function submitCreate(form: FormData) {
    if (!customer) {
      setFormError('Select the customer account.');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const result = await api('tickets', 'POST', {
        userId: customer.id,
        subject: String(form.get('subject') || '').trim(),
        message: String(form.get('message') || '').trim(),
        category: String(form.get('category') || ''),
        priority: String(form.get('priority') || 'MEDIUM'),
      });
      setDialog(null);
      await load();
      notify(`Ticket ${ticketNo(result.no)} created and recorded in the audit trail.`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to create the ticket.');
    } finally {
      setBusy(false);
    }
  }

  async function submitEscalate(ticket: Ticket, form: FormData) {
    setBusy(true);
    setFormError('');
    try {
      await api(`tickets/${encodeURIComponent(ticket.id)}`, 'PATCH', {action: 'escalate', reason: String(form.get('reason') || '').trim()});
      setDialog(null);
      await load();
      notify(`Ticket ${ticketNo(ticket.no)} escalated and recorded in the audit trail.`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to escalate the ticket.');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const lines = [
      ['Ticket', 'Subject', 'Customer (masked)', 'Category', 'Priority', 'Assignee', 'Status', 'Overdue', 'Created', 'Updated'],
      ...rows.map(t => [ticketNo(t.no), t.subject, t.customer, t.category ?? '', t.priority, t.assigneeName ?? '', displayStatus(t), t.overdue ? 'Yes' : 'No', t.createdAt, t.updatedAt]),
    ];
    const blob = new Blob([lines.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n')], {type: 'text/csv'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'support-tickets.csv';
    link.click();
    URL.revokeObjectURL(link.href);
    notify(`Exported ${rows.length} tickets (customer emails masked).`);
  }

  const kpis = data?.kpis;
  const sm = data?.slaMonitor;
  const k = {
    open: change(kpis?.openChange ?? null, true),
    high: change(kpis?.highChange ?? null, true),
    first: change(kpis?.firstResponseChange ?? null, true),
    rate: change(kpis?.resolutionChange ?? null, false, ' pts'),
  };
  const firstPct = sm && sm.firstTotal ? (sm.firstWithin / sm.firstTotal) * 100 : null;
  const resPct = sm && sm.resolutionTotal ? (sm.resolutionWithin / sm.resolutionTotal) * 100 : null;
  const tabs: [Tab, string][] = [
    ['all', `All (${data?.counts.all ?? 0})`],
    ['unassigned', `Unassigned (${data?.counts.unassigned ?? 0})`],
    ['mine', `My Queue (${myCount})`],
    ['escalated', `Escalated (${data?.counts.escalated ?? 0})`],
    ['resolved', `Resolved (${data?.counts.resolved ?? 0})`],
  ];
  const menuFixed = (up: boolean) => (up ? {position: 'fixed' as const, left: menuPos.x, top: 'auto', right: 'auto', bottom: window.innerHeight - menuPos.y + 36} : {position: 'fixed' as const, left: menuPos.x, top: menuPos.y, right: 'auto'});
  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, kind: 'assign' | 'more', id: string) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenuPos({x: Math.max(8, Math.min(rect.right - 214, window.innerWidth - 230)), y: rect.bottom + 4, up: rect.bottom > window.innerHeight - 300});
    setMenu(menu?.kind === kind && menu.id === id ? null : {kind, id});
  };

  return (
    <AdminShell
      active="support"
      adminName={me?.name || 'Staff'}
      adminRole={me ? (me.role === 'STAFF' ? 'Staff' : 'Admin') : 'Verifying access'}
      alerts={sm?.overdue ?? 0}
      search={query}
      onSearch={setQuery}
      searchLabel="Search users, files, tickets, or settings…"
      onBell={() => notify(sm ? `${sm.overdue} ticket${sm.overdue === 1 ? ' is' : 's are'} past their SLA.` : 'No new notifications.')}>
      <div className={u.page}>
        <GeoScopeBar scope={geo} label={geo.countryCode || geo.regionCode.replace(/_/g, ' ').toLowerCase()} page="tickets" />
        <div className={u.heading}>
          <div>
            <h1>Support Tickets</h1>
            <p>Track customer requests and escalations across the service</p>
          </div>
          <div className={u.actions}>
            <button
              className={`${u.btn} ${u.primary}`}
              disabled={!data}
              onClick={() => {
                setFormError('');
                setCustomer(null);
                setCustomerQuery('');
                setDialog({kind: 'create'});
              }}>
              <Plus size={16} /> Create Ticket
            </button>
            <button className={u.btn} disabled={!data} onClick={exportCsv}>
              <Download size={16} /> Export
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
          {[
            {label: 'Open Tickets', value: kpis ? String(kpis.open) : '—', icon: MessageCircle, bg: '#e4eefc', fg: '#2a5db8', t: k.open},
            {label: 'High Priority', value: kpis ? String(kpis.highPriority) : '—', icon: TriangleAlert, bg: '#fde4e5', fg: '#c63a3f', t: k.high},
            {label: 'First Response', value: kpis ? minutesText(kpis.firstResponseMinutes) : '—', icon: Clock, bg: '#dcf5ea', fg: '#0a8a62', t: k.first},
            {label: 'Resolution Rate', value: kpis ? (kpis.resolutionRate === null ? '—' : `${Math.round(kpis.resolutionRate)}%`) : '—', icon: TrendingUp, bg: '#e4eefc', fg: '#2a5db8', t: k.rate},
          ].map(({label, value, icon: Icon, bg, fg, t}) => (
            <div key={label} className={`${u.card} ${u.kpi}`}>
              <div className={u.kpiIcon} style={{background: bg, color: fg, width: 52, height: 52, borderRadius: '50%'}}>
                <Icon size={24} />
              </div>
              <div>
                <span>{label}</span>
                <strong>{loading ? '—' : value}</strong>
              </div>
              <div className={`${s.trend} ${t.cls}`}>
                {t.text}
                <small>vs. last week</small>
              </div>
            </div>
          ))}
        </div>

        <div className={s.layout}>
          <div>
            <section className={u.card} aria-label="Ticket queue">
              <div style={{padding: '16px 18px 0'}}>
                <div className={s.panelHead} style={{marginBottom: 0}}>
                  <h3>Ticket Queue</h3>
                  <span className={u.pager}>
                    {rows.length ? `${start + 1}–${Math.min(start + pageSize, rows.length)}` : '0'} of {rows.length}
                    <button className={u.iconBtn} aria-label="Previous page" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                      <ChevronLeft size={17} />
                    </button>
                    <button className={u.iconBtn} aria-label="Next page" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
                      <ChevronRight size={17} />
                    </button>
                  </span>
                </div>
              </div>
              <div className={u.tabs} role="tablist" style={{padding: '0 18px'}}>
                {tabs.map(([key, label]) => (
                  <button key={key} role="tab" aria-selected={tab === key} className={u.tab} onClick={() => { setTab(key); setOverdueOnly(false); }}>
                    {label}
                  </button>
                ))}
              </div>
              <div className={s.filterGrid}>
                <label>
                  Priority
                  <select className={u.field} value={priority} onChange={event => setPriority(event.target.value)}>
                    <option value="">All Priorities</option>
                    <option>High</option>
                    <option>Medium</option>
                    <option>Low</option>
                  </select>
                </label>
                <label>
                  Category
                  <select className={u.field} value={category} onChange={event => setCategory(event.target.value)}>
                    <option value="">All Categories</option>
                    {(data?.categories ?? []).map(name => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Status
                  <select className={u.field} value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
                    <option value="">All Statuses</option>
                    {['Open', 'In Progress', 'Unassigned', 'Escalated', 'Resolved', 'Closed'].map(name => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Team
                  <select className={u.field} value={teamFilter} onChange={event => setTeamFilter(event.target.value)}>
                    <option value="">All Teams</option>
                    {teams.map(name => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </label>
                <label className={`${u.field} ${u.searchBox}`} style={{maxWidth: 'none', display: 'flex', alignItems: 'center', flexDirection: 'row', fontWeight: 400}}>
                  <Search size={16} />
                  <input aria-label="Search tickets" placeholder="Search tickets…" value={query} onChange={event => setQuery(event.target.value)} />
                </label>
              </div>
              {overdueOnly ? (
                <div style={{padding: '0 18px 8px', color: '#c63a3f', fontWeight: 600}}>
                  Showing overdue tickets only.{' '}
                  <button className={s.linkBtn} onClick={() => setOverdueOnly(false)}>
                    Clear
                  </button>
                </div>
              ) : null}
              <div className={u.tableWrap}>
                <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Subject</th>
                      <th>Customer</th>
                      <th>Category</th>
                      <th>Priority</th>
                      <th>Assignee</th>
                      <th>Updated</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map(ticket => {
                      const status = displayStatus(ticket);
                      return (
                        <tr key={ticket.id} className={ticket.overdue ? s.overdueRow : undefined}>
                          <td>
                            <button className={s.linkBtn} style={{color: '#132341'}} onClick={() => void openThread(ticket)}>
                              {ticketNo(ticket.no)}
                            </button>
                            {ticket.overdue ? (
                              <span className={s.overdueTag} title={ticket.overdueReason ?? 'Overdue'}>
                                <Clock size={12} /> Overdue
                              </span>
                            ) : null}
                          </td>
                          <td className={s.subject} title={ticket.subject}>
                            {ticket.subject}
                          </td>
                          <td className={s.ellipsis} title={ticket.customer}>
                            {ticket.customer}
                          </td>
                          <td className={s.ellipsis}>{ticket.category ?? '—'}</td>
                          <td>
                            <span className={`${s.priority} ${PRIORITY_CLASS[ticket.priority]}`}>{ticket.priority}</span>
                          </td>
                          <td>
                            <span className={s.assignee}>
                              <span className={`${s.mini} ${ticket.assigneeName ? '' : s.miniGray}`}>{ticket.assigneeName ? initials(ticket.assigneeName) : '–'}</span>
                              {ticket.assigneeName ?? 'Unassigned'}
                            </span>
                          </td>
                          <td>{relative(ticket.updatedAt)}</td>
                          <td>
                            <span className={`${s.status} ${STATUS_CLASS[status] ?? s.sUnassigned}`}>{status}</span>
                          </td>
                          <td>
                            <span className={s.actions} data-menu-root>
                              <button className={s.actionBtn} disabled={ticket.resolved} aria-haspopup="menu" aria-expanded={menu?.kind === 'assign' && menu.id === ticket.id} onClick={event => openMenu(event, 'assign', ticket.id)}>
                                Assign
                              </button>
                              {menu?.kind === 'assign' && menu.id === ticket.id ? (
                                <div className={u.menu} role="menu" style={menuFixed(menuPos.up)}>
                                  <h4>Assign to</h4>
                                  {(data?.agents ?? []).map(agent => (
                                    <button
                                      key={agent.id}
                                      role="menuitem"
                                      disabled={agent.id === ticket.assigneeId}
                                      onClick={() => {
                                        setMenu(null);
                                        void act(`tickets/${encodeURIComponent(ticket.id)}`, 'PATCH', {action: 'assign', assigneeId: agent.id}, `${ticketNo(ticket.no)} assigned to ${agent.name}.`);
                                      }}>
                                      <span className={s.dot} style={{background: agent.status === 'Online' ? '#12ad9c' : agent.status === 'Away' ? '#f3a500' : '#9aa7bc'}} />
                                      {agent.name} · {agent.openCases} open
                                    </button>
                                  ))}
                                  {ticket.assigneeId ? (
                                    <button role="menuitem" onClick={() => { setMenu(null); void act(`tickets/${encodeURIComponent(ticket.id)}`, 'PATCH', {action: 'assign', assigneeId: null}, `${ticketNo(ticket.no)} unassigned.`); }}>
                                      Unassign
                                    </button>
                                  ) : null}
                                  {!(data?.agents ?? []).length ? <h4>No staff available</h4> : null}
                                </div>
                              ) : null}
                              <button className={s.actionBtn} onClick={() => void openThread(ticket)}>
                                Reply
                              </button>
                              <button className={u.iconBtn} aria-label={`More actions for ${ticketNo(ticket.no)}`} aria-haspopup="menu" aria-expanded={menu?.kind === 'more' && menu.id === ticket.id} onClick={event => openMenu(event, 'more', ticket.id)}>
                                <MoreVertical size={16} />
                              </button>
                              {menu?.kind === 'more' && menu.id === ticket.id ? (
                                <div className={u.menu} role="menu" style={menuFixed(menuPos.up)}>
                                  <button role="menuitem" onClick={() => { setMenu(null); void openThread(ticket); }}>
                                    View details
                                  </button>
                                  <button role="menuitem" disabled={ticket.resolved} onClick={() => { setMenu(null); setFormError(''); setDialog({kind: 'escalate', ticket}); }}>
                                    Escalate
                                  </button>
                                  {ticket.resolved ? (
                                    <button role="menuitem" onClick={() => { setMenu(null); void act(`tickets/${encodeURIComponent(ticket.id)}`, 'PATCH', {action: 'status', status: 'OPEN'}, `${ticketNo(ticket.no)} reopened.`); }}>
                                      Reopen
                                    </button>
                                  ) : (
                                    <button role="menuitem" onClick={() => { setMenu(null); void act(`tickets/${encodeURIComponent(ticket.id)}`, 'PATCH', {action: 'status', status: 'RESOLVED'}, `${ticketNo(ticket.no)} marked resolved.`); }}>
                                      Mark resolved
                                    </button>
                                  )}
                                </div>
                              ) : null}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {loading ? <div className={u.empty}>Loading tickets…</div> : null}
                {!loading && !rows.length ? <div className={u.empty}>{tickets.length ? 'No tickets match these filters.' : 'No support tickets yet. Tickets created in the app or with Create Ticket appear here.'}</div> : null}
              </div>
              <div className={u.bulk} style={{padding: '10px 18px 14px'}}>
                <span className={u.spacer} />
                <span className={u.pager}>
                  Rows per page:
                  <select className={u.field} style={{height: 30}} aria-label="Rows per page" value={pageSize} onChange={event => setPageSize(Number(event.target.value))}>
                    {[10, 25, 50, 100].map(size => (
                      <option key={size}>{size}</option>
                    ))}
                  </select>
                </span>
              </div>
            </section>

            <section className={`${u.card} ${s.panel}`} style={{marginTop: 12}} aria-label="Recent escalations">
              <div className={s.panelHead}>
                <h3>Recent Escalations</h3>
                <button className={s.linkBtn} onClick={() => { setTab('escalated'); setOverdueOnly(false); window.scrollTo({top: 0, behavior: 'smooth'}); }}>
                  View all
                </button>
              </div>
              <div className={u.tableWrap} style={{margin: 0}}>
                <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Subject</th>
                      <th>Customer</th>
                      <th>Category</th>
                      <th>Escalated By</th>
                      <th>Time</th>
                      <th>Reason</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.escalations ?? []).map(ticket => (
                      <tr key={ticket.id}>
                        <td>
                          <button className={s.linkBtn} style={{color: '#132341'}} onClick={() => void openThread(ticket)}>
                            {ticketNo(ticket.no)}
                          </button>
                        </td>
                        <td className={s.subject}>{ticket.subject}</td>
                        <td className={s.ellipsis}>{ticket.customer}</td>
                        <td className={s.ellipsis}>{ticket.category ?? '—'}</td>
                        <td>{ticket.escalatedBy ?? '—'}</td>
                        <td>{relative(ticket.escalatedAt)}</td>
                        <td className={s.subject} title={ticket.escalationReason ?? undefined}>
                          {ticket.escalationReason ?? '—'}
                        </td>
                        <td>
                          <span className={`${s.status} ${STATUS_CLASS[displayStatus(ticket)] ?? s.sUnassigned}`}>{displayStatus(ticket)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!loading && !(data?.escalations ?? []).length ? <div className={u.empty}>No escalations yet.</div> : null}
              </div>
            </section>
          </div>

          <aside style={{display: 'grid', gap: 12}} aria-label="SLA and team availability">
            <section className={`${u.card} ${s.panel}`} aria-label="SLA monitor">
              <div className={s.panelHead}>
                <h3>SLA Monitor</h3>
                <select className={u.field} aria-label="SLA range" value={slaRange} onChange={event => setSlaRange(event.target.value as '24h' | '7d')}>
                  <option value="24h">Last 24 hours</option>
                  <option value="7d">Last 7 days</option>
                </select>
              </div>
              <div className={s.slaBlock}>
                <div className={s.slaHead}>
                  <b>First Response Time</b>
                  <strong>{minutesText(sm?.firstResponseAvgMinutes ?? null)}</strong>
                </div>
                <div className={s.slaTarget}>Target ≤ {data?.sla.firstResponseMinutes ?? 30} minutes</div>
                <div className={s.bar} role="img" aria-label={`First response within SLA ${firstPct === null ? 'no data' : `${firstPct.toFixed(0)} percent`}`}>
                  <span style={{width: `${firstPct ?? 0}%`, background: '#12ad6a'}} />
                </div>
                <div className={s.slaFoot}>
                  <span>{firstPct === null ? 'No responses in this period' : `${firstPct.toFixed(0)}% within SLA`}</span>
                  <span>
                    {sm?.firstWithin ?? 0} / {sm?.firstTotal ?? 0}
                  </span>
                </div>
              </div>
              <div className={s.slaBlock}>
                <div className={s.slaHead}>
                  <b>Resolution Time</b>
                  <strong>{hoursText(sm?.resolutionAvgHours ?? null)}</strong>
                </div>
                <div className={s.slaTarget}>Target ≤ {data?.sla.resolutionHours ?? 24} hours</div>
                <div className={s.bar} role="img" aria-label={`Resolution within SLA ${resPct === null ? 'no data' : `${resPct.toFixed(0)} percent`}`}>
                  <span style={{width: `${resPct ?? 0}%`, background: '#1a73e8'}} />
                </div>
                <div className={s.slaFoot}>
                  <span>{resPct === null ? 'No resolutions in this period' : `${resPct.toFixed(0)}% within SLA`}</span>
                  <span>
                    {sm?.resolutionWithin ?? 0} / {sm?.resolutionTotal ?? 0}
                  </span>
                </div>
              </div>
              <button
                className={`${s.overdueBanner} ${sm && sm.overdue === 0 ? s.ok : ''}`}
                disabled={!sm || sm.overdue === 0}
                onClick={() => {
                  setTab('all');
                  setOverdueOnly(true);
                  window.scrollTo({top: 0, behavior: 'smooth'});
                }}>
                <CircleAlert size={22} />
                <span>
                  <b>{sm ? (sm.overdue === 0 ? 'No tickets overdue' : `${sm.overdue} ticket${sm.overdue === 1 ? '' : 's'} overdue`) : '—'}</b>
                  <small>{sm && sm.overdue === 0 ? 'Every open ticket is within its SLA' : 'Past the response or resolution target'}</small>
                </span>
                {sm && sm.overdue > 0 ? <ChevronRight size={16} /> : null}
              </button>
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="Team availability">
              <div className={s.panelHead}>
                <h3>Team Availability</h3>
              </div>
              <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Status</th>
                    <th style={{textAlign: 'right'}}>Open Cases</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.agents ?? []).map(agent => (
                    <tr key={agent.id} className={s.agentRow}>
                      <td>
                        <span className={s.assignee}>
                          <span className={s.mini}>{initials(agent.name)}</span>
                          <span className={s.ellipsis} style={{maxWidth: 90}} title={agent.name}>
                            {agent.name}
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className={s.dot} style={{background: agent.status === 'Online' ? '#12ad6a' : agent.status === 'Away' ? '#f3a500' : '#9aa7bc'}} />
                        {agent.status}
                      </td>
                      <td style={{textAlign: 'right'}}>{agent.openCases}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!loading && !(data?.agents ?? []).length ? <div className={u.empty}>No staff accounts found.</div> : null}
              <p className={s.note}>Online means a signed-in session was active in the last 15 minutes; Away within 2 hours.</p>
            </section>
          </aside>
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
            {dialog.kind === 'create' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitCreate(new FormData(event.currentTarget));
                }}>
                <h2 id="dialog-title">Create ticket</h2>
                <p>Log a request on behalf of a customer.</p>
                <label>
                  Customer
                  <input
                    className={u.field}
                    placeholder="Search by name or email…"
                    value={customer ? `${customer.name} (${customer.email})` : customerQuery}
                    onChange={event => {
                      setCustomer(null);
                      setCustomerQuery(event.target.value);
                    }}
                    autoFocus
                  />
                </label>
                {!customer && customerResults.length ? (
                  <div className={s.results} role="listbox">
                    {customerResults.map(result => (
                      <button type="button" key={result.id} role="option" aria-selected={false} onClick={() => { setCustomer(result); setCustomerResults([]); }}>
                        {result.name} ({result.email})
                      </button>
                    ))}
                  </div>
                ) : null}
                <label>
                  Subject
                  <input className={u.field} name="subject" required maxLength={160} />
                </label>
                <div className={s.fieldRow}>
                  <label>
                    Category
                    <select className={u.field} name="category" required defaultValue="">
                      <option value="" disabled>
                        Select…
                      </option>
                      {(data?.categories ?? []).map(name => (
                        <option key={name}>{name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Priority
                    <select className={u.field} name="priority" defaultValue="MEDIUM">
                      <option value="LOW">Low</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="HIGH">High</option>
                    </select>
                  </label>
                </div>
                <label>
                  Description
                  <textarea className={`${u.field} ${s.textarea}`} name="message" required maxLength={2000} />
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Creating…' : 'Create ticket'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'thread' ? (
              <div>
                <h2 id="dialog-title">
                  {ticketNo(dialog.ticket.no)} · {dialog.ticket.subject}
                </h2>
                <p>
                  {dialog.ticket.customerEmail ?? dialog.ticket.customer} · {dialog.ticket.priority} priority · {displayStatus(dialog.ticket)}
                  {dialog.ticket.overdue ? ` · Overdue: ${dialog.ticket.overdueReason}` : ''}
                </p>
                {detail ? (
                  <>
                    <div className={s.original}>{detail.message}</div>
                    <div className={s.thread}>
                      {detail.replies.map(reply => (
                        <div key={reply.id} className={`${s.bubble} ${reply.internal ? s.bubbleInternal : ''}`}>
                          <small>
                            {reply.authorName} · {relative(reply.createdAt)}
                            {reply.internal ? ' · Internal note' : ''}
                          </small>
                          {reply.body}
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className={u.empty}>{formError || 'Loading…'}</div>
                )}
                <form
                  onSubmit={event => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    void submitReply(dialog.ticket, new FormData(form)).then(() => form.reset());
                  }}>
                  <label>
                    Reply
                    <textarea className={`${u.field} ${s.textarea}`} name="body" required maxLength={4000} autoFocus />
                  </label>
                  <label className={s.checkRow}>
                    <input type="checkbox" name="internal" /> Internal note (not visible to the customer)
                  </label>
                  {formError && detail ? <div className={u.error} role="alert">{formError}</div> : null}
                  <div className={u.dialogActions}>
                    <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                      Close
                    </button>
                    <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy || !detail}>
                      {busy ? 'Sending…' : 'Send reply'}
                    </button>
                  </div>
                </form>
                <p className={s.note}>A reply is recorded here and in the audit trail. Delivery to the customer by email is not connected yet.</p>
              </div>
            ) : null}

            {dialog.kind === 'escalate' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitEscalate(dialog.ticket, new FormData(event.currentTarget));
                }}>
                <h2 id="dialog-title">Escalate {ticketNo(dialog.ticket.no)}</h2>
                <p>Escalating raises the ticket to High priority and adds it to Recent Escalations.</p>
                <label>
                  Reason
                  <textarea className={`${u.field} ${s.textarea}`} name="reason" required maxLength={200} autoFocus />
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Escalating…' : 'Escalate'}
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
