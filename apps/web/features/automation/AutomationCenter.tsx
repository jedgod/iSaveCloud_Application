'use client';

import Link from 'next/link';
import {useCallback, useEffect, useState} from 'react';
import {AppShell} from '@/components/app-shell';

type Workflow = {id: string; name: string; description: string | null; triggerType: string; actions: Array<{type: string}>; enabled: boolean; requiresApproval: boolean; updatedAt: string};
type Run = {id: string; workflowId: string; workflowName: string; status: string; requestedBy: string; approvedBy: string | null; createdAt: string};
type EventRow = {id: string; type: string; source: string; actorId: string | null; targetId: string | null; time: string; outboxStatus?: string};
type Data = {workflows: Workflow[]; runs: Run[]; events: EventRow[]};
type Tab = 'overview' | 'workflows' | 'approvals' | 'events';
const triggers = ['USER_CREATED','USER_INVITED','USER_ROLE_CHANGED','USER_SUSPENDED','USER_ACCESS_RESTORED','USER_TEAM_CHANGED','STAFF_ASSIGNED','SECURITY_ALERT','BACKUP_FAILED','DEVICE_REPORTED_STOLEN','SUPPORT_TICKET_OPENED'];
const actions = ['CREATE_SECURITY_CASE','NOTIFY_USER','NOTIFY_STAFF','REQUEST_BACKUP','CREATE_AUDIT_REPORT','REVOKE_SESSION'];
const card = 'rounded-xl border border-[#1b3b59] bg-[#07192d] p-4';
const button = 'inline-flex items-center justify-center rounded-lg border border-[#31516d] px-3 py-2 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/admin/workspace/${path}`, {method, cache: 'no-store', credentials: 'same-origin', headers: body ? {'Content-Type':'application/json'} : undefined, body: body ? JSON.stringify(body) : undefined});
  if (response.status === 401) { window.location.assign(`/login?redirectTo=${encodeURIComponent(window.location.pathname)}`); throw new Error('Sign in to continue.'); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result as T;
}

export default function AutomationCenter(): React.JSX.Element {
  const [data, setData] = useState<Data>({workflows: [], runs: [], events: []});
  const [tab, setTab] = useState<Tab>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerType, setTriggerType] = useState('USER_ROLE_CHANGED');
  const [actionType, setActionType] = useState('CREATE_AUDIT_REPORT');
  const [requiresApproval, setRequiresApproval] = useState(true);
  const [me, setMe] = useState('');
  useEffect(() => {
    let active = true;
    fetch('/api/operations/summary', {cache: 'no-store'})
      .then(async response => response.ok ? response.json() : null)
      .then(body => { if (active) setMe(String(body?.user?.id || '')); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const refresh = useCallback(() => setReload(value => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    Promise.all([
      request<{workflows: Workflow[]}>('workflows'),
      request<{runs: Run[]}>('runs?limit=100'),
      request<{events: EventRow[]}>('events?limit=100'),
    ]).then(([workflows, runs, events]) => {
      if (!controller.signal.aborted) setData({workflows: workflows.workflows, runs: runs.runs, events: events.events});
    }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Workflow data could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  async function createWorkflow(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      await request('workflows', 'POST', {name, description, triggerType, actions: [{type: actionType}], requiresApproval});
      setName(''); setDescription(''); setNotice('Workflow saved disabled. A Super Admin must activate it.'); setTab('workflows'); refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Workflow could not be saved.'); }
    finally { setBusy(false); }
  }
  async function setEnabled(workflow: Workflow, enabled: boolean) {
    setBusy(true); setError(''); setNotice('');
    try { await request(`workflows/${encodeURIComponent(workflow.id)}`, 'PATCH', {enabled}); setNotice(enabled ? 'Workflow activated.' : 'Workflow deactivated.'); refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Workflow could not be updated.'); }
    finally { setBusy(false); }
  }
  async function run(workflow: Workflow) {
    setBusy(true); setError(''); setNotice('');
    try { const result = await request<{status: string}>(`workflows/${encodeURIComponent(workflow.id)}/run`, 'POST', {}); setNotice(result.status === 'PENDING_APPROVAL' ? 'Run request added to Pending Approvals.' : 'Run request queued for the execution worker.'); setTab(result.status === 'PENDING_APPROVAL' ? 'approvals' : 'events'); refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Run could not be requested.'); }
    finally { setBusy(false); }
  }
  async function decide(item: Run, decision: 'APPROVE' | 'REJECT') {
    setBusy(true); setError(''); setNotice('');
    try { await request(`runs/${encodeURIComponent(item.id)}/decision`, 'POST', {decision}); setNotice(decision === 'APPROVE' ? 'Approval recorded and queued.' : 'Workflow request rejected.'); refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The decision could not be recorded.'); }
    finally { setBusy(false); }
  }

  const pending = data.runs.filter(item => item.status === 'PENDING_APPROVAL');
  const active = data.workflows.filter(item => item.enabled).length;
  const content = (
    <main className="mx-auto flex w-full max-w-[1500px] flex-col gap-4 p-4 text-white xl:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs font-semibold uppercase tracking-[.16em] text-violet-300">Admin workspace</p><h1 className="mt-1 text-2xl font-bold">Workflow &amp; Automation</h1><p className="mt-1 max-w-3xl text-sm text-slate-300">Connect account and staff events to governed workflow requests, approvals, audit history, and reports.</p></div>
        <nav aria-label="Connected administration pages" className="flex flex-wrap gap-2"><Link className={button} href="/admin/users">Users &amp; Teams</Link><Link className={button} href="/admin/staff">Staff Management</Link><Link className={button} href="/admin/analytics">System Analytics</Link><Link className={button} href="/admin/admin-center">Admin Center</Link><button className={button} type="button" onClick={refresh} disabled={loading}>Refresh</button></nav>
      </header>
      <div role="status" className="rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-100"><strong>Execution boundary:</strong> The durable outbox worker can be run separately. Workflow actions fail closed unless an authorized, idempotent handler is configured; approval alone does not issue device commands, send notifications, or perform account actions.</div>
      {error ? <p role="alert" className="rounded-lg border border-rose-400/40 bg-rose-500/10 p-3 text-sm text-rose-100">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 p-3 text-sm text-emerald-100">{notice}</p> : null}
      <section aria-label="Workflow totals" className="grid grid-cols-2 gap-3 md:grid-cols-4"><Metric label="Workflows" value={loading ? '—' : data.workflows.length}/><Metric label="Active" value={loading ? '—' : active}/><Metric label="Awaiting approval" value={loading ? '—' : pending.length}/><Metric label="Recorded events" value={loading ? '—' : data.events.length}/></section>
      <nav aria-label="Workflow sections" className="flex flex-wrap gap-2">{(['overview','workflows','approvals','events'] as Tab[]).map(key => <button key={key} className={`${button} ${tab === key ? 'border-violet-400 bg-violet-600' : ''}`} aria-pressed={tab === key} onClick={() => setTab(key)}>{key === 'overview' ? 'Overview' : key === 'workflows' ? 'Workflows' : key === 'approvals' ? `Approvals (${pending.length})` : 'Event history'}</button>)}</nav>
      {tab === 'overview' ? <div className="grid gap-4 lg:grid-cols-2"><section className={card}><h2 className="font-bold">Create a workflow</h2><p className="mt-1 text-sm text-slate-300">New workflows are saved disabled and require an administrator to activate them.</p><form onSubmit={createWorkflow} className="mt-4 grid gap-3"><label className="grid gap-1 text-sm">Name<input required maxLength={120} value={name} onChange={event => setName(event.target.value)} className="rounded border border-slate-600 bg-slate-900 px-3 py-2"/></label><label className="grid gap-1 text-sm">Description<input maxLength={500} value={description} onChange={event => setDescription(event.target.value)} className="rounded border border-slate-600 bg-slate-900 px-3 py-2"/></label><label className="grid gap-1 text-sm">Trigger<select value={triggerType} onChange={event => setTriggerType(event.target.value)} className="rounded border border-slate-600 bg-slate-900 px-3 py-2">{triggers.map(item => <option key={item}>{item}</option>)}</select></label><label className="grid gap-1 text-sm">Requested action<select value={actionType} onChange={event => setActionType(event.target.value)} className="rounded border border-slate-600 bg-slate-900 px-3 py-2">{actions.map(item => <option key={item}>{item}</option>)}</select></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={requiresApproval} onChange={event => setRequiresApproval(event.target.checked)}/> Require independent approval</label><button className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold disabled:opacity-50" disabled={busy}>{busy ? 'Saving…' : 'Save disabled workflow'}</button></form></section><section className={card}><h2 className="font-bold">Connected records</h2><p className="mt-1 text-sm text-slate-300">Account role, suspension, team, and staff-invitation changes write events in the same transaction as their audit record. Staff teams and access remain governed in Users &amp; Teams.</p><div className="mt-4 grid gap-2"><Link className={button} href="/admin/users">Manage users, roles, teams, and invitations</Link><Link className={button} href="/admin/staff">Review staff directory and activity</Link><Link className={button} href="/admin/analytics">Open reports and event totals</Link><Link className={button} href="/admin/admin-center">Open system overview</Link></div></section></div> : null}
      {tab === 'workflows' ? <section className={card}><h2 className="font-bold">Workflow definitions</h2><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="text-slate-400"><tr><th className="p-2">Name</th><th className="p-2">Trigger</th><th className="p-2">State</th><th className="p-2">Actions</th></tr></thead><tbody>{data.workflows.map(item => <tr key={item.id} className="border-t border-slate-700"><td className="p-2"><strong>{item.name}</strong><span className="block text-xs text-slate-400">{item.description || '—'}</span></td><td className="p-2">{item.triggerType}</td><td className="p-2">{item.enabled ? 'Enabled' : 'Disabled'}</td><td className="p-2"><div className="flex gap-2"><button className={button} disabled={busy} onClick={() => void setEnabled(item, !item.enabled)}>{item.enabled ? 'Deactivate' : 'Activate'}</button><button className={button} disabled={busy || !item.enabled} onClick={() => void run(item)}>Request run</button></div></td></tr>)}</tbody></table>{!loading && data.workflows.length === 0 ? <p className="p-5 text-sm text-slate-400">No workflow definitions yet. Create one from Overview.</p> : null}</div></section> : null}
      {tab === 'approvals' ? <section className={card}><h2 className="font-bold">Pending approvals</h2><p className="mt-1 text-sm text-slate-300">Approvals are recorded separately from requests. Self-approval is rejected by the API.</p><div className="mt-3 divide-y divide-slate-700">{pending.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><strong>{item.workflowName}</strong><span className="block text-xs text-slate-400">Requested {new Date(item.createdAt).toLocaleString()} · requester {item.requestedBy}</span></div><div className="flex gap-2"><button className={button} disabled={busy || item.requestedBy === me} title={item.requestedBy === me ? 'A different administrator must approve this request.' : undefined} onClick={() => void decide(item, 'APPROVE')}>Approve request</button><button className={button} disabled={busy} onClick={() => void decide(item, 'REJECT')}>Reject request</button></div></div>)}{!loading && pending.length === 0 ? <p className="py-5 text-sm text-slate-400">No pending requests.</p> : null}</div></section> : null}
      {tab === 'events' ? <section className={card}><h2 className="font-bold">Administrative event history</h2><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead className="text-slate-400"><tr><th className="p-2">Event</th><th className="p-2">Source</th><th className="p-2">Queue state</th><th className="p-2">Recorded</th></tr></thead><tbody>{data.events.map(item => <tr key={item.id} className="border-t border-slate-700"><td className="p-2">{item.type}</td><td className="p-2">{item.source}</td><td className="p-2">{item.outboxStatus || 'Recorded'}</td><td className="p-2">{new Date(item.time).toLocaleString()}</td></tr>)}</tbody></table>{!loading && data.events.length === 0 ? <p className="p-5 text-sm text-slate-400">No events recorded yet.</p> : null}</div></section> : null}
    </main>
  );
  return <AppShell backgroundClassName="bg-[#031426] text-white" contentClassName="mx-auto flex min-h-screen w-full flex-col">{content}</AppShell>;
}

function Metric({label, value}: {label: string; value: number | string}): React.JSX.Element {
  return <div className="rounded-xl border border-[#1b3b59] bg-[#07192d] p-4"><p className="text-2xl font-bold">{value}</p><p className="text-sm text-slate-300">{label}</p></div>;
}
