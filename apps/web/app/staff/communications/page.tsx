'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {CalendarClock, Check, Clock, Eye, FileText, Mail, Megaphone, MessageCircle, Send, Settings, X, Ellipsis, Info} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {initials} from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../../admin/users/users.module.css';
import s from './comms.module.css';

type Message = {id: string; subject: string; body: string; channel: string; audience: string; recipients: number | null; owner: string | null; ownerId: string; status: string; delivery: string; scheduledAt: string | null; reviewNote: string | null; createdAt: string; updatedAt: string};
type Template = {id: string; name: string; channels: string[]; subject: string; body: string; updatedBy: string | null; updatedAt: string};
type Overview = {
  kpis: {drafts: number; pending: number; scheduled: number; approvedToday: number};
  queue: Message[];
  templates: Template[];
  audiences: {key: string; label: string; count: number | null}[];
  channels: string[];
  metrics: {created: number; approved: number; rejected: number; awaiting: number};
  me: string;
  admin: boolean;
};

const ICON: Record<string, typeof Mail> = {Email: Mail, 'In-App': MessageCircle, 'Status Page': Megaphone};
const REVIEW: Record<string, [string, string]> = {DRAFT: ['Draft', s.pGray], PENDING_REVIEW: ['Pending Review', s.pAmber], APPROVED: ['Approved', s.pGreen], REJECTED: ['Rejected', s.pRed]};
const DELIVERY: Record<string, [string, string]> = {NOT_SENT: ['Not Sent', s.pGray], SCHEDULED: ['Scheduled', s.pBlue], DELIVERED: ['Delivered', s.pGreen]};
const stamp = (value: string | null) => (value ? new Date(value).toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '—');

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {method, headers: body === undefined ? undefined : {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store'});
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Fcommunications');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}

export default function CommunicationsPage() {
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [view, setView] = useState('all');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [channel, setChannel] = useState('Email');
  const [audience, setAudience] = useState('all');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{kind: 'preview'; title: string; text: string} | {kind: 'templates'} | {kind: 'message'; message: Message} | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  const load = useCallback(async () => {
    try {
      setData(await api(`comms-overview?view=${view}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load communications.');
    }
  }, [view]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    api('summary')
      .then(summary => setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff Member' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff Member'}));
    const close = () => setMenu(null);
    const key = (event: KeyboardEvent) => event.key === 'Escape' && (setDialog(null), setMenu(null));
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', key);
    };
  }, []);

  const template = data?.templates.find(item => item.id === templateId);
  const audienceInfo = data?.audiences.find(item => item.key === audience);
  function pickTemplate(id: string) {
    setTemplateId(id);
    const t = data?.templates.find(item => item.id === id);
    if (!t) return;
    setSubject(t.subject);
    setBody(t.body);
    if (!t.channels.includes(channel)) {
      setChannel(t.channels[0]);
      setAudience(t.channels[0] === 'Status Page' ? 'status' : audience === 'status' ? 'all' : audience);
    }
  }
  function pickChannel(value: string) {
    setChannel(value);
    if (value === 'Status Page') setAudience('status');
    else if (audience === 'status') setAudience('all');
  }
  async function save(submit: boolean) {
    setBusy(true);
    setFormError('');
    try {
      await api('messages', 'POST', {subject, body, channel, audience, templateId: templateId || undefined, scheduledAt: when ? new Date(when).toISOString() : undefined, submit});
      notify(submit ? 'Sent to the review queue. It is not sent to customers until it is approved.' : 'Draft saved.');
      setSubject('');
      setBody('');
      setTemplateId('');
      setWhen('');
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }
  async function act(message: Message, action: string) {
    setMenu(null);
    try {
      await api(`messages/${message.id}`, 'PATCH', {action});
      notify(action === 'approve' ? 'Message approved.' : action === 'reject' ? 'Message rejected.' : action === 'submit' ? 'Sent for review.' : 'Draft deleted.');
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to update.');
    }
  }

  const k = data?.kpis;
  const allowedAudiences = (data?.audiences ?? []).filter(item => (channel === 'Status Page') === (item.key === 'status'));

  return (
    <StaffShell active="communications" name={me?.name || 'Support Team'} role={me?.role || 'Staff Member'} alerts={k?.pending ?? 0} onBell={() => notify(k?.pending ? `${k.pending} message${k.pending === 1 ? ' is' : 's are'} pending review.` : 'Nothing is waiting for review.')}>
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Customer Communications</h1>
            <p>Prepare, review, and track customer updates.</p>
          </div>
        </div>
        {error ? <div className={u.error} role="alert">{error} <button className={u.link} onClick={() => void load()}>Retry</button></div> : null}

        <div className={s.kpis}>
          {[
            ['Drafts', k?.drafts, 'Awaiting review', FileText, '#e3efff', '#0a56c2'],
            ['Pending Review', k?.pending, 'In staff or manager review', Clock, '#fff1dc', '#d98a00'],
            ['Scheduled', k?.scheduled, 'Approved and queued', CalendarClock, '#e3efff', '#0a56c2'],
            ['Approved Today', k?.approvedToday, 'Last 24 hours; sending is not connected', Send, '#dcf5ea', '#0a8a62'],
          ].map(([label, value, note, Icon, bg, fg]) => {
            const I = Icon as typeof Mail;
            return (
              <div key={String(label)} className={`${u.card} ${s.kpi}`}>
                <span className={s.kpiIcon} style={{background: String(bg), color: String(fg)}}><I size={26} /></span>
                <div><span>{String(label)}</span><b>{typeof value === 'number' ? value : '—'}</b><small>{String(note)}</small></div>
              </div>
            );
          })}
        </div>

        <div className={s.layout}>
          <div className={s.stack}>
            <section className={`${u.card} ${s.panel}`} aria-label="Communication queue">
              <div className={s.head}>
                <h2>Communication Queue</h2>
                <label className={s.muted}>View: </label>
                <select className={s.control} aria-label="Queue view" value={view} onChange={event => setView(event.target.value)}>
                  <option value="all">All Messages</option>
                  <option value="mine">My Messages</option>
                  <option value="drafts">Drafts</option>
                  <option value="review">Pending Review</option>
                </select>
              </div>
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead><tr><th>Channel</th><th>Subject / Campaign</th><th>Audience</th><th>Owner</th><th>Scheduled Time</th><th>Review Status</th><th>Delivery Status</th><th /></tr></thead>
                  <tbody>
                    {(data?.queue ?? []).map(message => {
                      const Icon = ICON[message.channel] ?? Mail;
                      const [rl, rc] = REVIEW[message.status] ?? [message.status, s.pGray];
                      const [dl, dc] = DELIVERY[message.delivery] ?? [message.delivery, s.pGray];
                      const mine = message.ownerId === data?.me;
                      return (
                        <tr key={message.id}>
                          <td><span title={message.channel}><Icon size={18} color="#2a5db8" /></span></td>
                          <td>{message.subject}</td>
                          <td>{message.audience}{message.recipients != null ? <><br /><span className={s.muted}>({message.recipients.toLocaleString()})</span></> : null}</td>
                          <td className={s.nowrap}><span className={s.avatar}>{initials(message.owner || '?')}</span>{message.owner}</td>
                          <td className={s.nowrap}>{stamp(message.scheduledAt)}</td>
                          <td><span className={`${s.pill} ${rc}`}>{rl}</span></td>
                          <td><span className={`${s.pill} ${dc}`}>{dl}</span></td>
                          <td>
                            <div className={s.menuWrap} onClick={event => event.stopPropagation()}>
                              <button className={s.iconBtn} aria-label={`Actions for ${message.subject}`} aria-expanded={menu === message.id} onClick={() => setMenu(menu === message.id ? null : message.id)}><Ellipsis size={18} /></button>
                              {menu === message.id ? (
                                <div className={s.menuList} role="menu">
                                  <button role="menuitem" onClick={() => { setMenu(null); setDialog({kind: 'message', message}); }}>View message</button>
                                  {message.status === 'DRAFT' && (mine || data?.admin) ? <button role="menuitem" onClick={() => void act(message, 'submit')}>Send for review</button> : null}
                                  {message.status === 'DRAFT' && (mine || data?.admin) ? <button role="menuitem" onClick={() => void act(message, 'delete')}>Delete draft</button> : null}
                                  {message.status === 'PENDING_REVIEW' && data?.admin && !mine ? <><button role="menuitem" onClick={() => void act(message, 'approve')}>Approve</button><button role="menuitem" onClick={() => void act(message, 'reject')}>Reject</button></> : null}
                                </div>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {data && !data.queue.length ? <div className={u.empty}>No messages yet. Create one on the right.</div> : null}
              </div>
              <p className={s.note}>Approving a message records the decision. Delivery to customers is not connected yet, so messages stay “Not Sent” until it is.</p>
            </section>

            <div className={s.row2}>
              <section className={`${u.card} ${s.panel}`} aria-label="Approved templates">
                <div className={s.head}><h2>Approved Templates</h2><button className={s.link} onClick={() => setDialog({kind: 'templates'})}>View All</button></div>
                <div className={s.tableWrap}>
                  <table className={s.table} style={{minWidth: 360}}>
                    <thead><tr><th>Template Name</th><th>Channel</th><th>Updated</th></tr></thead>
                    <tbody>
                      {(data?.templates ?? []).map(t => (
                        <tr key={t.id}><td>{t.name}</td><td className={s.nowrap}>{t.channels.map(c => { const I = ICON[c] ?? Mail; return <I key={c} size={15} color="#2a5db8" style={{marginRight: 4}} />; })}</td><td className={s.nowrap}>{stamp(t.updatedAt)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <section className={`${u.card} ${s.panel}`} aria-label="Delivery metrics">
                <div className={s.head}><h2>Message Activity</h2><span className={s.muted}>Last 7 days</span></div>
                <div className={s.metrics}>
                  {[['Created', data?.metrics.created, '#e3efff'], ['Approved', data?.metrics.approved, '#dcf5ea'], ['Awaiting review', data?.metrics.awaiting, '#fff1dc'], ['Rejected', data?.metrics.rejected, '#fde4e5']].map(([label, value, bg]) => (
                    <div key={String(label)} className={s.metric}><i style={{background: String(bg)}}><Send size={18} /></i><span><b>{value ?? '—'}</b><small>{String(label)}</small></span></div>
                  ))}
                </div>
                <p className={s.note}>Delivery, open and click rates are not available because no sending service is connected.</p>
              </section>
            </div>
          </div>

          <section className={`${u.card} ${s.panel}`} aria-label="Create message">
            <div className={s.head}><h2>Create Message</h2><button className={u.btn} onClick={() => setDialog({kind: 'templates'})}><Settings size={15} /> Manage Templates</button></div>
            <div className={s.form}>
              <label><span><span className={s.step}>1. Select Template</span> <span className={s.muted}>(Optional)</span></span>
                <span style={{display: 'flex', gap: 10}}>
                  <select className={s.control} value={templateId} onChange={event => pickTemplate(event.target.value)}>
                    <option value="">No template</option>
                    {(data?.templates ?? []).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                  <button type="button" className={s.link} disabled={!template} onClick={() => template && setDialog({kind: 'preview', title: template.subject, text: template.body})}><Eye size={15} /> Preview Template</button>
                </span>
              </label>
              <div>
                <div className={s.step} style={{marginBottom: 6}}>2. Choose Channel</div>
                <div className={s.channels}>
                  {(data?.channels ?? ['Email', 'In-App', 'Status Page']).map(c => { const I = ICON[c] ?? Mail; return <button key={c} type="button" className={s.channel} aria-pressed={channel === c} onClick={() => pickChannel(c)}><I size={16} /> {c}</button>; })}
                </div>
              </div>
              <label><span className={s.step}>3. Set Audience</span>
                <select className={s.control} value={audience} onChange={event => setAudience(event.target.value)}>
                  {allowedAudiences.map(item => <option key={item.key} value={item.key}>{item.label}{item.count != null ? ` — ${item.count.toLocaleString()} recipients` : ''}</option>)}
                </select>
              </label>
              <div className={s.step}>4. Compose Message</div>
              <label>Subject<input className={s.control} value={subject} maxLength={160} onChange={event => setSubject(event.target.value)} /></label>
              <label>Message<textarea className={s.textarea} value={body} maxLength={5000} onChange={event => setBody(event.target.value)} /></label>
              <label>Send time (optional)<input className={s.control} type="datetime-local" value={when} onChange={event => setWhen(event.target.value)} /></label>
              <div className={s.review}>
                <Info size={18} />
                <span><b>All outbound messages require review before sending.</b><small>Your message goes to the review queue for approval{audienceInfo?.count != null ? ` (${audienceInfo.count.toLocaleString()} recipients)` : ''}.</small></span>
                <button className={u.btn} disabled={busy} onClick={() => void save(false)}>Save Draft</button>
                <button className={`${u.btn} ${u.primary}`} disabled={busy} onClick={() => void save(true)}><Send size={15} /> {busy ? 'Saving…' : 'Send for Review'}</button>
              </div>
              {formError ? <div className={u.error} role="alert">{formError}</div> : null}
            </div>
          </section>
        </div>
      </div>

      {toast ? <div className={u.toast} role="status">{toast}</div> : null}
      {dialog ? (
        <div className={u.scrim} onClick={() => setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(560px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'preview' ? (<><h2 id="dialog-title">{dialog.title}</h2><p>Template preview</p><div className={s.preview}>{dialog.text}</div></>) : null}
            {dialog.kind === 'message' ? (<><h2 id="dialog-title">{dialog.message.subject}</h2><p>{dialog.message.channel} · {dialog.message.audience} · by {dialog.message.owner}</p><div className={s.preview}>{dialog.message.body}</div>{dialog.message.reviewNote ? <p>Reviewer note: {dialog.message.reviewNote}</p> : null}</>) : null}
            {dialog.kind === 'templates' ? (
              <>
                <h2 id="dialog-title">Approved templates</h2>
                <p>Select one in the composer to use it. Templates are maintained by administrators.</p>
                <div style={{display: 'grid', gap: 8, maxHeight: 340, overflowY: 'auto', marginBottom: 12}}>
                  {(data?.templates ?? []).map(t => (
                    <button key={t.id} className={u.btn} style={{height: 'auto', padding: 10, justifyContent: 'flex-start', textAlign: 'left'}} onClick={() => { pickTemplate(t.id); setDialog(null); notify(`Template “${t.name}” loaded.`); }}>
                      <span><b>{t.name}</b><br /><span className={s.muted}>{t.channels.join(', ')} · updated {stamp(t.updatedAt)}</span></span>
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            <div className={u.dialogActions}><button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>Close</button></div>
          </div>
        </div>
      ) : null}
    </StaffShell>
  );
}
