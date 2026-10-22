'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {Check, ChevronDown, CircleCheck, Clock, Copy, Database, ExternalLink, FileText, Info, Lightbulb, RefreshCw, Search, Send, Settings, TriangleAlert, User} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {clearGrant, readGrant, saveGrant} from '@/lib/lookup-grants';
import u from '../../admin/users/users.module.css';
import s from './storage.module.css';

type Case = {
  id: string;
  no: number;
  customer: string;
  customerRef: string | null;
  plan: string;
  usedBytes: number;
  quotaBytes: number;
  percent: number;
  issue: string;
  status: string;
  resolved: boolean;
  assignee: string | null;
  updatedAt: string;
};
type QuotaRequest = {id: string; customer: string; quotaGb: number; reason: string | null; requestedBy: string; ownerId: string; status: string; createdAt: string; reviewedAt: string | null};
type Overview = {
  kpis: {storageCases: number; nearQuota: number; syncIssues: number; awaiting: number};
  cases: Case[];
  quotaRequests: QuotaRequest[];
  me: string;
  admin: boolean;
  options: {limitsGb: number[]; reasons: string[]};
};
type Match = {id: string; name: string; email: string; reference: string; plan: string};
type Usage = {
  account: {id: string; email: string; reference: string; plan: string; customerSince: string | null};
  usage: {usedBytes: number; quotaBytes: number; categories: {name: string; bytes: number}[]};
  trend: {day: string; bytes: number}[];
  requests: {id: string; status: string; quotaGb: number; createdAt: string}[];
};

const METHODS: [string, string][] = [
  ['email_code', 'Customer confirmed a code sent to the account email'],
  ['in_app', 'Customer confirmed details while signed in to the app'],
  ['case_process', 'Verified through the approved support process'],
];
const COLORS = ['#0866e8', '#12ad9c', '#7a5cd6', '#b3bccb'];
const CHECKLIST = [
  'Confirm internet connection is stable',
  'Verify iSaveCloud app is up to date',
  'Check available storage space and plan limits',
  'Ensure the correct account is signed in',
  'Look for paused or failed uploads in the app',
  'Check for large files or unsupported file types',
  'Try a manual sync (pause and resume)',
  'Collect app logs if issue persists',
];
const STEPS = [
  'Free up space by deleting unneeded files or emptying trash',
  'Move large files to a shared folder or external storage',
  'Check and complete any pending uploads',
  'Try signing out and back in to refresh sync',
  'If the issue continues, escalate to Engineering with logs',
];
const STATUS_CLASS: Record<string, string> = {Open: s.pBlue, 'In Progress': s.pBlue, Waiting: s.pViolet, Escalated: s.pRed, 'Awaiting Approval': s.pViolet, Resolved: s.pGreen};
const caseNo = (no: number) => `ISC-${1000 + no}`;
const bytesText = (bytes: number) => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(2)} TB` : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB` : `${Math.round(bytes / 1e6)} MB`);
const limitText = (gb: number) => (gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`);
const stamp = (value: string) => new Date(value).toLocaleString(undefined, {month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit'});

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Fstorage');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}

function Trend({points, quota}: {points: Usage['trend']; quota: number}) {
  const max = Math.max(quota || 0, ...points.map(point => point.bytes), 1);
  const top = Math.max(...points.map(point => point.bytes), 1) * 1.15;
  const x = (index: number) => 46 + (index / Math.max(points.length - 1, 1)) * 330;
  const y = (bytes: number) => 130 - (bytes / Math.max(top, max * 0.0001)) * 110;
  const line = points.map((point, index) => `${x(index)},${y(point.bytes)}`).join(' ');
  return (
    <svg className={s.chart} viewBox="0 0 390 170" role="img" aria-label="Storage used over the last 30 days">
      {[0, 1, 2, 3].map(step => (
        <g key={step}>
          <line x1="46" x2="376" y1={130 - step * 36.6} y2={130 - step * 36.6} stroke="#e3eaf2" />
          <text x="40" y={134 - step * 36.6} textAnchor="end" fontSize="9.5" fill="#71819b">
            {bytesText((top / 3) * step)}
          </text>
        </g>
      ))}
      <polygon points={`46,130 ${line} 376,130`} fill="#2196f3" opacity="0.15" />
      <polyline points={line} fill="none" stroke="#0866e8" strokeWidth="2" />
      {[0, 7, 14, 21, 29].map(index => (
        <text key={index} x={x(index)} y="150" textAnchor="middle" fontSize="9.5" fill="#71819b">
          {new Date(points[index]?.day ?? Date.now()).toLocaleDateString(undefined, {month: 'short', day: 'numeric'})}
        </text>
      ))}
    </svg>
  );
}

export default function StorageAssistancePage() {
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [term, setTerm] = useState('');
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [chosen, setChosen] = useState<Match | null>(null);
  const [grant, setGrant] = useState<{id: string; expiresAt: string} | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [method, setMethod] = useState('email_code');
  const [confirmedId, setConfirmedId] = useState(false);
  const [limit, setLimit] = useState('');
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [customerOk, setCustomerOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [checks, setChecks] = useState<boolean[]>(CHECKLIST.map(() => false));
  const [filter, setFilter] = useState('open');
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  const load = useCallback(async () => {
    try {
      setData(await api('storage-assist'));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load storage cases.');
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    api('summary')
      .then(summary => setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff'}));
    const timer = setInterval(() => setNow(Date.now()), 15000);
    const close = () => setMenu(null);
    document.addEventListener('click', close);
    return () => {
      clearInterval(timer);
      document.removeEventListener('click', close);
    };
  }, []);

  const expired = grant ? new Date(grant.expiresAt).getTime() <= now : false;
  useEffect(() => {
    if (expired) {
      setUsage(null);
      setGrant(null);
      if (chosen) clearGrant(chosen.id);
      notify('Verification expired. Verify the customer’s identity again to continue.');
    }
  }, [expired, chosen, notify]);

  async function loadUsage(id: string, grantId: string) {
    try {
      setUsage(await api(`storage-assist/${encodeURIComponent(id)}?grant=${encodeURIComponent(grantId)}`));
      setLookupError('');
    } catch (e) {
      setUsage(null);
      setGrant(null);
      clearGrant(id);
      setLookupError(e instanceof Error ? e.message : 'Unable to load storage.');
    }
  }
  async function choose(match: Match) {
    setChosen(match);
    setUsage(null);
    setConfirmedId(false);
    setLimit('');
    setCustomerOk(false);
    const saved = readGrant(match.id);
    if (saved) {
      setGrant(saved);
      await loadUsage(match.id, saved.id);
    } else setGrant(null);
  }
  async function search(value = term) {
    const q = value.trim();
    setChosen(null);
    setUsage(null);
    setGrant(null);
    setLookupError('');
    if (q.length < 3) {
      setMatches(null);
      return setLookupError('Enter at least 3 characters of an email, user ID or case number.');
    }
    setSearching(true);
    try {
      const result = await api(`lookup?q=${encodeURIComponent(q)}`);
      setMatches(result.matches);
      if (result.matches.length === 1) await choose(result.matches[0]);
    } catch (e) {
      setMatches(null);
      setLookupError(e instanceof Error ? e.message : 'Lookup failed.');
    } finally {
      setSearching(false);
    }
  }
  async function verify() {
    if (!chosen) return;
    setBusy(true);
    setLookupError('');
    try {
      const result = await api('lookup/verify', 'POST', {userId: chosen.id, method, confirmed: confirmedId});
      const next = {id: result.grant, expiresAt: result.expiresAt};
      setGrant(next);
      setNow(Date.now());
      saveGrant(chosen.id, next);
      await loadUsage(chosen.id, next.id);
    } catch (e) {
      setLookupError(e instanceof Error ? e.message : 'Verification could not be recorded.');
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!chosen || !grant || !usage) return;
    setBusy(true);
    setFormError('');
    try {
      await api('quota-requests', 'POST', {userId: chosen.id, grant: grant.id, quotaGb: Number(limit), reason, details: details.trim(), customerConfirmed: customerOk});
      notify('Quota request submitted for supervisor approval. The limit does not change until it is approved.');
      setLimit('');
      setReason('');
      setDetails('');
      setCustomerOk(false);
      await Promise.all([load(), loadUsage(chosen.id, grant.id)]);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to submit the request.');
    } finally {
      setBusy(false);
    }
  }
  async function decide(request: QuotaRequest, decision: 'APPROVED' | 'REJECTED') {
    try {
      await api(`records/${encodeURIComponent(request.id)}/decision`, 'POST', {decision});
      notify(decision === 'APPROVED' ? 'Quota increase approved and applied.' : 'Quota request rejected.');
      await load();
      if (chosen && grant) await loadUsage(chosen.id, grant.id);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to record the decision.');
    }
  }

  const currentGb = usage ? usage.usage.quotaBytes / 1e9 : 0;
  const limits = (data?.options.limitsGb ?? []).filter(value => value > currentGb);
  const latest = usage?.requests[0];
  const minutesLeft = grant ? Math.max(0, Math.ceil((new Date(grant.expiresAt).getTime() - now) / 60000)) : 0;
  const percent = usage && usage.usage.quotaBytes ? Math.min(100, (usage.usage.usedBytes / usage.usage.quotaBytes) * 100) : 0;
  const ready = Boolean(usage) && !busy && limits.length > 0 && Boolean(limit) && Boolean(reason) && customerOk && latest?.status !== 'PENDING';
  const rows = (data?.cases ?? []).filter(item => {
    if (filter === 'open' && item.resolved) return false;
    if (filter === 'approval' && item.status !== 'Awaiting Approval') return false;
    const needle = query.trim().toLowerCase();
    return !needle || `${caseNo(item.no)} ${item.issue} ${item.customer} ${item.plan} ${item.assignee ?? ''}`.toLowerCase().includes(needle);
  });
  const k = data?.kpis;

  return (
    <StaffShell active="storage" name={me?.name || 'Support Team'} role={me?.role || 'Staff'} alerts={k?.awaiting ?? 0} onBell={() => notify(k?.awaiting ? `${k.awaiting} quota request${k.awaiting === 1 ? ' is' : 's are'} awaiting approval.` : 'No new notifications.')}>
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Storage Assistance</h1>
            <p>Help customers understand usage, quota, and sync issues</p>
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
              <Database size={26} />
            </span>
            <div>
              <span>Storage Cases</span>
              <b>{k?.storageCases ?? '—'}</b>
              <small>Open and in progress</small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#fff1dc', color: '#d98a00'}}>
              <TriangleAlert size={26} />
            </span>
            <div>
              <span>Near Quota</span>
              <b>{k?.nearQuota ?? '—'}</b>
              <small>≥ 80% of plan used</small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}>
              <RefreshCw size={26} />
            </span>
            <div>
              <span>Sync Issues</span>
              <b>{k?.syncIssues ?? '—'}</b>
              <small>Active in last 24 hours</small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}>
              <FileText size={26} />
            </span>
            <div>
              <span>Awaiting Approval</span>
              <b>{k?.awaiting ?? '—'}</b>
              <small>Quota increase requests</small>
            </div>
          </div>
        </div>

        <div className={s.layout}>
          <div className={s.stack}>
            <section className={`${u.card} ${s.panel}`} aria-label="Customer storage lookup">
              <h2>Customer Storage Lookup</h2>
              <form
                className={s.searchRow}
                onSubmit={event => {
                  event.preventDefault();
                  void search();
                }}>
                <label className={s.searchBox}>
                  <Search size={17} />
                  <input aria-label="Customer email, user ID or case number" placeholder="Email, user ID or case number (ISC-1043)" value={term} onChange={event => setTerm(event.target.value)} />
                </label>
                <button className={`${u.btn} ${u.primary}`} style={{height: 40}} disabled={searching}>
                  {searching ? 'Searching…' : 'Lookup'}
                </button>
              </form>
              {lookupError ? (
                <div className={u.error} role="alert" style={{marginTop: 10}}>
                  {lookupError}
                </div>
              ) : null}
              {matches && !matches.length ? <div className={u.empty}>No account matches “{term.trim()}”.</div> : null}
              {matches && matches.length > 1 ? (
                <div className={s.matches}>
                  {matches.map(match => (
                    <button key={match.id} className={s.match} aria-pressed={chosen?.id === match.id} onClick={() => void choose(match)}>
                      <b>{match.name}</b> · {match.email} · {match.reference}
                    </button>
                  ))}
                </div>
              ) : null}

              {chosen && !usage ? (
                <div className={s.verify}>
                  <b>
                    {chosen.name} · {chosen.email} · {chosen.reference}
                  </b>
                  <label>
                    Verify identity to view storage. How did you verify the customer?
                    <select className={s.control} value={method} onChange={event => setMethod(event.target.value)}>
                      {METHODS.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={s.check}>
                    <input type="checkbox" checked={confirmedId} onChange={event => setConfirmedId(event.target.checked)} />
                    <span>I verified this customer’s identity and have a support reason to view their storage. This is recorded in the audit trail.</span>
                  </label>
                  <div>
                    <button className={`${u.btn} ${u.primary}`} disabled={!confirmedId || busy} onClick={() => void verify()}>
                      {busy ? 'Recording…' : 'Verify and view storage'}
                    </button>
                  </div>
                </div>
              ) : null}

              {usage ? (
                <>
                  <div className={s.customer}>
                    <span className={s.avatar}>
                      <User size={28} />
                    </span>
                    <div className={s.customerInfo}>
                      <b>{usage.account.reference}</b>{' '}
                      <button className={s.iconBtn} aria-label="Copy account ID" onClick={() => navigator.clipboard?.writeText(usage.account.id).then(() => notify('Account ID copied.'), () => notify('Copy is not available.'))}>
                        <Copy size={14} />
                      </button>
                      <div>{usage.account.email}</div>
                      <div>
                        Customer since {usage.account.customerSince ? new Date(usage.account.customerSince).toLocaleDateString(undefined, {month: 'short', year: 'numeric'}) : '—'} · verification ends in {minutesLeft} min
                      </div>
                    </div>
                    <div className={s.plan}>
                      <span>Current Plan</span>
                      <b>
                        {usage.account.plan} · {limitText(Math.round(currentGb * 10) / 10)}
                      </b>
                    </div>
                    <a className={`${u.btn}`} href={`/staff/lookup?q=${encodeURIComponent(usage.account.id)}`}>
                      View Account <ExternalLink size={14} />
                    </a>
                  </div>
                  <div className={s.usage}>
                    <div>
                      <div className={s.usageHead}>
                        <h3>Storage Usage</h3>
                        <span>
                          {bytesText(usage.usage.usedBytes)} of {bytesText(usage.usage.quotaBytes)} used
                        </span>
                        <b>{percent > 0 && percent < 1 ? '<1' : percent.toFixed(0)}%</b>
                      </div>
                      <div className={s.bar} role="img" aria-label={`${percent.toFixed(0)} percent used`}>
                        {usage.usage.categories.map((category, index) => (
                          <i key={category.name} style={{width: `${usage.usage.quotaBytes ? (category.bytes / usage.usage.quotaBytes) * 100 : 0}%`, background: COLORS[index]}} />
                        ))}
                      </div>
                      <div className={s.legend}>
                        {usage.usage.categories.map((category, index) => (
                          <div key={category.name}>
                            <i className={s.dot} style={{background: COLORS[index]}} />
                            <span>{category.name}</span>
                            <span>{bytesText(category.bytes)}</span>
                            <span className={s.muted}>{usage.usage.usedBytes ? `${Math.round((category.bytes / usage.usage.usedBytes) * 100) || '<1'}%` : '—'}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <h3 style={{marginBottom: 6}}>Usage Trend (Last 30 Days)</h3>
                      <Trend points={usage.trend} quota={usage.usage.quotaBytes} />
                      <div className={s.muted} style={{fontSize: 11}}>
                        Based on the files stored today.
                      </div>
                    </div>
                  </div>
                </>
              ) : null}
            </section>

            <div className={s.help}>
              <section className={`${u.card} ${s.panel}`} aria-label="Troubleshooting checklist">
                <h2>
                  <Settings size={24} color="#2a5db8" /> Troubleshooting Checklist
                </h2>
                <p>Common steps for upload and sync issues</p>
                <ul className={s.checklist}>
                  {CHECKLIST.map((item, index) => (
                    <li key={item}>
                      <label>
                        <input type="checkbox" checked={checks[index]} onChange={event => setChecks(checks.map((value, at) => (at === index ? event.target.checked : value)))} />
                        <span>{item}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
              <section className={`${u.card} ${s.panel} ${s.steps}`} aria-label="Safe next steps">
                <h2>
                  <Lightbulb size={24} color="#2a5db8" /> Safe Next Steps
                </h2>
                <p>Recommended actions to share with the customer</p>
                <ol>
                  {STEPS.map((step, index) => (
                    <li key={step}>
                      <i>{index + 1}</i>
                      {step}
                    </li>
                  ))}
                </ol>
              </section>
            </div>
          </div>

          <div className={s.stack}>
            <section className={`${u.card} ${s.panel}`} aria-label="Quota assistance">
              <h2>Quota Assistance</h2>
              <div className={s.form}>
                <div className={s.notice}>
                  <Info size={20} style={{flex: 'none'}} />
                  <span>
                    <b>Use quota increases only when necessary and in line with iSaveCloud policies.</b>
                    <small>Requests require customer confirmation and supervisor approval. Changes are not applied instantly.</small>
                  </span>
                </div>
                <div className={s.twoCols}>
                  <label>
                    Requested Storage Limit
                    <select className={s.control} value={limit} disabled={!usage} onChange={event => setLimit(event.target.value)}>
                      <option value="">{usage ? 'Select a limit…' : 'Look up a customer first'}</option>
                      {limits.map(value => (
                        <option key={value} value={value}>
                          {limitText(value)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Reason for Request
                    <select className={s.control} value={reason} disabled={!usage} onChange={event => setReason(event.target.value)}>
                      <option value="">Select a reason…</option>
                      {(data?.options.reasons ?? []).map(value => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  Additional Details
                  <textarea className={s.area} value={details} disabled={!usage} maxLength={1000} placeholder="Tell us more about the customer’s need…" onChange={event => setDetails(event.target.value)} />
                </label>
                <div className={s.approvals}>
                  <div className={s.confirm}>
                    <b style={{display: 'flex', gap: 8, alignItems: 'center'}}>
                      <CircleCheck size={22} color="#0a8a62" /> Customer Confirmation
                    </b>
                    <small>Customer has been informed and agrees to this request.</small>
                    <label>
                      <input type="checkbox" checked={customerOk} disabled={!usage} onChange={event => setCustomerOk(event.target.checked)} /> Customer confirmed (required)
                    </label>
                  </div>
                  <div className={s.supervisor}>
                    <b style={{display: 'flex', gap: 8, alignItems: 'center'}}>
                      <Clock size={22} color="#0a56c2" /> Supervisor Approval
                    </b>
                    <small>Request will be reviewed by a supervisor. Storage limit will not change immediately.</small>
                    <span className={`${s.pill} ${latest?.status === 'PENDING' ? s.pAmber : latest?.status === 'APPROVED' ? s.pGreen : latest?.status === 'REJECTED' ? s.pRed : s.pGray}`}>
                      {latest ? (latest.status === 'PENDING' ? 'Awaiting approval' : latest.status === 'APPROVED' ? 'Approved' : 'Rejected') : 'Not submitted'}
                    </span>
                  </div>
                </div>
                {formError ? (
                  <div className={u.error} role="alert">
                    {formError}
                  </div>
                ) : null}
                <div className={s.formActions}>
                  <button
                    className={u.btn}
                    onClick={() => {
                      setLimit('');
                      setReason('');
                      setDetails('');
                      setCustomerOk(false);
                      setFormError('');
                    }}>
                    Cancel
                  </button>
                  <button className={`${u.btn} ${u.primary}`} disabled={!ready} onClick={() => void submit()}>
                    <Send size={16} /> {busy ? 'Submitting…' : 'Submit Request'}
                  </button>
                </div>
              </div>
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="Quota requests">
              <h2>Quota Requests</h2>
              <div className={s.requests}>
                {(data?.quotaRequests ?? []).slice(0, 6).map(request => (
                  <div key={request.id} className={s.request}>
                    <span className={s.grow}>
                      <b>
                        {request.customer} → {limitText(request.quotaGb)}
                      </b>
                      <small>
                        {request.requestedBy} · {request.reason ?? 'Quota review'} · {stamp(request.createdAt)}
                      </small>
                    </span>
                    {request.status === 'PENDING' ? (
                      data?.admin ? (
                        <>
                          <button className={s.smallBtn} disabled={request.ownerId === data.me} title={request.ownerId === data.me ? 'Another administrator must review your request' : undefined} onClick={() => void decide(request, 'APPROVED')}>
                            Approve
                          </button>
                          <button className={s.smallBtn} disabled={request.ownerId === data.me} onClick={() => void decide(request, 'REJECTED')}>
                            Reject
                          </button>
                        </>
                      ) : (
                        <span className={`${s.pill} ${s.pAmber}`}>Awaiting approval</span>
                      )
                    ) : (
                      <span className={`${s.pill} ${request.status === 'APPROVED' ? s.pGreen : s.pRed}`}>{request.status === 'APPROVED' ? 'Approved' : 'Rejected'}</span>
                    )}
                  </div>
                ))}
                {data && !data.quotaRequests.length ? <div className={u.empty}>No quota requests yet.</div> : null}
              </div>
              {!data?.admin ? <p className={s.muted} style={{fontSize: 11.5, margin: '10px 0 0'}}>Only administrators can approve or reject requests.</p> : null}
            </section>
          </div>
        </div>

        <section className={`${u.card} ${s.panel}`} style={{marginTop: 12}} aria-label="Storage support cases">
          <div className={s.casesHead}>
            <h2>
              <FileText size={22} color="#2a5db8" /> Storage Support Cases
            </h2>
            <select className={s.control} aria-label="Filter cases" value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="open">Open Cases</option>
              <option value="approval">Awaiting Approval</option>
              <option value="all">All Cases</option>
            </select>
            <label className={s.searchBox}>
              <Search size={15} />
              <input aria-label="Search cases" placeholder="Search cases…" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
          </div>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Case #</th>
                  <th>Customer</th>
                  <th>Plan</th>
                  <th>Usage</th>
                  <th>Issue</th>
                  <th>Status</th>
                  <th>Assigned Staff</th>
                  <th>Updated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map(item => (
                  <tr key={item.id}>
                    <td>
                      <a className={s.link} href={`/staff/queue?q=${caseNo(item.no)}`}>
                        {caseNo(item.no)}
                      </a>
                    </td>
                    <td>{item.customer}</td>
                    <td>
                      {item.plan} {limitText(Math.round((item.quotaBytes / 1e9) * 10) / 10)}
                    </td>
                    <td className={item.percent >= 90 ? s.red : item.percent >= 80 ? s.amber : undefined}>
                      {bytesText(item.usedBytes)} ({item.percent < 1 && item.usedBytes > 0 ? '<1' : Math.round(item.percent)}%)
                    </td>
                    <td>{item.issue}</td>
                    <td>
                      <span className={`${s.pill} ${STATUS_CLASS[item.status] ?? s.pGray}`}>{item.status}</span>
                    </td>
                    <td>{item.assignee ?? <span className={s.muted}>Unassigned</span>}</td>
                    <td>{stamp(item.updatedAt)}</td>
                    <td>
                      <div className={s.rowMenu} onClick={event => event.stopPropagation()}>
                        <button className={s.iconBtn} aria-label={`Actions for ${caseNo(item.no)}`} aria-expanded={menu === item.id} onClick={() => setMenu(menu === item.id ? null : item.id)}>
                          <ChevronDown size={16} />
                        </button>
                        {menu === item.id ? (
                          <div className={s.menuList} role="menu">
                            <a role="menuitem" href={`/staff/queue?q=${caseNo(item.no)}`}>
                              Open in queue
                            </a>
                            {item.customerRef ? (
                              <button
                                role="menuitem"
                                onClick={() => {
                                  setMenu(null);
                                  setTerm(item.customerRef ?? '');
                                  void search(item.customerRef ?? '');
                                  window.scrollTo({top: 0, behavior: 'smooth'});
                                }}>
                                Look up customer storage
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length ? <div className={u.empty}>{data ? 'No storage cases match.' : 'Loading cases…'}</div> : null}
          </div>
        </section>
      </div>
      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}
    </StaffShell>
  );
}
