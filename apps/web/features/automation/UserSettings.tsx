'use client';

import Link from 'next/link';
import {useCallback, useEffect, useMemo, useState} from 'react';
import {Download, Lock, Save} from 'lucide-react';
import {Modal, call} from './AutomationRowMenu';
import {formatWhen, setAutomationFormat} from './automation-format';
import type {DeviceOption} from './workflow-types';

type Settings = {
  general: {defaultBehavior: 'run' | 'ask'; defaultDevices: 'all' | string[]; timeZone: string | null; dateFormat: 'locale' | 'ymd' | 'dmy' | 'mdy'; timeFormat: 'locale' | '12h' | '24h'};
  notifications: {email: boolean; push: boolean; sms: boolean; executionSuccess: boolean; executionFailed: boolean; pendingApprovalReminders: boolean};
  security: {requireMfaForHighImpact: boolean; acceptContactRequests: boolean; notifyOnChanges: boolean};
  execution: {maxAttempts: number; retryDelayMinutes: number; maxRunsPerDay: number; quietHoursEnabled: boolean; quietFrom: string; quietTo: string; defaultScheduleTime: string; notifyAfterFailures: number};
  privacy: {retentionDays: number; shareDeviceInfoWithContacts: boolean};
};
type Section = keyof Settings;
type Account = {
  planId: string; subscriptionStatus: string; subscriptionActive: boolean; limits: {workflows: number; activeWorkflows: number}; limitsAreProposed: boolean;
  usage: {workflows: number; activeWorkflows: number; draftWorkflows: number; runsLast30Days: number; devices: number};
};
type Loaded = {settings: Settings; account: Account};
type Pane = Section | 'account';

const PANES: Array<{key: Pane; label: string}> = [
  {key: 'general', label: 'General'}, {key: 'notifications', label: 'Notifications'}, {key: 'security', label: 'Security'},
  {key: 'execution', label: 'Execution'}, {key: 'privacy', label: 'Privacy'}, {key: 'account', label: 'Account'},
];
const field = 'rounded-lg border border-[#31516d] bg-[#04101e] px-2.5 py-1.5 text-sm text-slate-100 disabled:opacity-60';
const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';
const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return ['UTC']; } })();

function Row({title, hint, children, id}: {title: string; hint?: string; children: React.ReactNode; id: string}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 py-3 last:border-0">
      <div className="min-w-0 flex-1"><p id={id} className="text-sm font-semibold">{title}</p>{hint ? <p className="text-xs text-slate-400">{hint}</p> : null}</div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
function Toggle({id, checked, onChange, disabled}: {id: string; checked: boolean; onChange?: (value: boolean) => void; disabled?: boolean}): React.JSX.Element {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-labelledby={id} disabled={disabled} onClick={() => onChange?.(!checked)}
      className={`relative h-6 w-11 rounded-full transition-colors disabled:opacity-60 ${checked ? 'bg-violet-600' : 'bg-slate-600'}`}>
      <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  );
}
function Fixed({id, title, hint}: {id: string; title: string; hint: string}): React.JSX.Element {
  return <Row id={id} title={title} hint={hint}><span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300"><Lock aria-hidden="true" className="h-3 w-3" /> Always on</span></Row>;
}

/**
 * Settings: preferences for personal automations, stored by the service per user. Some safeguards are shown as "Always on" because they are not optional.
 * Everything saved here is validated by the server again. Execution and notification preferences apply when personal workflows execute.
 */
export function UserSettings({onOpenTab}: {onOpenTab: (tab: 'integrations') => void}): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [values, setValues] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [pane, setPane] = useState<Pane>('general');
  const [devices, setDevices] = useState<DeviceOption[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{tone: 'ok' | 'error'; text: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'pause-all' | 'delete-drafts' | null>(null);

  const load = useCallback(async () => {
    try {
      const out = await call<Loaded>('/automation-settings');
      setLoaded(out); setValues(out.settings); setSaved(out.settings); setError('');
      setAutomationFormat({timeZone: out.settings.general.timeZone, dateFormat: out.settings.general.dateFormat, timeFormat: out.settings.general.timeFormat});
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Settings are unavailable.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { call<{devices: DeviceOption[]}>('/automation-workflows/devices').then(out => setDevices(out.devices)).catch(() => setDevices([])); }, []);

  const dirtySections = useMemo(() => (values && saved ? (Object.keys(values) as Section[]).filter(key => JSON.stringify(values[key]) !== JSON.stringify(saved[key])) : []), [values, saved]);
  const set = <S extends Section, K extends keyof Settings[S]>(section: S, key: K, value: Settings[S][K]) => {
    setValues(current => (current ? {...current, [section]: {...current[section], [key]: value}} : current)); setNotice(null);
  };

  async function save() {
    if (!values || !dirtySections.length) return;
    setBusy(true); setNotice(null);
    try {
      const out = await call<{settings: Settings; message: string}>('/automation-settings', {method: 'PATCH', body: Object.fromEntries(dirtySections.map(key => [key, values[key]]))});
      setValues(out.settings); setSaved(out.settings);
      setAutomationFormat({timeZone: out.settings.general.timeZone, dateFormat: out.settings.general.dateFormat, timeFormat: out.settings.general.timeFormat});
      setNotice({tone: 'ok', text: out.message});
    } catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'Settings could not be saved.'}); }
    finally { setBusy(false); }
  }
  async function exportHistory() {
    setNotice(null);
    try {
      const body = await call<unknown>('/automation-history/export');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], {type: 'application/json'}));
      link.download = 'automation-history.json'; link.click(); URL.revokeObjectURL(link.href);
      setNotice({tone: 'ok', text: 'Your automation history was exported.'});
    } catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'The export failed.'}); }
  }
  async function account(kind: 'pause-all' | 'delete-drafts') {
    setBusy(true);
    try {
      const out = await call<{message: string}>(`/automation-settings/account/${kind}`, {method: 'POST', body: {confirm: true}});
      setNotice({tone: 'ok', text: out.message}); setConfirm(null); await load();
    } catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'The action failed.'}); setConfirm(null); }
    finally { setBusy(false); }
  }

  if (error) return <p role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-4 text-sm text-rose-100">{error} <button type="button" onClick={() => void load()} className="ml-2 font-semibold underline">Try again</button></p>;
  if (!loaded || !values) return <p className="py-16 text-center text-sm text-slate-400">Loading settings…</p>;
  const a = loaded.account;
  const chosen = values.general.defaultDevices;

  const bar = (used: number, limit: number) => (
    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/10"><div className={`h-full ${used >= limit ? 'bg-rose-400' : 'bg-violet-500'}`} style={{width: `${Math.min(100, (used / limit) * 100)}%`}} /></div>
  );

  return (
    <div className="grid gap-2.5 xl:grid-cols-[210px_minmax(0,1fr)]">
      <nav aria-label="Settings sections" className="flex flex-wrap gap-1 rounded-xl border border-[#1b3b59] bg-[#07192d] p-2 xl:flex-col">
        {PANES.map(item => (
          <button key={item.key} type="button" aria-current={pane === item.key} onClick={() => setPane(item.key)} className={`rounded-lg px-3 py-2 text-left text-sm font-semibold ${pane === item.key ? 'bg-violet-600/30 text-white' : 'text-slate-300 hover:bg-white/5'}`}>
            {item.label}{item.key !== 'account' && dirtySections.includes(item.key as Section) ? <span aria-label="unsaved changes" className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-400" /> : null}
          </button>
        ))}
      </nav>

      <section aria-label={`${PANES.find(item => item.key === pane)?.label} settings`} className="rounded-xl border border-[#1b3b59] bg-[#07192d] p-4">
        {notice ? <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`mb-3 rounded-lg border px-3 py-2 text-xs ${notice.tone === 'error' ? 'border-rose-400/40 bg-rose-500/10 text-rose-100' : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100'}`}>{notice.text}</p> : null}

        {pane === 'general' ? (
          <div>
            <h2 className="text-base font-bold">General</h2>
            <Row id="s-beh" title="Default automation behavior" hint="When a trigger fires: run non-sensitive actions automatically, or ask you first."><select aria-labelledby="s-beh" className={field} value={values.general.defaultBehavior} onChange={event => set('general', 'defaultBehavior', event.target.value as 'run' | 'ask')}><option value="run">Run automatically</option><option value="ask">Ask me first</option></select></Row>
            <Row id="s-dev" title="Default device selection" hint="Which registered devices new triggers cover.">
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm"><input type="radio" name="s-dev" checked={chosen === 'all'} onChange={() => set('general', 'defaultDevices', 'all')} /> All my devices</label>
                <label className="flex items-center gap-2 text-sm"><input type="radio" name="s-dev" disabled={!devices.length} checked={chosen !== 'all'} onChange={() => devices[0] && set('general', 'defaultDevices', [devices[0].id])} /> Only the devices I choose</label>
                {chosen !== 'all' ? <ul className="space-y-0.5 pl-6">{devices.map(device => <li key={device.id}><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={chosen.includes(device.id)} onChange={event => { const next = event.target.checked ? [...chosen, device.id] : chosen.filter(id => id !== device.id); set('general', 'defaultDevices', next.length ? next : chosen); }} /> {device.name}</label></li>)}</ul> : null}
              </div>
            </Row>
            <Row id="s-tz" title="Time zone" hint="Used for dates and times on the automation pages."><select aria-labelledby="s-tz" className={`${field} max-w-[260px]`} value={values.general.timeZone ?? ''} onChange={event => set('general', 'timeZone', event.target.value || null)}><option value="">Device time zone</option>{zones.map(zone => <option key={zone} value={zone}>{zone}</option>)}</select></Row>
            <Row id="s-df" title="Date format"><select aria-labelledby="s-df" className={field} value={values.general.dateFormat} onChange={event => set('general', 'dateFormat', event.target.value as Settings['general']['dateFormat'])}><option value="locale">Automatic</option><option value="ymd">2026-12-31</option><option value="dmy">31/12/2026</option><option value="mdy">12/31/2026</option></select></Row>
            <Row id="s-tf" title="Time format"><select aria-labelledby="s-tf" className={field} value={values.general.timeFormat} onChange={event => set('general', 'timeFormat', event.target.value as Settings['general']['timeFormat'])}><option value="locale">Automatic</option><option value="12h">12-hour</option><option value="24h">24-hour</option></select></Row>
            <p className="mt-2 text-xs text-slate-400">Preview: {(() => { const before = JSON.stringify(saved?.general); return before === JSON.stringify(values.general) ? formatWhen(new Date(), {seconds: true}) : 'Save to apply this format'; })()}</p>
          </div>
        ) : null}

        {pane === 'notifications' ? (
          <div>
            <h2 className="text-base font-bold">Notifications</h2>
            <p className="text-xs text-slate-400">Channels must be set up and verified in Integrations. These choices apply when personal workflows execute.</p>
            {([['email', 'Email alerts', 'Receive alerts by email.'], ['push', 'Push notifications', 'Receive alerts on your devices with the app.'], ['sms', 'SMS notifications', 'Receive text alerts on your verified phone.'],
              ['executionSuccess', 'Execution success alerts', 'Tell me when an action is confirmed complete.'], ['executionFailed', 'Failed execution alerts', 'Tell me when an action fails.'], ['pendingApprovalReminders', 'Pending approval reminders', 'Remind me about requests waiting for my approval.']] as const).map(([key, title, hint]) => (
              <Row key={key} id={`n-${key}`} title={title} hint={hint}><Toggle id={`n-${key}`} checked={values.notifications[key]} onChange={value => set('notifications', key, value)} /></Row>
            ))}
          </div>
        ) : null}

        {pane === 'security' ? (
          <div>
            <h2 className="text-base font-bold">Security</h2>
            <Fixed id="sec-auth" title="Require authentication before sensitive actions" hint="Approving a high-impact request always needs a fresh sign-in check, or your authenticator code if MFA is on. This cannot be turned off." />
            <Fixed id="sec-own" title="Device ownership verification" hint="Actions that protect a device always require verified ownership." />
            <Fixed id="sec-audit" title="Append-only audit trail" hint="Every automation action is recorded and cannot be edited or deleted." />
            <Row id="sec-mfa" title="Require MFA for high-impact changes" hint="You must have MFA set up to approve high-impact requests. Turn this on only after setting up MFA."><Toggle id="sec-mfa" checked={values.security.requireMfaForHighImpact} onChange={value => set('security', 'requireMfaForHighImpact', value)} /></Row>
            <Row id="sec-contacts" title="Accept trusted-contact confirmation requests" hint="Let people who named you as a trusted contact ask you to confirm a recovery step."><Toggle id="sec-contacts" checked={values.security.acceptContactRequests} onChange={value => set('security', 'acceptContactRequests', value)} /></Row>
            <Row id="sec-notify" title="Automation change notifications" hint="Tell me when a workflow is changed, activated or paused."><Toggle id="sec-notify" checked={values.security.notifyOnChanges} onChange={value => set('security', 'notifyOnChanges', value)} /></Row>
          </div>
        ) : null}

        {pane === 'execution' ? (
          <div>
            <h2 className="text-base font-bold">Execution</h2>
            <p className="text-xs text-slate-400">Saved now and applied when personal workflows execute.</p>
            <Row id="e-att" title="Retry policy: attempts" hint="How many times a failed action is retried (0 to 5)."><input aria-labelledby="e-att" type="number" min={0} max={5} className={`${field} w-20`} value={values.execution.maxAttempts} onChange={event => set('execution', 'maxAttempts', Number(event.target.value))} /></Row>
            <Row id="e-del" title="Retry policy: wait between attempts" hint="Minutes (1 to 60)."><input aria-labelledby="e-del" type="number" min={1} max={60} className={`${field} w-20`} value={values.execution.retryDelayMinutes} onChange={event => set('execution', 'retryDelayMinutes', Number(event.target.value))} /></Row>
            <Row id="e-max" title="Execution limit per day" hint="Stops runaway workflows (1 to 500 runs)."><input aria-labelledby="e-max" type="number" min={1} max={500} className={`${field} w-24`} value={values.execution.maxRunsPerDay} onChange={event => set('execution', 'maxRunsPerDay', Number(event.target.value))} /></Row>
            <Row id="e-qh" title="Quiet hours" hint="Hold non-urgent alerts during these hours."><div className="flex flex-wrap items-center gap-2"><Toggle id="e-qh" checked={values.execution.quietHoursEnabled} onChange={value => set('execution', 'quietHoursEnabled', value)} /><input type="time" aria-label="Quiet hours start" className={field} disabled={!values.execution.quietHoursEnabled} value={values.execution.quietFrom} onChange={event => set('execution', 'quietFrom', event.target.value)} /><span className="text-xs text-slate-400">to</span><input type="time" aria-label="Quiet hours end" className={field} disabled={!values.execution.quietHoursEnabled} value={values.execution.quietTo} onChange={event => set('execution', 'quietTo', event.target.value)} /></div></Row>
            <Row id="e-sch" title="Schedule preference" hint="Default time for new scheduled workflows."><input aria-labelledby="e-sch" type="time" className={field} value={values.execution.defaultScheduleTime} onChange={event => set('execution', 'defaultScheduleTime', event.target.value)} /></Row>
            <Row id="e-fail" title="Failure notification behavior" hint="Tell me after this many failures in a row (1 to 10)."><input aria-labelledby="e-fail" type="number" min={1} max={10} className={`${field} w-20`} value={values.execution.notifyAfterFailures} onChange={event => set('execution', 'notifyAfterFailures', Number(event.target.value))} /></Row>
          </div>
        ) : null}

        {pane === 'privacy' ? (
          <div>
            <h2 className="text-base font-bold">Privacy</h2>
            <Row id="p-ret" title="Automation data retention" hint="How long execution details are kept. Security audit records are append-only and always kept. No records are removed automatically yet."><select aria-labelledby="p-ret" className={field} value={values.privacy.retentionDays} onChange={event => set('privacy', 'retentionDays', Number(event.target.value))}><option value={90}>90 days</option><option value={365}>1 year</option><option value={730}>2 years</option><option value={1095}>3 years</option></select></Row>
            <Row id="p-share" title="Share device information with trusted contacts" hint="Allow workflows to include device details when they notify your contacts."><Toggle id="p-share" checked={values.privacy.shareDeviceInfoWithContacts} onChange={value => set('privacy', 'shareDeviceInfoWithContacts', value)} /></Row>
            <Row id="p-conn" title="Connected account permissions" hint="No external accounts are connected, so there are no provider permissions to review."><button type="button" className={btn} onClick={() => onOpenTab('integrations')}>Open Integrations</button></Row>
            <Row id="p-revoke" title="Revoke integration access" hint="Nothing to revoke: no external integration holds access to your data."><button type="button" className={btn} disabled>Revoke access</button></Row>
            <Row id="p-export" title="Export automation history" hint="Download your executions and audit records as a file."><button type="button" className={btn} onClick={() => void exportHistory()}><Download aria-hidden="true" className="h-4 w-4" /> Export history</button></Row>
          </div>
        ) : null}

        {pane === 'account' ? (
          <div className="space-y-3">
            <h2 className="text-base font-bold">Account</h2>
            <dl className="grid grid-cols-[150px_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-slate-400">Plan</dt><dd className="capitalize">{a.planId}</dd>
              <dt className="text-slate-400">Subscription</dt><dd className={a.subscriptionActive ? 'text-emerald-300' : 'text-amber-300'}>{a.subscriptionActive ? 'Active' : `Not active (${a.subscriptionStatus})`}</dd>
            </dl>
            {!a.subscriptionActive ? <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-xs text-amber-100">New workflows cannot be created or switched on while your subscription is not active. Your workflows, history and audit records stay available, and you can pause or archive workflows.</p> : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div><p className="text-xs text-slate-300">Workflows: {a.usage.workflows} of {a.limits.workflows}</p>{bar(a.usage.workflows, a.limits.workflows)}</div>
              <div><p className="text-xs text-slate-300">Active workflows: {a.usage.activeWorkflows} of {a.limits.activeWorkflows}</p>{bar(a.usage.activeWorkflows, a.limits.activeWorkflows)}</div>
            </div>
            <dl className="grid grid-cols-[150px_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-slate-400">Runs, last 30 days</dt><dd>{a.usage.runsLast30Days}</dd>
              <dt className="text-slate-400">Registered devices</dt><dd>{a.usage.devices}</dd>
              <dt className="text-slate-400">Unused drafts</dt><dd>{a.usage.draftWorkflows}</dd>
            </dl>
            {a.limitsAreProposed ? <p className="text-[11px] text-slate-500">Workflow limits shown here are proposed plan limits, not final product terms.</p> : null}
            <div className="flex flex-wrap gap-2">
              <Link href="/billing" className={btn}>Upgrade subscription</Link>
              <button type="button" className={btn} disabled={!a.usage.activeWorkflows} onClick={() => setConfirm('pause-all')}>Pause all active workflows</button>
              <button type="button" className={btn} disabled={!a.usage.draftWorkflows} onClick={() => setConfirm('delete-drafts')}>Delete unused drafts</button>
            </div>
          </div>
        ) : null}

        {pane !== 'account' ? (
          <div className="mt-4 flex items-center justify-end gap-3 border-t border-white/10 pt-3">
            {dirtySections.length ? <span className="text-xs text-amber-300">Unsaved changes</span> : null}
            <button type="button" disabled={busy || !dirtySections.length} onClick={() => void save()} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"><Save aria-hidden="true" className="h-4 w-4" /> {busy ? 'Saving…' : 'Save settings'}</button>
          </div>
        ) : null}
      </section>

      {confirm ? (
        <Modal title={confirm === 'pause-all' ? 'Pause all active workflows?' : 'Delete unused drafts?'} onClose={() => setConfirm(null)} footer={<>
          <button type="button" disabled={busy} onClick={() => setConfirm(null)} className={btn}>Keep as is</button>
          <button type="button" disabled={busy} onClick={() => void account(confirm)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60 ${confirm === 'delete-drafts' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-violet-600 hover:bg-violet-500'}`}>{busy ? 'Working…' : confirm === 'pause-all' ? 'Pause all' : 'Delete drafts'}</button>
        </>}>
          <p>{confirm === 'pause-all' ? `This pauses ${a.usage.activeWorkflows} active workflow${a.usage.activeWorkflows === 1 ? '' : 's'}. History is kept and you can enable each one again.` : `This permanently deletes ${a.usage.draftWorkflows} draft${a.usage.draftWorkflows === 1 ? '' : 's'} that were never switched on. Workflows that were ever active are not deleted, and the audit trail is kept.`}</p>
        </Modal>
      ) : null}
    </div>
  );
}
