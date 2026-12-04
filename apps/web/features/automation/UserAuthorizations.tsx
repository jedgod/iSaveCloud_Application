'use client';

import {useCallback, useEffect, useMemo, useState} from 'react';
import {Check, Clock, ShieldCheck, UserPlus, Users, X} from 'lucide-react';
import {Modal, call} from './AutomationRowMenu';
import {formatWhen} from './automation-format';
import type {DeviceOption} from './workflow-types';

type Authorization = {
  id: string; kind: 'PERSONAL' | 'TRUSTED_CONTACT'; action: string; title: string; requestingWorkflow: string | null; deviceName: string | null; reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED'; verification: string; createdAt: string; expiresAt: string; decidedAt: string | null;
  decisionNote: string | null; mine: boolean; canDecide: boolean; canCancel: boolean; requesterName: string | null; approverName: string | null;
  details: {sensitiveActions?: string[]; contactName?: string; grantRequired?: boolean};
};
type HistoryRow = {id: string; action: string; outcome: string; actorRole: string | null; createdAt: string};
type Contact = {id: string; name: string; relationship: string | null; hasAccount: boolean};
type Filter = 'needs' | 'waiting' | 'history';

const FILTERS: Array<{key: Filter; label: string}> = [{key: 'needs', label: 'Needs my approval'}, {key: 'waiting', label: 'Waiting on others'}, {key: 'history', label: 'History'}];
const STATUS_STYLE: Record<Authorization['status'], string> = {
  PENDING: 'border-amber-400/40 bg-amber-500/10 text-amber-300', APPROVED: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', REJECTED: 'border-rose-400/40 bg-rose-500/10 text-rose-300',
  EXPIRED: 'border-slate-400/40 bg-slate-500/10 text-slate-300', CANCELLED: 'border-slate-400/40 bg-slate-500/10 text-slate-300',
};
const STATUS_LABEL: Record<Authorization['status'], string> = {PENDING: 'Pending approval', APPROVED: 'Approved', REJECTED: 'Rejected', EXPIRED: 'Expired', CANCELLED: 'Cancelled'};
const KIND_LABEL = {PERSONAL: 'Personal authorization', TRUSTED_CONTACT: 'Trusted-contact authorization'} as const;
const when = (value: string | null) => formatWhen(value);
const field = 'w-full rounded-lg border border-[#31516d] bg-[#04101e] px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500';

function remaining(expiresAt: string): string {
  const ms = Date.parse(expiresAt) - Date.now();
  if (ms <= 0) return 'Expired';
  const hours = Math.floor(ms / 3_600_000); const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return hours ? `Expires in ${hours} h ${minutes} min` : `Expires in ${minutes} min`;
}
const eventLabel = (action: string) => ({'authorization.requested': 'Requested', 'authorization.approved': 'Approved', 'authorization.rejected': 'Rejected', 'authorization.cancelled': 'Cancelled', 'workflow.activate': 'Workflow activated'}[action] ?? action);

/**
 * Approvals: explicit authorization for high-impact actions. A notification is never an approval: a request is only decided here,
 * by the person it is addressed to, and approving needs fresh verification that the server checks (a sign-in or MFA prompt appears when needed).
 */
export function UserAuthorizations(): React.JSX.Element {
  const [items, setItems] = useState<Authorization[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('needs');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{tone: 'ok' | 'error'; text: string} | null>(null);
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    try { setItems((await call<{authorizations: Authorization[]}>('/automation-authorizations')).authorizations); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Approvals are unavailable.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => {
    const list = items ?? [];
    return {
      needs: list.filter(item => item.canDecide),
      waiting: list.filter(item => item.status === 'PENDING' && !item.canDecide),
      history: list.filter(item => item.status !== 'PENDING'),
    };
  }, [items]);
  const shown = groups[filter];
  const selected = (items ?? []).find(item => item.id === selectedId) ?? shown[0] ?? null;

  useEffect(() => {
    setHistory(null); setNote('');
    if (!selected) return;
    let live = true;
    call<{history: HistoryRow[]}>(`/automation-authorizations/${selected.id}`).then(out => { if (live) setHistory(out.history); }).catch(() => { if (live) setHistory([]); });
    return () => { live = false; };
  }, [selected?.id, selected?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  async function decide(decision: 'approve' | 'reject') {
    if (!selected) return;
    setBusy(decision); setNotice(null);
    try {
      const out = await call<{message: string}>(`/automation-authorizations/${selected.id}/decision`, {method: 'POST', body: {decision, note: note.trim()}});
      setNotice({tone: 'ok', text: out.message});
    } catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'The decision could not be recorded.'}); }
    finally { setBusy(''); await load(); }
  }
  async function cancel() {
    if (!selected) return;
    setBusy('cancel');
    try { const out = await call<{message: string}>(`/automation-authorizations/${selected.id}/cancel`, {method: 'POST', body: {confirm: true}}); setNotice({tone: 'ok', text: out.message}); setCancelling(false); }
    catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'Could not cancel the request.'}); setCancelling(false); }
    finally { setBusy(''); await load(); }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="grid grid-cols-3 gap-2">
        {([['needs', 'Pending for you', groups.needs.length, 'text-amber-300'], ['waiting', 'Waiting on others', groups.waiting.length, 'text-sky-300'], ['history', 'Decided', groups.history.length, 'text-emerald-300']] as const).map(([key, label, count, tone]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); setSelectedId(null); }} className={`rounded-xl border bg-[#07192d] p-3 text-left hover:bg-white/5 ${filter === key ? 'border-violet-400' : 'border-[#1b3b59]'}`}>
            <p className={`text-2xl font-bold leading-none ${tone}`}>{count}</p>
            <p className="mt-1 text-xs text-slate-300">{label}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Filter approvals" className="flex flex-wrap gap-1">
          {FILTERS.map(item => <button key={item.key} type="button" aria-pressed={filter === item.key} onClick={() => { setFilter(item.key); setSelectedId(null); }} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${filter === item.key ? 'border-violet-400 bg-violet-600 text-white' : 'border-[#31516d] text-slate-300 hover:bg-white/10'}`}>{item.label}</button>)}
        </div>
        <button type="button" onClick={() => setAsking(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10"><UserPlus aria-hidden="true" className="h-4 w-4" /> Ask a trusted contact</button>
      </div>

      {notice ? <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-3 py-2 text-xs ${notice.tone === 'error' ? 'border-rose-400/40 bg-rose-500/10 text-rose-100' : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100'}`}>{notice.text}</p> : null}
      {error ? <p role="alert" className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">{error} <button type="button" onClick={() => void load()} className="ml-2 font-semibold underline">Try again</button></p> : null}

      {items === null && !error ? <p className="py-12 text-center text-sm text-slate-400">Loading approvals…</p> : (
        <div className="grid gap-2.5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <ul aria-label="Requests" className="space-y-1.5 xl:max-h-[620px] xl:overflow-y-auto">
            {shown.length === 0 ? <li className="rounded-xl border border-dashed border-white/15 px-4 py-10 text-center text-sm text-slate-300">{filter === 'needs' ? 'Nothing needs your approval.' : filter === 'waiting' ? 'You are not waiting on anyone.' : 'No decided requests yet.'}</li> : shown.map(item => (
              <li key={item.id}>
                <button type="button" aria-current={selected?.id === item.id} onClick={() => setSelectedId(item.id)} className={`flex w-full items-start gap-3 rounded-xl border bg-[#07192d] p-3 text-left hover:bg-white/5 ${selected?.id === item.id ? 'border-violet-400' : 'border-[#1b3b59]'}`}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-violet-500/15 text-violet-300">{item.kind === 'PERSONAL' ? <ShieldCheck aria-hidden="true" className="h-[18px] w-[18px]" /> : <Users aria-hidden="true" className="h-[18px] w-[18px]" />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{item.title}</span>
                    <span className="block truncate text-xs text-slate-400">{KIND_LABEL[item.kind]}{item.deviceName ? ` · ${item.deviceName}` : ''}</span>
                    <span className="mt-1 flex items-center gap-2 text-[11px] text-slate-400"><Clock aria-hidden="true" className="h-3 w-3" />{item.status === 'PENDING' ? remaining(item.expiresAt) : when(item.decidedAt ?? item.createdAt)}</span>
                  </span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[item.status]}`}>{STATUS_LABEL[item.status]}</span>
                </button>
              </li>
            ))}
          </ul>

          <section aria-label="Request details" className="rounded-xl border border-[#1b3b59] bg-[#07192d] p-4 xl:max-h-[620px] xl:overflow-y-auto">
            {!selected ? <p className="py-10 text-center text-sm text-slate-400">Select a request to review it.</p> : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold">{selected.title}</h2>
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[selected.status]}`}>{STATUS_LABEL[selected.status]}</span>
                </div>
                <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-sm">
                  <dt className="text-slate-400">Type</dt><dd>{KIND_LABEL[selected.kind]}</dd>
                  <dt className="text-slate-400">Requested action</dt><dd>{selected.action === 'ENABLE_WORKFLOW' ? 'Switch on a workflow with sensitive actions' : selected.action === 'APPROVE_EXECUTION' ? 'Let one triggered run of a workflow execute' : 'Confirm participation in a recovery process'}</dd>
                  {selected.requestingWorkflow ? <><dt className="text-slate-400">Requesting workflow</dt><dd>{selected.requestingWorkflow}</dd></> : null}
                  <dt className="text-slate-400">Affected</dt><dd>{selected.deviceName ? `Device: ${selected.deviceName}` : 'Your account'}</dd>
                  {selected.kind === 'TRUSTED_CONTACT' ? <><dt className="text-slate-400">{selected.mine ? 'Asked' : 'Requested by'}</dt><dd>{selected.mine ? selected.approverName ?? selected.details.contactName ?? 'Your trusted contact' : selected.requesterName ?? 'The account owner'}</dd></> : null}
                  <dt className="text-slate-400">Reason</dt><dd>{selected.reason}</dd>
                  {selected.details.sensitiveActions?.length ? <><dt className="text-slate-400">Sensitive actions</dt><dd>{selected.details.sensitiveActions.join(', ')}</dd></> : null}
                  <dt className="text-slate-400">Requested</dt><dd>{when(selected.createdAt)}</dd>
                  <dt className="text-slate-400">Expires</dt><dd>{when(selected.expiresAt)}{selected.status === 'PENDING' ? <span className="text-amber-300"> · {remaining(selected.expiresAt)}</span> : null}</dd>
                  <dt className="text-slate-400">Verification</dt><dd>{selected.details.grantRequired ? 'Multi-factor verification (authenticator code) within the last 5 minutes. Checked by the server, and valid for this one lock only.' : 'Recent sign-in confirmation, or your authenticator code if MFA is on. Checked by the server.'}</dd>
                  {selected.decidedAt ? <><dt className="text-slate-400">Decided</dt><dd>{when(selected.decidedAt)}{selected.decisionNote ? ` · ${selected.decisionNote}` : ''}</dd></> : null}
                </dl>

                {selected.canDecide ? (
                  <div className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-500/5 p-3">
                    <p className="text-xs text-amber-100">A notification is not an approval. Nothing happens until you approve here.</p>
                    <label className="block text-xs text-slate-300">Comment (optional)
                      <textarea className={`${field} mt-1`} rows={2} maxLength={300} value={note} onChange={event => setNote(event.target.value)} placeholder="Why you approved or rejected" />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={Boolean(busy)} onClick={() => void decide('approve')} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"><Check aria-hidden="true" className="h-4 w-4" /> {busy === 'approve' ? 'Verifying…' : 'Approve'}</button>
                      <button type="button" disabled={Boolean(busy)} onClick={() => void decide('reject')} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/60 px-4 py-1.5 text-sm font-semibold text-rose-200 hover:bg-rose-500/10 disabled:opacity-60"><X aria-hidden="true" className="h-4 w-4" /> {busy === 'reject' ? 'Rejecting…' : 'Reject'}</button>
                    </div>
                  </div>
                ) : null}
                {selected.canCancel && !selected.canDecide ? <button type="button" onClick={() => setCancelling(true)} className="rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10">Cancel request</button> : null}

                <div>
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Approval history</h3>
                  {history === null ? <p className="mt-1 text-xs text-slate-400">Loading…</p> : history.length === 0 ? <p className="mt-1 text-xs text-slate-400">No history yet.</p> : (
                    <ol className="mt-1 space-y-1 border-l border-white/10 pl-3 text-xs">
                      {history.map(row => <li key={row.id}><strong>{eventLabel(row.action)}</strong> <span className="text-slate-400">· {row.actorRole ?? 'user'} · {when(row.createdAt)}</span></li>)}
                    </ol>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {cancelling && selected ? (
        <Modal title="Cancel this request?" onClose={() => setCancelling(false)} footer={<>
          <button type="button" disabled={busy === 'cancel'} onClick={() => setCancelling(false)} className="rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10">Keep it</button>
          <button type="button" disabled={busy === 'cancel'} onClick={() => void cancel()} className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-60">{busy === 'cancel' ? 'Working…' : 'Cancel request'}</button>
        </>}><p>Nothing will change. The request stays in your history as cancelled.</p></Modal>
      ) : null}
      {asking ? <AskContact onClose={() => setAsking(false)} onDone={text => { setAsking(false); setNotice({tone: 'ok', text}); setFilter('waiting'); void load(); }} /> : null}
    </div>
  );
}

function AskContact({onClose, onDone}: {onClose: () => void; onDone: (message: string) => void}): React.JSX.Element {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [devices, setDevices] = useState<DeviceOption[] | null>(null);
  const [contactId, setContactId] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    call<{contacts: Contact[]}>('/automation-authorizations/contacts').then(out => { if (live) { setContacts(out.contacts); setContactId(out.contacts.find(item => item.hasAccount)?.id ?? ''); } }).catch(cause => { if (live) setError(cause instanceof Error ? cause.message : 'Contacts are unavailable.'); });
    call<{devices: DeviceOption[]}>('/automation-workflows/devices').then(out => { if (live) { setDevices(out.devices); setDeviceId(out.devices[0]?.id ?? ''); } }).catch(cause => { if (live) setError(cause instanceof Error ? cause.message : 'Devices are unavailable.'); });
    return () => { live = false; };
  }, []);

  async function send() {
    setBusy(true); setError('');
    try { const out = await call<{message: string}>('/automation-authorizations/contact-requests', {method: 'POST', body: {trustedContactId: contactId, deviceId, reason}}); onDone(out.message); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The request could not be sent.'); setBusy(false); }
  }
  const ready = Boolean(contactId && deviceId && reason.trim().length >= 5);

  return (
    <Modal title="Ask a trusted contact" onClose={onClose} footer={<>
      <button type="button" disabled={busy} onClick={onClose} className="rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10">Cancel</button>
      <button type="button" disabled={busy || !ready} onClick={() => void send()} className="rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50">{busy ? 'Sending…' : 'Send request'}</button>
    </>}>
      <p className="text-xs text-slate-300">Use this when a recovery process needs a trusted contact to confirm their part. They must have a verified iSaveCloud account and approve it themselves.</p>
      {contacts === null || devices === null ? <p className="text-xs text-slate-400">Loading…</p> : (
        <>
          <label className="block text-xs text-slate-300">Trusted contact
            <select className={`${field} mt-1`} value={contactId} onChange={event => setContactId(event.target.value)}>
              <option value="" disabled>Choose a contact</option>
              {contacts.map(item => <option key={item.id} value={item.id} disabled={!item.hasAccount}>{item.name}{item.relationship ? ` (${item.relationship})` : ''}{item.hasAccount ? '' : ' · no verified account'}</option>)}
            </select>
          </label>
          {contacts.length === 0 ? <p className="text-xs text-amber-300">You have no trusted contacts yet. Add them in Lost / Stolen first.</p> : null}
          <label className="block text-xs text-slate-300">Device
            <select className={`${field} mt-1`} value={deviceId} onChange={event => setDeviceId(event.target.value)}>
              <option value="" disabled>Choose a device</option>
              {devices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block text-xs text-slate-300">Reason
            <textarea className={`${field} mt-1`} rows={3} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} placeholder="For example: My phone was stolen. Please confirm you can help with recovery." />
          </label>
          <p className="text-[11px] text-slate-400">The request expires in 24 hours. Their approval is recorded for the recovery process; it does not unlock or change anything by itself.</p>
        </>
      )}
      {error ? <p role="alert" className="rounded-lg border border-rose-400/40 bg-rose-500/10 p-2 text-xs text-rose-200">{error}</p> : null}
    </Modal>
  );
}
