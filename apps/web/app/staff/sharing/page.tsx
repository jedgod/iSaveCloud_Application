'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {Check, Filter, Info, Link2, RotateCcw, Search, ShieldCheck, TriangleAlert, Users} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import {readGrant, saveGrant} from '@/lib/lookup-grants';
import u from '../../admin/users/users.module.css';
import s from './sharing.module.css';

type Eligible = {revoke: boolean; permissions: boolean; restore: boolean};
type Share = {
  kind: 'share';
  id: string;
  ref: string;
  customer: string;
  userId: string;
  file: string;
  scope: string;
  expiry: string | null;
  linkStatus: 'Active' | 'Expired' | 'Revoked';
  fileStatus: string;
  scan: string;
  lastActivity: string;
  downloads: boolean;
  issue: boolean;
  review: boolean;
  pending: string | null;
  eligible: Eligible;
  targetFileId: string | null;
};
type Deleted = {kind: 'file'; id: string; ref: string; customer: string; userId: string; file: string; sizeBytes: number; deletedAt: string; daysLeft: number; eligible: Eligible; pending: string | null};
type Activity = {id: string; code: string; at: string; ref: string; customer: string; action: string; file: string; requestedBy: string; ownerId: string; completedBy: string | null; status: string; pending: boolean};
type Overview = {
  retentionDays: number;
  kpis: {cases: number; linkIssues: number; recovery: number; securityReview: number};
  shares: Share[];
  deleted: Deleted[];
  permissionReview: Share[];
  activity: Activity[];
  me: string;
  admin: boolean;
};
type Row = Share | Deleted;
type Tab = 'links' | 'recovery' | 'permissions';
type ActionKey = 'revoke_link' | 'restore_file' | 'change_permissions';
type Dialog = {kind: 'action'; action: ActionKey} | {kind: 'verify'} | null;

const METHODS: [string, string][] = [
  ['email_code', 'Customer confirmed a code sent to the account email'],
  ['in_app', 'Customer confirmed details while signed in to the app'],
  ['case_process', 'Verified through the approved support process'],
];
const ACTIONS: {key: ActionKey; title: string; text: string; icon: typeof Link2; tone: string; eligibleKey: keyof Eligible; need: string}[] = [
  {key: 'revoke_link', title: 'Revoke Link', text: 'Disable shared link access', icon: Link2, tone: '#fde4e5', eligibleKey: 'revoke', need: 'Select an active shared link'},
  {key: 'restore_file', title: 'Restore File', text: 'Recover deleted file (if eligible)', icon: RotateCcw, tone: '#dcf5ea', eligibleKey: 'restore', need: 'Select a deleted file within the retention period'},
  {key: 'change_permissions', title: 'Change Permissions', text: 'Update link scope or access list', icon: Users, tone: '#e3efff', eligibleKey: 'permissions', need: 'Select an active shared link'},
];
const stamp = (value: string | null) => (value ? new Date(value).toLocaleString(undefined, {month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'}) : '—');
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}) : 'No expiry');
const sizeText = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Fsharing');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}

export default function SharingRecoveryPage() {
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState<Tab>('links');
  const [query, setQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [scope, setScope] = useState('');
  const [fileStatus, setFileStatus] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [grant, setGrant] = useState<{id: string; expiresAt: string} | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [now, setNow] = useState(Date.now());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  const load = useCallback(async () => {
    try {
      setData(await api('sharing-assist'));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load sharing cases.');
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
    const key = (event: KeyboardEvent) => event.key === 'Escape' && (setDialog(null), setFilterOpen(false));
    document.addEventListener('keydown', key);
    return () => {
      clearInterval(timer);
      document.removeEventListener('keydown', key);
    };
  }, []);

  const rows: Row[] = !data ? [] : tab === 'links' ? data.shares : tab === 'recovery' ? data.deleted : data.permissionReview;
  const needle = query.trim().toLowerCase();
  const shown = rows.filter(row => {
    if (needle && !`${row.ref} ${row.file} ${row.customer}`.toLowerCase().includes(needle)) return false;
    if (row.kind === 'share') {
      if (scope && row.scope !== scope) return false;
      if (fileStatus && row.fileStatus !== fileStatus) return false;
    }
    return true;
  });
  const current = rows.find(row => `${row.kind}:${row.id}` === selected) ?? null;

  // Pick up a verification done earlier for the same customer.
  useEffect(() => {
    setConsent(false);
    setGrant(current ? readGrant(current.userId) : null);
  }, [current?.id, current?.userId]); // eslint-disable-line react-hooks/exhaustive-deps
  const verified = grant ? new Date(grant.expiresAt).getTime() > now : false;
  const eligibleAny = current ? current.eligible.revoke || current.eligible.restore || current.eligible.permissions : false;

  async function verify(method: string, confirmed: boolean) {
    if (!current) return;
    setBusy(true);
    setFormError('');
    try {
      const result = await api('lookup/verify', 'POST', {userId: current.userId, method, confirmed});
      const next = {id: result.grant, expiresAt: result.expiresAt};
      saveGrant(current.userId, next);
      setGrant(next);
      setNow(Date.now());
      setDialog(null);
      notify('Identity verification recorded. It is valid for 15 minutes.');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Verification could not be recorded.');
    } finally {
      setBusy(false);
    }
  }
  async function submitAction(action: ActionKey, reason: string, options?: {expiresInDays: number; disableDownload: boolean}) {
    if (!current || !grant) return;
    setBusy(true);
    setFormError('');
    try {
      const targetId = action === 'restore_file' && current.kind === 'share' ? current.targetFileId : current.id;
      await api('sharing-actions', 'POST', {action, targetId, grant: grant.id, consent, reason, options});
      setDialog(null);
      notify('Request sent for supervisor review. Nothing changes until it is approved.');
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to submit the request.');
    } finally {
      setBusy(false);
    }
  }
  async function decide(item: Activity, decision: 'APPROVED' | 'REJECTED') {
    try {
      await api(`records/${encodeURIComponent(item.id)}/decision`, 'POST', {decision});
      notify(decision === 'APPROVED' ? 'Request approved and applied. It is recorded in the audit trail.' : 'Request rejected.');
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to record the decision.');
    }
  }
  function openAction(action: ActionKey, eligibleKey: keyof Eligible, need: string) {
    if (!current) return notify('Select a case first.');
    if (!consent) return notify('Record the customer’s consent first.');
    if (!verified) return notify('Verify the customer’s identity first.');
    if (current.pending) return notify('A request for this item is already awaiting review.');
    if (!current.eligible[eligibleKey]) return notify(need);
    setFormError('');
    setDialog({kind: 'action', action});
  }

  const k = data?.kpis;
  const step3 = !current ? 'todo' : !consent || !verified ? 'todo' : eligibleAny ? 'done' : 'doing';
  const pendingKind = current?.pending ?? null;

  return (
    <StaffShell active="sharing" name={me?.name || 'Support Team'} role={me?.role || 'Staff'} alerts={k?.recovery ?? 0} onBell={() => notify(k?.recovery ? `${k.recovery} recovery request${k.recovery === 1 ? ' is' : 's are'} pending review.` : 'No new notifications.')}>
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Sharing &amp; Recovery</h1>
            <p>Assist with shared links, permissions, and deleted file recovery</p>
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
              <Link2 size={26} />
            </span>
            <div>
              <span>Sharing Cases</span>
              <b>{k?.cases ?? '—'}</b>
              <small>Open and in progress</small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#fde4e5', color: '#c63a3f'}}>
              <TriangleAlert size={26} />
            </span>
            <div>
              <span>Link Issues</span>
              <b>{k?.linkIssues ?? '—'}</b>
              <small>Broken, expired, or revoked</small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#dcf5ea', color: '#0a8a62'}}>
              <RotateCcw size={26} />
            </span>
            <div>
              <span>Recovery Requests</span>
              <b>{k?.recovery ?? '—'}</b>
              <small>Pending review</small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}>
              <ShieldCheck size={26} />
            </span>
            <div>
              <span>Security Review</span>
              <b>{k?.securityReview ?? '—'}</b>
              <small>Public links needing a closer look</small>
            </div>
          </div>
        </div>

        <div className={s.layout}>
          <section className={`${u.card} ${s.panel}`} aria-label="Cases">
            <div className={s.tabs} role="tablist">
              {(
                [
                  ['links', 'Shared Link Help'],
                  ['recovery', 'File Recovery'],
                  ['permissions', 'Permission Review'],
                ] as [Tab, string][]
              ).map(([key, label]) => (
                <button key={key} role="tab" aria-selected={tab === key} className={s.tab} onClick={() => { setTab(key); setSelected(null); }}>
                  {label}
                </button>
              ))}
            </div>
            <div className={s.casesHead}>
              <div>
                <h2>{tab === 'recovery' ? 'Deleted Files' : tab === 'permissions' ? 'Links to Review' : 'Customer Sharing Cases'}</h2>
                <p>{tab === 'recovery' ? `Files can be restored within ${data?.retentionDays ?? 30} days of deletion` : tab === 'permissions' ? 'Public links with no expiry or an unscanned file' : 'Recent shared link and access requests'}</p>
              </div>
              <label className={s.searchBox}>
                <Search size={15} />
                <input aria-label="Search cases" placeholder="Search cases or files…" value={query} onChange={event => setQuery(event.target.value)} />
              </label>
              {tab !== 'recovery' ? (
                <div className={s.filterWrap}>
                  <button className={u.btn} aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}>
                    <Filter size={15} /> Filters{scope || fileStatus ? ' •' : ''}
                  </button>
                  {filterOpen ? (
                    <div className={s.filterPanel}>
                      <label>
                        Link scope
                        <select className={s.control} value={scope} onChange={event => setScope(event.target.value)}>
                          <option value="">All</option>
                          <option>Anyone (link)</option>
                          <option>Specific people</option>
                        </select>
                      </label>
                      <label>
                        File status
                        <select className={s.control} value={fileStatus} onChange={event => setFileStatus(event.target.value)}>
                          <option value="">All</option>
                          <option>Available</option>
                          <option>Quarantined</option>
                          <option>Deleted</option>
                        </select>
                      </label>
                      <button className={u.link} onClick={() => { setScope(''); setFileStatus(''); }}>
                        Clear filters
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead>
                  {tab === 'recovery' ? (
                    <tr>
                      <th>Ref</th>
                      <th>Customer (Masked)</th>
                      <th>File</th>
                      <th>Size</th>
                      <th>Deleted</th>
                      <th>Days Left</th>
                      <th>Status</th>
                    </tr>
                  ) : (
                    <tr>
                      <th>Case #</th>
                      <th>Customer (Masked)</th>
                      <th>File / Link</th>
                      <th>Link Scope</th>
                      <th>Expiry</th>
                      <th>File Status</th>
                      <th>Scan Status</th>
                      <th>Last Activity</th>
                    </tr>
                  )}
                </thead>
                <tbody>
                  {shown.map(row => (
                    <tr key={`${row.kind}:${row.id}`} aria-selected={`${row.kind}:${row.id}` === selected} onClick={() => setSelected(`${row.kind}:${row.id}`)}>
                      <td className={s.link}>{row.ref}</td>
                      <td>{row.customer}</td>
                      <td>{row.file}</td>
                      {row.kind === 'file' ? (
                        <>
                          <td>{sizeText(row.sizeBytes)}</td>
                          <td>{stamp(row.deletedAt)}</td>
                          <td>{row.daysLeft}</td>
                          <td>
                            <span className={`${s.pill} ${row.pending ? s.pAmber : row.eligible.restore ? s.pGreen : s.pGray}`}>{row.pending ? 'In review' : row.eligible.restore ? 'Eligible' : 'Past retention'}</span>
                          </td>
                        </>
                      ) : (
                        <>
                          <td>{row.scope}</td>
                          <td>
                            {row.linkStatus === 'Active' ? (
                              day(row.expiry)
                            ) : (
                              <span className={`${s.pill} ${s.pRed}`}>{row.linkStatus}</span>
                            )}
                          </td>
                          <td>
                            <span className={`${s.pill} ${row.fileStatus === 'Available' ? s.pGreen : row.fileStatus === 'Deleted' ? s.pRed : row.fileStatus === 'Quarantined' ? s.pAmber : s.pGray}`}>{row.fileStatus}</span>
                          </td>
                          <td>
                            <span className={`${s.pill} ${row.scan === 'Clean' ? s.pGreen : row.scan === 'Flagged' ? s.pRed : s.pGray}`}>{row.scan}</span>
                          </td>
                          <td>{stamp(row.lastActivity)}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {data && !shown.length ? <div className={u.empty}>No items match.</div> : null}
              {!data ? <div className={u.empty}>Loading…</div> : null}
            </div>
            <p className={s.note}>File names are partly hidden. Staff cannot open file contents.</p>
          </section>

          <aside className={`${u.card} ${s.pad} ${s.side}`} aria-label="Guided workflow">
            <h2>Guided Workflow</h2>
            <p className={s.sub}>Follow required steps for link troubleshooting or file recovery</p>
            <label style={{display: 'grid', gap: 5, fontSize: 12}}>
              Select a customer case
              <select className={s.control} value={selected ?? ''} onChange={event => setSelected(event.target.value || null)}>
                <option value="">{rows.length ? 'Choose a case…' : 'No cases in this tab'}</option>
                {rows.map(row => (
                  <option key={`${row.kind}:${row.id}`} value={`${row.kind}:${row.id}`}>
                    {row.ref} – {row.customer}
                  </option>
                ))}
              </select>
            </label>
            <div className={s.steps}>
              <div className={s.step}>
                <span className={`${s.stepNo} ${consent ? s.done : current ? s.doing : s.todo}`}>{consent ? <Check size={16} /> : 1}</span>
                <span className={s.stepBody}>
                  <b>Customer Consent</b>
                  <small>Confirm the customer asked for this and agreed</small>
                  <label>
                    <input type="checkbox" checked={consent} disabled={!current} onChange={event => setConsent(event.target.checked)} /> Consent obtained
                  </label>
                </span>
                <span className={`${s.pill} ${consent ? s.pGreen : s.pGray}`}>{consent ? 'Completed' : 'Pending'}</span>
              </div>
              <div className={s.step}>
                <span className={`${s.stepNo} ${verified ? s.done : current ? s.doing : s.todo}`}>{verified ? <Check size={16} /> : 2}</span>
                <span className={s.stepBody}>
                  <b>Identity Verification</b>
                  <small>Validated using the approved verification process</small>
                  {current && !verified ? (
                    <button className={s.smallBtn} style={{marginTop: 4}} onClick={() => { setFormError(''); setDialog({kind: 'verify'}); }}>
                      Verify identity
                    </button>
                  ) : null}
                </span>
                <span className={`${s.pill} ${verified ? s.pGreen : s.pGray}`}>{verified ? 'Completed' : 'Pending'}</span>
              </div>
              <div className={s.step}>
                <span className={`${s.stepNo} ${s[step3]}`}>{step3 === 'done' ? <Check size={16} /> : 3}</span>
                <span className={s.stepBody}>
                  <b>Check Eligibility</b>
                  <small>{current && consent && verified && !eligibleAny ? 'Nothing can be changed on this item.' : 'Verify file or link eligibility for recovery or changes'}</small>
                </span>
                <span className={`${s.pill} ${step3 === 'done' ? s.pGreen : step3 === 'doing' ? s.pRed : s.pGray}`}>{step3 === 'done' ? 'Eligible' : step3 === 'doing' ? 'Not eligible' : 'Pending'}</span>
              </div>
              <div className={s.step}>
                <span className={`${s.stepNo} ${pendingKind ? s.doing : s.todo}`}>4</span>
                <span className={s.stepBody}>
                  <b>Supervisor Approval</b>
                  <small>Required for recovery, revocation, or permission changes</small>
                </span>
                <span className={`${s.pill} ${pendingKind ? s.pAmber : s.pGray}`}>{pendingKind ? 'In review' : 'Pending'}</span>
              </div>
            </div>

            <div className={s.actionsHead}>
              <h3>Available Actions (Review Required)</h3>
              <Info size={15} color="#2a5db8" />
            </div>
            <p className={s.sub} style={{margin: '2px 0 0'}}>All actions require supervisor approval and are logged for audit.</p>
            {ACTIONS.map(action => {
              const Icon = action.icon;
              const usable = Boolean(current?.eligible[action.eligibleKey]);
              return (
                <button key={action.key} className={s.actionRow} aria-disabled={!usable} title={usable ? undefined : action.need} onClick={() => openAction(action.key, action.eligibleKey, action.need)}>
                  <span className={s.actionIcon} style={{background: action.tone}}>
                    <Icon size={20} />
                  </span>
                  <span>
                    <b>{action.title}</b>
                    <small>{action.text}</small>
                  </span>
                  <span className={`${s.pill} ${s.pRed}`}>Review Required</span>
                </button>
              );
            })}
          </aside>
        </div>

        <section className={`${u.card} ${s.panel}`} aria-label="Recent recovery activity">
          <div className={s.casesHead}>
            <div>
              <h2>Recent Recovery Activity</h2>
              <p>Requested and reviewed recovery and sharing actions</p>
            </div>
          </div>
          <div className={s.tableWrap}>
            <table className={s.table} style={{minWidth: 980}}>
              <thead>
                <tr>
                  <th>Date &amp; Time</th>
                  <th>Case #</th>
                  <th>Customer (Masked)</th>
                  <th>Action Taken</th>
                  <th>File / Link</th>
                  <th>Approval</th>
                  <th>Completed By</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(data?.activity ?? []).slice(0, 10).map(item => (
                  <tr key={item.id}>
                    <td>{stamp(item.at)}</td>
                    <td className={s.link}>{item.ref}</td>
                    <td>{item.customer}</td>
                    <td>{item.action}</td>
                    <td>{item.file}</td>
                    <td>{item.code}</td>
                    <td>{item.completedBy ?? <span className={s.muted}>—</span>}</td>
                    <td>
                      <span className={`${s.pill} ${item.status === 'Completed' ? s.pGreen : item.status === 'Rejected' ? s.pRed : s.pBlue}`}>{item.status}</span>
                    </td>
                    <td>
                      {item.pending && data?.admin ? (
                        <>
                          <button className={s.smallBtn} disabled={item.ownerId === data.me} title={item.ownerId === data.me ? 'Another administrator must review your request' : undefined} onClick={() => void decide(item, 'APPROVED')}>
                            Approve
                          </button>{' '}
                          <button className={s.smallBtn} disabled={item.ownerId === data.me} onClick={() => void decide(item, 'REJECTED')}>
                            Reject
                          </button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && !data.activity.length ? <div className={u.empty}>No recovery or sharing actions yet.</div> : null}
          </div>
          {!data?.admin ? <p className={s.note}>Only administrators can approve or reject requests.</p> : null}
        </section>
      </div>

      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(520px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'verify' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void verify(String(form.get('method')), form.get('confirmed') === 'on');
                }}>
                <h2 id="dialog-title">Verify customer identity</h2>
                <p>
                  For {current?.customer}. This is recorded in the audit trail and lasts 15 minutes.
                </p>
                <label>
                  How did you verify the customer?
                  <select className={u.field} name="method">
                    {METHODS.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={s.check}>
                  <input type="checkbox" name="confirmed" /> I verified this customer’s identity and have a support reason to act on their data.
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Recording…' : 'Record verification'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'action' && current ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const reason = String(form.get('reason') || '').trim();
                  if (!reason) return setFormError('Give the reason for this request.');
                  void submitAction(dialog.action, reason, dialog.action === 'change_permissions' ? {expiresInDays: Number(form.get('days')), disableDownload: form.get('download') === 'on'} : undefined);
                }}>
                <h2 id="dialog-title">{ACTIONS.find(item => item.key === dialog.action)?.title}</h2>
                <p>
                  {current.ref} · {current.customer} · {current.file}
                </p>
                {dialog.action === 'change_permissions' ? (
                  <div className={s.twoCols}>
                    <label>
                      Link should expire in
                      <select className={u.field} name="days" defaultValue="7">
                        <option value="7">7 days</option>
                        <option value="14">14 days</option>
                        <option value="30">30 days</option>
                      </select>
                    </label>
                    <label className={s.check} style={{alignSelf: 'end'}}>
                      <input type="checkbox" name="download" defaultChecked /> Turn off downloads
                    </label>
                  </div>
                ) : null}
                <label>
                  Reason
                  <textarea className={`${u.field} ${s.textarea}`} name="reason" maxLength={500} autoFocus />
                </label>
                <div className={s.notice}>
                  <Info size={16} style={{flex: 'none'}} />
                  <span>This sends a request to a supervisor. Nothing changes until another administrator approves it.</span>
                </div>
                {formError ? <div className={u.error} role="alert" style={{marginTop: 10}}>{formError}</div> : null}
                <div className={u.dialogActions} style={{marginTop: 12}}>
                  <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>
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
    </StaffShell>
  );
}
