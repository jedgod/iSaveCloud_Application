'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Ellipsis,
  FileText,
  Plus,
  Search,
  Send,
  Settings,
  TriangleAlert,
  User,
  Users,
} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {initials} from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../../admin/users/users.module.css';
import s from './queue.module.css';

type Sla = {targetHours: number; remainingHours: number | null; paused: boolean; breached: boolean; atRisk: boolean};
type Row = {
  id: string;
  no: number;
  subject: string;
  category: string;
  priority: 'High' | 'Medium' | 'Low';
  status: string;
  resolved: boolean;
  assigneeId: string | null;
  assigneeName: string | null;
  team: string | null;
  createdAt: string;
  updatedAt: string;
  customer: string;
  sla: Sla;
};
type Queue = {
  me: string;
  kpis: {open: number; openDayAgo: number; newToday: number; unassigned: number; unassignedNewToday: number; highPriority: number; highNewToday: number; slaAtRisk: number; slaBreached: number};
  counts: {all: number; unassigned: number; mine: number; escalated: number; waiting: number};
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  tickets: Row[];
  agents: {id: string; name: string}[];
  teams: string[];
  categories: string[];
  slaTargets: Record<string, number>;
};
type Detail = {
  id: string;
  no: number;
  subject: string;
  message: string;
  escalationReason: string | null;
  customer: {email: string; reference: string; accountType: string};
  replies: {id: string; authorName: string; body: string; internal: boolean; createdAt: string}[];
};
type Tab = 'all' | 'unassigned' | 'mine' | 'escalated' | 'waiting';
type Sort = 'sla' | 'updated' | 'priority';
type DialogState = {kind: 'reply' | 'note' | 'escalate' | 'create' | 'settings'} | null;

const caseNo = (no: number) => `ISC-${1000 + no}`;
const PRIORITY = {High: s.pHigh, Medium: s.pMedium, Low: s.pLow};
const STATUS: Record<string, string> = {Open: s.stOpen, 'In Progress': s.stProgress, Waiting: s.stWaiting, Escalated: s.stEscalated, Resolved: s.stDone, Closed: s.stDone};
const STATUSES = ['Open', 'In Progress', 'Waiting', 'Escalated', 'Resolved'];

function ago(value: string) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  for (const [size, unit] of [
    [86400, 'd'],
    [3600, 'h'],
    [60, 'm'],
  ] as [number, string][])
    if (seconds >= size) return `${Math.floor(seconds / size)}${unit} ago`;
  return 'just now';
}
function slaView(sla: Sla, resolved: boolean) {
  if (resolved) return {text: '—', cls: s.sGray, title: 'Resolved'};
  if (sla.paused || sla.remainingHours === null) return {text: 'Paused', cls: s.sGray, title: 'The clock is paused while waiting on the customer'};
  const h = sla.remainingHours;
  const abs = Math.abs(h);
  const span = abs < 1 ? `${Math.max(1, Math.round(abs * 60))}m` : `${Math.floor(abs)}h`;
  if (h < 0) return {text: `+${span}`, cls: s.sRed, title: `Overdue by ${span} (target ${sla.targetHours}h)`};
  const cls = sla.atRisk ? s.sRed : h <= sla.targetHours / 2 ? s.sAmber : s.sGreen;
  return {text: abs < 1 ? span : `${Math.ceil(h)}h`, cls, title: `${span} left of the ${sla.targetHours}h target`};
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Fqueue');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || (response.status === 403 ? 'Staff access is required.' : 'Unable to complete the operation.'));
  return result;
}

export default function CustomerQueuePage() {
  const [data, setData] = useState<Queue | null>(null);
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [priority, setPriority] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [team, setTeam] = useState('');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [sort, setSort] = useState<Sort>('sla');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<DialogState>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [customers, setCustomers] = useState<{id: string; email: string; reference: string}[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [customerQuery, setCustomerQuery] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestId = useRef(0);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'mine') setTab('mine');
    const initial = new URLSearchParams(window.location.search).get('q');
    if (initial) {
      setQuery(initial);
      setDebounced(initial);
    }
    try {
      const saved = Number(window.localStorage.getItem('queue-page-size'));
      if ([10, 25, 50].includes(saved)) setPageSize(saved);
    } catch {
      // storage unavailable
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => setPage(1), [tab, priority, category, status, team, debounced, sort, pageSize]);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    const params = new URLSearchParams({tab, sort, page: String(page), pageSize: String(pageSize)});
    if (priority) params.set('priority', priority);
    if (category) params.set('category', category);
    if (status) params.set('status', status);
    if (team) params.set('team', team);
    if (debounced) params.set('q', debounced);
    try {
      const result = await api(`queue?${params}`);
      if (id !== requestId.current) return;
      setData(result);
      setError('');
    } catch (e) {
      if (id === requestId.current) setError(e instanceof Error ? e.message : 'Unable to load the queue.');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [tab, sort, page, pageSize, priority, category, status, team, debounced]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    api('summary')
      .then(summary => setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff Member' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff Member'}));
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    setDetailError('');
    try {
      setDetail(await api(`queue/${encodeURIComponent(id)}`));
    } catch (e) {
      setDetail(null);
      setDetailError(e instanceof Error ? e.message : 'Unable to load the case.');
    }
  }, []);
  useEffect(() => {
    if (selected) void loadDetail(selected);
    else setDetail(null);
  }, [selected, loadDetail]);
  // Select the most urgent case by default so the panel is never empty.
  useEffect(() => {
    if (!selected && data?.tickets.length) setSelected(data.tickets[0].id);
  }, [data, selected]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDialog(null);
        setMenu(false);
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (dialog?.kind !== 'create' || customerQuery.trim().length < 3) {
      setCustomers([]);
      return;
    }
    const timer = setTimeout(() => {
      api(`queue/customers?q=${encodeURIComponent(customerQuery.trim())}`)
        .then(result => setCustomers(result.customers))
        .catch(() => setCustomers([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [customerQuery, dialog]);

  const current = data?.tickets.find(row => row.id === selected) ?? null;

  async function act(path: string, method: string, body: unknown, message: string) {
    setBusy(true);
    setFormError('');
    try {
      const result = await api(path, method, body);
      setDialog(null);
      setMenu(false);
      notify(message);
      await load();
      if (selected) await loadDetail(selected);
      return result;
    } catch (e) {
      const text = e instanceof Error ? e.message : 'Unable to complete the action.';
      if (dialog) setFormError(text);
      else notify(text);
    } finally {
      setBusy(false);
    }
  }

  async function bulkAssignToMe() {
    if (!data || !checked.size) return;
    setBusy(true);
    let done = 0;
    let failed = 0;
    for (const id of checked) {
      try {
        await api(`tickets/${encodeURIComponent(id)}`, 'PATCH', {action: 'assign', assigneeId: data.me});
        done += 1;
      } catch {
        failed += 1;
      }
    }
    setChecked(new Set());
    setBusy(false);
    notify(`${done} case${done === 1 ? '' : 's'} assigned to you${failed ? `; ${failed} could not be assigned (already resolved)` : ''}.`);
    await load();
    if (selected) await loadDetail(selected);
  }

  const toggleSort = (next: Sort) => setSort(sort === next ? 'sla' : next);
  const rows = data?.tickets ?? [];
  const allChecked = rows.length > 0 && rows.every(row => checked.has(row.id));
  const kpis = data?.kpis;
  const openDelta = kpis ? kpis.open - kpis.openDayAgo : 0;
  const notes = detail?.replies.filter(reply => reply.internal) ?? [];
  const sent = detail?.replies.filter(reply => !reply.internal) ?? [];
  const lastNote = notes[notes.length - 1];
  const tabs: [Tab, string, number | undefined][] = [
    ['all', 'All', data?.counts.all],
    ['unassigned', 'Unassigned', data?.counts.unassigned],
    ['mine', 'My Queue', data?.counts.mine],
    ['escalated', 'Escalated', data?.counts.escalated],
    ['waiting', 'Waiting', data?.counts.waiting],
  ];
  const pageButtons = (() => {
    if (!data) return [] as (number | '…')[];
    const out: (number | '…')[] = [];
    for (let n = 1; n <= data.pages; n += 1) {
      if (n === 1 || n === data.pages || Math.abs(n - data.page) <= 1) out.push(n);
      else if (out[out.length - 1] !== '…') out.push('…');
    }
    return out;
  })();

  return (
    <StaffShell
      active="queue"
      name={me?.name || 'Support Team'}
      role={me?.role || 'Staff Member'}
      alerts={kpis?.slaAtRisk ?? 0}
      search={query}
      onSearch={setQuery}
      onBell={() => {
        if (kpis?.slaAtRisk) {
          setTab('all');
          setSort('sla');
          notify(`${kpis.slaAtRisk} case${kpis.slaAtRisk === 1 ? ' is' : 's are'} at risk of missing the SLA. The queue is sorted by urgency.`);
        } else notify('No cases are at risk of missing the SLA.');
      }}>
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Customer Queue</h1>
            <p>Prioritize, assign, and resolve customer requests</p>
          </div>
          <div className={u.actions}>
            <button
              className={`${u.btn} ${u.primary}`}
              onClick={() => {
                setFormError('');
                setCustomerId('');
                setCustomerQuery('');
                setDialog({kind: 'create'});
              }}>
              <Plus size={16} /> Create Case
            </button>
            <button className={u.btn} onClick={() => setDialog({kind: 'settings'})}>
              <Settings size={16} /> Queue Settings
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

        <div className={s.kpis}>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}>
              <FileText size={24} />
            </span>
            <div className={s.kpiBody}>
              <span>Open Cases</span>
              <b>{kpis?.open ?? '—'}</b>
            </div>
            <div className={s.kpiNote}>
              <b className={openDelta > 0 ? s.up : openDelta < 0 ? s.good : s.flat}>
                {openDelta > 0 ? '↑' : openDelta < 0 ? '↓' : '•'} {Math.abs(openDelta)}
              </b>
              vs. last 24h
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#eceff4', color: '#3c4c68'}}>
              <Users size={24} />
            </span>
            <div className={s.kpiBody}>
              <span>Unassigned</span>
              <b>{kpis?.unassigned ?? '—'}</b>
            </div>
            <div className={s.kpiNote}>
              <b>{kpis?.unassignedNewToday ?? 0} new</b>
              in last 24h
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#fde4e5', color: '#c63a3f'}}>
              <TriangleAlert size={24} />
            </span>
            <div className={s.kpiBody}>
              <span>High Priority</span>
              <b>{kpis?.highPriority ?? '—'}</b>
            </div>
            <div className={s.kpiNote}>
              <b>{kpis?.highNewToday ?? 0} new</b>
              in last 24h
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#fff1dc', color: '#b86800'}}>
              <Clock size={24} />
            </span>
            <div className={s.kpiBody}>
              <span>SLA at Risk</span>
              <b>{kpis?.slaAtRisk ?? '—'}</b>
            </div>
            <div className={s.kpiNote}>
              <b className={kpis?.slaBreached ? s.up : s.flat}>{kpis?.slaBreached ?? 0} overdue</b>
              past target
            </div>
          </div>
        </div>

        <div className={s.layout}>
          <section className={`${u.card} ${s.panel}`} aria-label="Cases">
            <div className={s.tabs} role="tablist">
              {tabs.map(([key, label, n]) => (
                <button key={key} role="tab" aria-selected={tab === key} className={s.tab} onClick={() => setTab(key)}>
                  {label}
                  {n !== undefined ? ` (${n})` : ''}
                </button>
              ))}
            </div>
            <div className={s.filters}>
              <label>
                Priority
                <select className={s.control} value={priority} onChange={event => setPriority(event.target.value)}>
                  <option value="">All Priorities</option>
                  {['High', 'Medium', 'Low'].map(value => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select className={s.control} value={category} onChange={event => setCategory(event.target.value)}>
                  <option value="">All Categories</option>
                  {(data?.categories ?? []).map(value => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                Status
                <select className={s.control} value={status} onChange={event => setStatus(event.target.value)}>
                  <option value="">All Statuses</option>
                  {STATUSES.map(value => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                Team
                <select className={s.control} value={team} onChange={event => setTeam(event.target.value)}>
                  <option value="">All Teams</option>
                  {(data?.teams ?? []).map(value => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <div className={s.searchBox}>
                <Search size={16} />
                <input aria-label="Search cases" placeholder="Search cases…" value={query} onChange={event => setQuery(event.target.value)} />
              </div>
            </div>

            {checked.size ? (
              <div className={s.bulk} role="status">
                <b>{checked.size} selected</b>
                <button className={u.btn} style={{height: 30}} disabled={busy} onClick={() => void bulkAssignToMe()}>
                  Assign to me
                </button>
                <button className={u.link} onClick={() => setChecked(new Set())}>
                  Clear
                </button>
              </div>
            ) : null}

            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all cases on this page"
                        checked={allChecked}
                        onChange={event => setChecked(event.target.checked ? new Set(rows.map(row => row.id)) : new Set())}
                      />
                    </th>
                    <th>Case ID</th>
                    <th>Subject</th>
                    <th>Customer</th>
                    <th>Category</th>
                    <th>
                      <button className={s.sortBtn} onClick={() => toggleSort('priority')}>
                        Priority {sort === 'priority' ? <ArrowDown size={12} /> : null}
                      </button>
                    </th>
                    <th>Assignee</th>
                    <th>
                      <button className={s.sortBtn} onClick={() => toggleSort('updated')}>
                        Updated {sort === 'updated' ? <ArrowDown size={12} /> : null}
                      </button>
                    </th>
                    <th>
                      <button className={s.sortBtn} onClick={() => toggleSort('sla')} title="Most urgent first">
                        SLA {sort === 'sla' ? <ArrowUp size={12} /> : null}
                      </button>
                    </th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => {
                    const sla = slaView(row.sla, row.resolved);
                    return (
                      <tr key={row.id} aria-selected={row.id === selected} onClick={() => setSelected(row.id)}>
                        <td onClick={event => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${caseNo(row.no)}`}
                            checked={checked.has(row.id)}
                            onChange={event => {
                              const next = new Set(checked);
                              if (event.target.checked) next.add(row.id);
                              else next.delete(row.id);
                              setChecked(next);
                            }}
                          />
                        </td>
                        <td>
                          <button
                            className={`${u.link} ${s.caseId}`}
                            onClick={event => {
                              event.stopPropagation();
                              setSelected(row.id);
                            }}>
                            {caseNo(row.no)}
                          </button>
                        </td>
                        <td>
                          <span className={s.subject} title={row.subject}>
                            {row.subject}
                          </span>
                        </td>
                        <td>{row.customer}</td>
                        <td>{row.category}</td>
                        <td>
                          <span className={`${s.pill} ${PRIORITY[row.priority]}`}>
                            {row.priority === 'High' ? '↑' : row.priority === 'Low' ? '↓' : '↕'} {row.priority}
                          </span>
                        </td>
                        <td>
                          <span className={s.assignee}>
                            <span className={`${s.avatar} ${row.assigneeName ? '' : s.avatarNone}`}>{row.assigneeName ? initials(row.assigneeName) : '–'}</span>
                            <span className={row.assigneeName ? undefined : s.muted}>{row.assigneeName ?? 'Unassigned'}</span>
                          </span>
                        </td>
                        <td>{ago(row.updatedAt)}</td>
                        <td>
                          <span className={`${s.pill} ${sla.cls}`} title={sla.title}>
                            {sla.text}
                          </span>
                        </td>
                        <td>
                          <span className={`${s.pill} ${STATUS[row.status] ?? s.sGray}`}>{row.status}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!rows.length ? <div className={u.empty}>{loading ? 'Loading cases…' : 'No cases match these filters.'}</div> : null}
            </div>

            <div className={s.footer}>
              <span>
                {data && data.total
                  ? `Showing ${(data.page - 1) * data.pageSize + 1}–${Math.min(data.page * data.pageSize, data.total)} of ${data.total} cases`
                  : 'Showing 0 cases'}
              </span>
              {data && data.pages > 1 ? (
                <div className={s.pager} role="navigation" aria-label="Pagination">
                  <button aria-label="Previous page" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>
                    <ChevronLeft size={14} />
                  </button>
                  {pageButtons.map((n, index) =>
                    n === '…' ? (
                      <span key={`gap-${index}`} style={{alignSelf: 'center'}}>
                        …
                      </span>
                    ) : (
                      <button key={n} aria-current={n === data.page ? 'page' : undefined} onClick={() => setPage(n)}>
                        {n}
                      </button>
                    ),
                  )}
                  <button aria-label="Next page" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>
                    <ChevronRight size={14} />
                  </button>
                </div>
              ) : null}
            </div>
          </section>

          <aside className={`${u.card} ${s.detail}`} aria-label="Selected case">
            {!current && !detail ? <div className={u.empty}>{detailError || 'Select a case to see its details.'}</div> : null}
            {current ? (
              <>
                <div className={s.detailHead}>
                  <h2>{caseNo(current.no)}</h2>
                  <span className={`${s.pill} ${STATUS[current.status] ?? s.sGray}`}>{current.status}</span>
                  <span className={s.spacer} />
                  <ChevronRight size={18} color="#71819b" />
                </div>
                <div className={s.sub}>
                  Created {ago(current.createdAt)} · Updated {ago(current.updatedAt)}
                </div>
                <h3>{current.subject}</h3>
                <div className={s.tags}>
                  <span className={`${s.pill} ${PRIORITY[current.priority]}`}>{current.priority} Priority</span>
                  {(() => {
                    const sla = slaView(current.sla, current.resolved);
                    return (
                      <span className={`${s.pill} ${sla.cls}`} title={sla.title}>
                        SLA {sla.text}
                      </span>
                    );
                  })()}
                  <span className={s.tag}>{current.category}</span>
                </div>

                <div className={s.block}>
                  <h4>
                    <User size={20} color="#2a5db8" /> Customer (Masked)
                  </h4>
                  <div className={s.kv}>
                    <span>Email</span>
                    <b style={{fontWeight: 500}}>{detail?.customer.email ?? current.customer}</b>
                    <span>User ID</span>
                    <b style={{fontWeight: 500}}>{detail?.customer.reference ?? '—'}</b>
                    <span>Account Type</span>
                    <b style={{fontWeight: 500}}>{detail?.customer.accountType ?? '—'}</b>
                  </div>
                </div>

                <div className={s.block}>
                  <h4>
                    <TriangleAlert size={20} color={current.priority === 'High' ? '#c63a3f' : '#2a5db8'} /> Customer Report
                  </h4>
                  <div className={`${s.report} ${current.priority === 'High' ? '' : s.calm}`}>
                    {detail?.message || (detailError ? detailError : 'Loading…')}
                    {detail?.escalationReason ? `\n\nEscalated: ${detail.escalationReason}` : ''}
                  </div>
                </div>

                <div className={s.block}>
                  <h4>
                    <FileText size={20} color="#2a5db8" /> Internal Notes
                  </h4>
                  {notes.length ? (
                    <div className={s.notes}>
                      {notes.map(note => (
                        <div key={note.id}>
                          <p>{note.body}</p>
                          <small>
                            {note.authorName} · {ago(note.createdAt)}
                          </small>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className={`${s.notes} ${s.muted}`}>No internal notes yet.</div>
                  )}
                  {lastNote ? (
                    <p className={s.hint} style={{marginTop: 6}}>
                      Last updated by {lastNote.authorName} • {ago(lastNote.createdAt)}
                    </p>
                  ) : null}
                  {sent.length ? (
                    <p className={s.hint}>
                      {sent.length} repl{sent.length === 1 ? 'y' : 'ies'} sent to the customer; the latest was {ago(sent[sent.length - 1].createdAt)}.
                    </p>
                  ) : null}
                </div>

                <div className={s.assignRow}>
                  <label>
                    Assign To
                    <select
                      className={s.control}
                      value={current.assigneeId ?? ''}
                      disabled={busy || current.resolved}
                      onChange={event =>
                        void act(
                          `tickets/${encodeURIComponent(current.id)}`,
                          'PATCH',
                          {action: 'assign', assigneeId: event.target.value || null},
                          event.target.value ? `${caseNo(current.no)} assigned.` : `${caseNo(current.no)} unassigned.`,
                        )
                      }>
                      <option value="">Unassigned</option>
                      {(data?.agents ?? []).map(agent => (
                        <option key={agent.id} value={agent.id}>
                          {agent.name}
                          {agent.id === data?.me ? ' (me)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className={`${u.btn} ${u.primary}`}
                    style={{height: 40, justifyContent: 'center'}}
                    disabled={busy}
                    onClick={() => {
                      setFormError('');
                      setDialog({kind: 'reply'});
                    }}>
                    <Send size={16} /> Reply to Customer
                  </button>
                </div>
                <div className={s.actionRow}>
                  <button
                    className={u.btn}
                    style={{height: 40, justifyContent: 'center'}}
                    onClick={() => {
                      setFormError('');
                      setDialog({kind: 'note'});
                    }}>
                    <FileText size={16} /> Add Internal Note
                  </button>
                  <div className={s.menuWrap}>
                    <button className={u.btn} style={{height: 40}} aria-label="More actions" aria-expanded={menu} onClick={() => setMenu(!menu)}>
                      <Ellipsis size={18} />
                    </button>
                    {menu ? (
                      <div className={s.menuList} role="menu">
                        {current.resolved ? (
                          <button role="menuitem" onClick={() => void act(`tickets/${encodeURIComponent(current.id)}`, 'PATCH', {action: 'status', status: 'OPEN'}, `${caseNo(current.no)} reopened.`)}>
                            Reopen case
                          </button>
                        ) : (
                          <>
                            <button role="menuitem" onClick={() => { setMenu(false); setFormError(''); setDialog({kind: 'escalate'}); }}>
                              Escalate case
                            </button>
                            {current.status === 'Waiting' ? (
                              <button role="menuitem" onClick={() => void act(`tickets/${encodeURIComponent(current.id)}`, 'PATCH', {action: 'status', status: 'IN_PROGRESS'}, `${caseNo(current.no)} is back in progress.`)}>
                                Resume (customer replied)
                              </button>
                            ) : (
                              <button role="menuitem" onClick={() => void act(`tickets/${encodeURIComponent(current.id)}`, 'PATCH', {action: 'status', status: 'WAITING'}, `${caseNo(current.no)} is waiting on the customer. The SLA clock is paused.`)}>
                                Mark waiting on customer
                              </button>
                            )}
                            <button role="menuitem" onClick={() => void act(`tickets/${encodeURIComponent(current.id)}`, 'PATCH', {action: 'status', status: 'RESOLVED'}, `${caseNo(current.no)} marked resolved.`)}>
                              Mark resolved
                            </button>
                          </>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              </>
            ) : null}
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
          <div className={u.dialog} style={{width: 'min(540px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'reply' || dialog.kind === 'note' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  if (!current) return;
                  const body = String(new FormData(event.currentTarget).get('body') || '').trim();
                  if (!body) return setFormError(dialog.kind === 'reply' ? 'Write a reply first.' : 'Write a note first.');
                  void act(
                    `tickets/${encodeURIComponent(current.id)}/replies`,
                    'POST',
                    {body, internal: dialog.kind === 'note'},
                    dialog.kind === 'reply' ? `Reply recorded on ${caseNo(current.no)}.` : `Internal note added to ${caseNo(current.no)}.`,
                  );
                }}>
                <h2 id="dialog-title">{dialog.kind === 'reply' ? 'Reply to customer' : 'Add internal note'}</h2>
                <p>
                  {dialog.kind === 'reply'
                    ? `Your reply is recorded as the response on ${current ? caseNo(current.no) : 'this case'} and stops the first-response clock. Never ask for a password, MFA code or recovery secret.`
                    : 'Internal notes are visible to staff only.'}
                </p>
                <textarea className={`${u.field} ${s.textarea}`} name="body" maxLength={4000} autoFocus aria-label={dialog.kind === 'reply' ? 'Reply' : 'Note'} />
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Saving…' : dialog.kind === 'reply' ? 'Send reply' : 'Add note'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'escalate' && current ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const reason = String(new FormData(event.currentTarget).get('reason') || '').trim();
                  if (!reason) return setFormError('Give a reason for the escalation.');
                  void act(`tickets/${encodeURIComponent(current.id)}`, 'PATCH', {action: 'escalate', reason}, `${caseNo(current.no)} escalated and recorded in the audit trail.`);
                }}>
                <h2 id="dialog-title">Escalate {caseNo(current.no)}</h2>
                <p>The case becomes High priority and appears under Escalated.</p>
                <textarea className={`${u.field} ${s.textarea}`} name="reason" maxLength={200} autoFocus aria-label="Escalation reason" placeholder="Why does this need escalation?" />
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Escalating…' : 'Escalate'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'create' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  if (!customerId) return setFormError('Find and select the customer account.');
                  void act(
                    'tickets',
                    'POST',
                    {userId: customerId, subject: String(form.get('subject') || '').trim(), message: String(form.get('message') || '').trim(), category: String(form.get('category') || ''), priority: String(form.get('priority') || '')},
                    'Case created and recorded in the audit trail.',
                  );
                }}>
                <h2 id="dialog-title">Create case</h2>
                <p>Open a case on behalf of a customer. Search by the start of their email address.</p>
                <label>
                  Customer
                  <input className={u.field} value={customerQuery} onChange={event => { setCustomerQuery(event.target.value); setCustomerId(''); }} placeholder="Type at least 3 characters of the email" autoFocus />
                </label>
                {customers.length ? (
                  <div className={s.results}>
                    {customers.map(customer => (
                      <button type="button" key={customer.id} aria-pressed={customer.id === customerId} onClick={() => setCustomerId(customer.id)}>
                        {customer.email} <span className={s.muted}>· {customer.reference}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                <label>
                  Subject
                  <input className={u.field} name="subject" maxLength={160} />
                </label>
                <div className={s.twoCols}>
                  <label>
                    Category
                    <select className={u.field} name="category" defaultValue={data?.categories[0]}>
                      {(data?.categories ?? []).map(value => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Priority
                    <select className={u.field} name="priority" defaultValue="MEDIUM">
                      <option value="HIGH">High</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="LOW">Low</option>
                    </select>
                  </label>
                </div>
                <label>
                  Description
                  <textarea className={`${u.field} ${s.textarea}`} name="message" maxLength={2000} />
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Creating…' : 'Create case'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'settings' ? (
              <div>
                <h2 id="dialog-title">Queue settings</h2>
                <p>Cases are ordered by how close they are to missing their SLA, then by priority.</p>
                <table className={s.slaTable}>
                  <thead>
                    <tr>
                      <th>Priority</th>
                      <th>Resolution target</th>
                      <th>At risk when</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['High', 'Medium', 'Low'] as const).map(name => (
                      <tr key={name}>
                        <td>{name}</td>
                        <td>{data?.slaTargets[name]}h</td>
                        <td>{data ? `${Math.round(data.slaTargets[name] * 0.25 * 10) / 10}h or less remain` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className={s.hint}>The clock pauses while a case is Waiting on the customer. Targets are set by the organization and cannot be changed here.</p>
                <label>
                  Cases per page
                  <select
                    className={u.field}
                    value={pageSize}
                    onChange={event => {
                      const size = Number(event.target.value);
                      setPageSize(size);
                      try {
                        window.localStorage.setItem('queue-page-size', String(size));
                      } catch {
                        // preference not saved
                      }
                    }}>
                    {[10, 25, 50].map(size => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
                <div className={u.dialogActions}>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Done
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </StaffShell>
  );
}
