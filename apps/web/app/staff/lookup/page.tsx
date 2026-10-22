'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {Activity, CalendarDays, CircleCheck, Clock, Copy, Database, Info, Layers, LifeBuoy, Lock, MapPin, Monitor, Plus, Search, ShieldCheck} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import {readGrant, saveGrant} from '@/lib/lookup-grants';
import u from '../../admin/users/users.module.css';
import s from './lookup.module.css';

type Match = {id: string; name: string; email: string; reference: string; plan: string};
type Details = {
  verified: {method: string; reference: string | null; expiresAt: string};
  account: {id: string; name: string; email: string; plan: string; status: string; emailVerified: boolean; mfa: boolean; createdAt: string | null; lastSignIn: string | null};
  storage: {usedBytes: number; quotaBytes: number; categories: {name: string; bytes: number}[]};
  sessions: {active: number};
  devices: {id: string; name: string; platform: string; location: string | null; lastActive: string | null; status: string}[];
  cases: {id: string; no: number; subject: string; status: string; updatedAt: string}[];
  activity: {time: string; activity: string; details: string; location: string | null}[];
  categories: string[];
};

const METHODS: [string, string][] = [
  ['email_code', 'Customer confirmed a code sent to the account email'],
  ['in_app', 'Customer confirmed details while signed in to the app'],
  ['case_process', 'Verified through the approved support process'],
];
const COLORS = ['#0866e8', '#1c9fe8', '#12ad9c', '#9aa7bc'];
const caseNo = (no: number) => `ISC-${1000 + no}`;
const STATUS_CLASS: Record<string, string> = {Open: s.pBlue, 'In Progress': s.pBlue, Waiting: s.pViolet, Escalated: s.pRed, Resolved: s.pGreen};
const bytesText = (bytes: number) => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB` : `${Math.round(bytes / 1e6)} MB`);
const stamp = (value: string | null) =>
  value ? new Date(value).toLocaleString(undefined, {month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'}) : '—';
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}) : '—');

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Flookup');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw Object.assign(new Error(result.error || 'Unable to complete the operation.'), {verificationRequired: Boolean(result.verificationRequired)});
  return result;
}

export default function UserLookupPage() {
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [term, setTerm] = useState('');
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [chosen, setChosen] = useState<Match | null>(null);
  const [grant, setGrant] = useState<{id: string; expiresAt: string} | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [method, setMethod] = useState('email_code');
  const [reference, setReference] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [formError, setFormError] = useState('');
  const [now, setNow] = useState(Date.now());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const storageRef = useRef<HTMLElement>(null);
  const sessionsRef = useRef<HTMLElement>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  useEffect(() => {
    api('summary')
      .then(summary => setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff'}));
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && setDialog(false);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const expired = grant ? new Date(grant.expiresAt).getTime() <= now : false;
  useEffect(() => {
    // Details are cleared the moment the verification lapses.
    if (expired) {
      setDetails(null);
      setGrant(null);
      notify('Verification expired. Verify the customer’s identity again to continue.');
    }
  }, [expired, notify]);

  const reset = () => {
    setChosen(null);
    setGrant(null);
    setDetails(null);
    setConfirmed(false);
    setReference('');
    setError('');
  };
  async function search(value = term) {
    const q = value.trim();
    reset();
    if (q.length < 3) {
      setMatches(null);
      return setError('Enter at least 3 characters of an email, a user ID or a case number.');
    }
    setSearching(true);
    try {
      const result = await api(`lookup?q=${encodeURIComponent(q)}`);
      setMatches(result.matches);
      if (result.matches.length === 1) void choose(result.matches[0]);
    } catch (e) {
      setMatches(null);
      setError(e instanceof Error ? e.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  }
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('q');
    if (initial) {
      setTerm(initial);
      void search(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A verification done moments ago (here or on another Staff page) is reused until it expires.
  async function choose(match: Match) {
    setChosen(match);
    setDetails(null);
    setConfirmed(false);
    const saved = readGrant(match.id);
    if (saved) {
      setGrant(saved);
      await load(match.id, saved.id);
    } else setGrant(null);
  }
  async function load(id: string, grantId: string) {
    try {
      setDetails(await api(`lookup/${encodeURIComponent(id)}?grant=${encodeURIComponent(grantId)}`));
    } catch (e) {
      setDetails(null);
      setGrant(null);
      setError(e instanceof Error ? e.message : 'Unable to load the account.');
    }
  }
  async function verify() {
    if (!chosen) return;
    setBusy(true);
    setError('');
    try {
      const result = await api('lookup/verify', 'POST', {userId: chosen.id, method, reference: reference.trim() || undefined, confirmed});
      setGrant({id: result.grant, expiresAt: result.expiresAt});
      saveGrant(chosen.id, {id: result.grant, expiresAt: result.expiresAt});
      setNow(Date.now());
      await load(chosen.id, result.grant);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verification could not be recorded.');
    } finally {
      setBusy(false);
    }
  }
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      notify(`${label} copied.`);
    } catch {
      notify(`Copy is not available in this browser.`);
    }
  }
  async function createCase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!details || !grant) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFormError('');
    try {
      const result = await api('tickets', 'POST', {
        userId: details.account.id,
        subject: String(form.get('subject') || '').trim(),
        message: String(form.get('message') || '').trim(),
        category: String(form.get('category') || ''),
        priority: String(form.get('priority') || ''),
      });
      setDialog(false);
      notify(`Case ${caseNo(result.no)} created and recorded in the audit trail.`);
      await load(details.account.id, grant.id);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to create the case.');
    } finally {
      setBusy(false);
    }
  }

  const account = details?.account;
  const minutesLeft = grant ? Math.max(0, Math.ceil((new Date(grant.expiresAt).getTime() - now) / 60000)) : 0;
  const used = details?.storage.usedBytes ?? 0;
  const quota = details?.storage.quotaBytes ?? 0;
  const percent = quota ? Math.min(100, (used / quota) * 100) : 0;

  return (
    <StaffShell active="lookup" name={me?.name || 'Support Team'} role={me?.role || 'Staff'} onBell={() => notify('No new notifications.')}>
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>User Lookup</h1>
            <p>Find an account and review support-relevant details</p>
          </div>
        </div>

        <section className={`${u.card} ${s.searchCard}`}>
          <h2>Search by email, user ID, or ticket number</h2>
          <form
            className={s.searchRow}
            onSubmit={event => {
              event.preventDefault();
              void search();
            }}>
            <label className={s.searchBox}>
              <Search size={18} />
              <input aria-label="Search by email, user ID, or ticket number" placeholder="e.g. customer@domain.com, usr_1234, or ISC-1043" value={term} onChange={event => setTerm(event.target.value)} />
            </label>
            <button className={`${u.btn} ${u.primary} ${s.go}`} disabled={searching}>
              {searching ? 'Searching…' : 'Search'}
            </button>
          </form>
          <div className={s.privacy}>
            <Info size={20} style={{flex: 'none', marginTop: 2}} />
            <span>
              <b>For customer privacy, verify the customer’s identity before accessing or discussing account details.</b>
              <small>Only view information necessary to provide support. Do not share account details outside of approved support channels.</small>
            </span>
          </div>
          {error ? (
            <div className={u.error} role="alert" style={{marginTop: 12}}>
              {error}
            </div>
          ) : null}
          {matches && !matches.length ? <div className={u.empty}>No account matches “{term.trim()}”.</div> : null}
          {matches && matches.length > 1 ? (
            <div className={s.matches} role="list">
              {matches.map(match => (
                <button key={match.id} role="listitem" className={s.match} aria-pressed={chosen?.id === match.id} onClick={() => void choose(match)}>
                  <span className={s.avatar}>{match.name.replace(/[^A-Z]/g, '')}</span>
                  <span className={s.meta}>
                    <b>{match.name}</b>
                    <span>
                      {match.email} · {match.reference} · {match.plan}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </section>

        {chosen && !details ? (
          <section className={`${u.card} ${s.verify}`} aria-label="Identity verification">
            <div className={s.who}>
              <span className={s.avatar}>{chosen.name.replace(/[^A-Z]/g, '')}</span>
              <div>
                <b style={{fontSize: 18}}>{chosen.name}</b>
                <div className={s.muted}>
                  {chosen.email} · {chosen.reference}
                </div>
              </div>
            </div>
            <h2>
              <Lock size={16} style={{verticalAlign: '-2px'}} /> Verify identity to view account details
            </h2>
            <label>
              How did you verify the customer?
              <select className={s.control} value={method} onChange={event => setMethod(event.target.value)}>
                {METHODS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Case or reference (optional)
              <input className={s.control} value={reference} maxLength={80} onChange={event => setReference(event.target.value)} placeholder="e.g. ISC-1043" />
            </label>
            <label className={s.check}>
              <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
              <span>I have verified this customer’s identity and have a support reason to view their account. This is recorded in the audit trail.</span>
            </label>
            <div>
              <button className={`${u.btn} ${u.primary}`} disabled={!confirmed || busy} onClick={() => void verify()}>
                {busy ? 'Recording…' : 'Verify and view details'}
              </button>
              <span className={s.note} style={{marginLeft: 12}}>
                Access lasts 15 minutes.
              </span>
            </div>
          </section>
        ) : null}

        {details && account ? (
          <>
            <section className={`${u.card} ${s.profile}`} aria-label="Account">
              <div className={s.who}>
                <span className={`${s.avatar} ${s.avatarBig}`}>{account.name.replace(/[^A-Z]/g, '')}</span>
                <div style={{minWidth: 0}}>
                  <div>
                    <h2>{account.name}</h2>
                    <span className={s.badge} title={`${details.verified.method}${details.verified.reference ? ` · ${details.verified.reference}` : ''}`}>
                      <CircleCheck size={14} /> Identity Verified
                    </span>
                  </div>
                  <div className={s.copyLine}>
                    {account.email}
                    <button className={s.iconBtn} aria-label="Copy masked email" onClick={() => void copy(account.email, 'Email')}>
                      <Copy size={15} />
                    </button>
                  </div>
                  <div className={s.copyLine}>
                    <span className={s.label}>Account ID:</span> {account.id}
                    <button className={s.iconBtn} aria-label="Copy account ID" onClick={() => void copy(account.id, 'Account ID')}>
                      <Copy size={15} />
                    </button>
                  </div>
                  <div className={s.note}>Verification expires in {minutesLeft} min</div>
                </div>
              </div>
              <div className={s.facts}>
                <span>Plan</span>
                <b>
                  <Layers size={17} color="#2a5db8" /> {account.plan}
                </b>
                <span>Account Status</span>
                <b>
                  <i className={s.dot} style={{background: account.status === 'Active' ? '#12ad6a' : '#e94b50'}} />
                  {account.status}
                </b>
                <span>Email</span>
                <b>
                  <MapPin size={17} color="#2a5db8" /> {account.emailVerified ? 'Verified' : 'Not verified'}
                </b>
              </div>
              <div className={s.facts}>
                <span>Created</span>
                <b>
                  <CalendarDays size={17} color="#2a5db8" /> {day(account.createdAt)}
                </b>
                <span>MFA</span>
                <b>
                  <ShieldCheck size={17} color="#2a5db8" /> {account.mfa ? 'Enabled' : 'Not enabled'}
                </b>
                <span>Last Sign In</span>
                <b>
                  <Clock size={17} color="#2a5db8" /> {stamp(account.lastSignIn)}
                </b>
              </div>
            </section>

            <div className={s.actions}>
              <div>
                <button className={`${u.btn} ${u.primary}`} onClick={() => { setFormError(''); setDialog(true); }}>
                  <Plus size={17} /> Open Customer Case
                </button>
                <small>Creates a new support case for this user</small>
              </div>
              <div>
                <button className={`${u.btn} ${s.outline}`} onClick={() => storageRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'})}>
                  <Database size={17} /> View Storage
                </button>
                <small>
                  <Lock size={12} /> Staff • View only
                </small>
              </div>
              <div>
                <button className={`${u.btn} ${s.outline}`} onClick={() => sessionsRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'})}>
                  <Monitor size={17} /> Review Sessions
                </button>
                <small>
                  <Lock size={12} /> Staff • View only
                </small>
              </div>
            </div>

            <div className={s.grid}>
              <section ref={storageRef} className={`${u.card} ${s.panel}`} aria-label="Storage summary">
                <div className={s.panelHead}>
                  <Database size={22} />
                  <h3>Storage Summary</h3>
                </div>
                <div className={s.bar} role="img" aria-label={`${percent.toFixed(0)} percent used`}>
                  {details.storage.categories.map((category, index) => (
                    <i key={category.name} style={{width: `${quota ? (category.bytes / quota) * 100 : 0}%`, background: COLORS[index]}} />
                  ))}
                </div>
                <div className={s.usage}>
                  <span>
                    {bytesText(used)} of {bytesText(quota)} used
                  </span>
                  <span className={s.muted}>{percent < 1 && used > 0 ? '<1' : percent.toFixed(0)}%</span>
                </div>
                <div className={s.legend}>
                  {details.storage.categories.map((category, index) => (
                    <div key={category.name}>
                      <span>
                        <i className={s.dot} style={{background: COLORS[index]}} />
                        {category.name}
                      </span>
                      <small>{bytesText(category.bytes)}</small>
                    </div>
                  ))}
                </div>
              </section>

              <section ref={sessionsRef} className={`${u.card} ${s.panel}`} aria-label="Active devices and sessions">
                <div className={s.panelHead}>
                  <Monitor size={22} />
                  <h3>Active Devices and Sessions</h3>
                </div>
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th>Device / App</th>
                        <th>Platform</th>
                        <th>Location (Approx.)</th>
                        <th>Last Active</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.devices.map(device => (
                        <tr key={device.id}>
                          <td>{device.name}</td>
                          <td>{device.platform}</td>
                          <td>{device.location ?? <span className={s.muted}>Not shared</span>}</td>
                          <td>{stamp(device.lastActive)}</td>
                          <td>
                            <span className={`${s.pill} ${device.status === 'Active' ? s.pGreen : device.status === 'Inactive' ? s.pGray : s.pAmber}`}>{device.status}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!details.devices.length ? <div className={u.empty}>No registered devices.</div> : null}
                </div>
                <p className={s.note}>
                  {details.sessions.active} active session{details.sessions.active === 1 ? '' : 's'}
                </p>
              </section>

              <section className={`${u.card} ${s.panel}`} aria-label="Recent support cases">
                <div className={s.panelHead}>
                  <LifeBuoy size={22} />
                  <h3>Recent Support Cases</h3>
                  <a className={s.linkRow} href={`/staff/queue?q=${encodeURIComponent(details.cases[0] ? caseNo(details.cases[0].no) : '')}`}>
                    View All Cases
                  </a>
                </div>
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th>Case #</th>
                        <th>Subject</th>
                        <th>Status</th>
                        <th>Updated</th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.cases.map(item => (
                        <tr key={item.id}>
                          <td>
                            <a className={s.linkRow} href={`/staff/queue?q=${caseNo(item.no)}`}>
                              {caseNo(item.no)}
                            </a>
                          </td>
                          <td>{item.subject}</td>
                          <td>
                            <span className={`${s.pill} ${STATUS_CLASS[item.status] ?? s.pGray}`}>{item.status}</span>
                          </td>
                          <td>{day(item.updatedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!details.cases.length ? <div className={u.empty}>No support cases for this account.</div> : null}
                </div>
              </section>

              <section className={`${u.card} ${s.panel}`} aria-label="Recent account activity">
                <div className={s.panelHead}>
                  <Activity size={22} />
                  <h3>Recent Account Activity</h3>
                </div>
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th>Date &amp; Time</th>
                        <th>Activity</th>
                        <th>Details</th>
                        <th>Location (Approx.)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.activity.map((item, index) => (
                        <tr key={`${item.time}-${index}`}>
                          <td>{stamp(item.time)}</td>
                          <td>{item.activity}</td>
                          <td>{item.details}</td>
                          <td>{item.location ?? <span className={s.muted}>—</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!details.activity.length ? <div className={u.empty}>No recent activity.</div> : null}
                </div>
                <p className={s.note}>File names and contents are never shown to support staff.</p>
              </section>
            </div>
          </>
        ) : null}
      </div>

      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog && details ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(false)}>
          <div className={u.dialog} style={{width: 'min(540px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            <form onSubmit={event => void createCase(event)}>
              <h2 id="dialog-title">Open customer case</h2>
              <p>
                For {details.account.name} · {details.account.email}
              </p>
              <label>
                Subject
                <input className={u.field} name="subject" maxLength={160} autoFocus />
              </label>
              <div className={s.twoCols}>
                <label>
                  Category
                  <select className={u.field} name="category">
                    {details.categories.map(value => (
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
                <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(false)}>
                  Cancel
                </button>
                <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                  {busy ? 'Creating…' : 'Create case'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </StaffShell>
  );
}
