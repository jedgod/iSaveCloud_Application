'use client';

import {useEffect, useMemo, useState} from 'react';
import {CalendarClock, Check, Loader2, Smartphone} from 'lucide-react';
import {toast} from 'sonner';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {backupApi, type BackupEligibleDevice, type BackupPolicySummary} from '@/features/backups/services/backup.api';

/**
 * Scheduled backups: one row per source device with its schedule, when it runs next and what happened last, and an editor to set it. The schedule runs on the server; the phone carries it
 * out when iSaveCloud is open and its conditions (Wi-Fi, charging, battery) are met, and a missed run is picked up for 12 hours.
 */
type Frequency = 'daily' | 'weekly' | 'every';
type Draft = {enabled: boolean; frequency: Frequency; hour: number; minute: number; days: number[]; every: number; wifiOnly: boolean; chargingOnly: boolean; minimumBatteryPercent: number; retentionDays: number};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EVERY = [1, 2, 3, 4, 6, 8, 12];
const DEFAULT_DRAFT: Draft = {enabled: true, frequency: 'daily', hour: 2, minute: 0, days: [1], every: 6, wifiOnly: true, chargingOnly: false, minimumBatteryPercent: 20, retentionDays: 30};

function toCron(draft: Draft) {
  if (draft.frequency === 'every') return `0 */${draft.every} * * *`;
  return `${draft.minute} ${draft.hour} * * ${draft.frequency === 'weekly' ? [...draft.days].sort().join(',') : '*'}`;
}

function fromCron(schedule: string): Partial<Draft> {
  const [minute, hour, , , days] = String(schedule || '').trim().split(/\s+/);
  const interval = /^\*\/(\d+)$/.exec(hour || '');
  if (interval) return {frequency: 'every', every: Number(interval[1])};
  const base = {hour: Number(hour) || 0, minute: Number(minute) || 0};
  return days && days !== '*' ? {...base, frequency: 'weekly', days: days.split(',').map(Number)} : {...base, frequency: 'daily'};
}

const RESULTS: Record<string, string> = {
  QUEUED: 'Queued for the phone',
  NO_CHANGES: 'Nothing new to back up',
  SKIPPED_DEVICE_NOT_VERIFIED: 'Skipped: device not verified',
  SKIPPED_ALREADY_PENDING: 'Skipped: a backup was already waiting',
  SKIPPED_NO_STORAGE: 'Skipped: no storage left on the plan',
  SKIPPED_NO_SUBSCRIPTION: 'Skipped: no active backup subscription',
  SKIPPED_DEVICE_STATE: 'Skipped: device is lost, wiped or suspended',
  SKIPPED_DEVICE_MISSING: 'Skipped: device no longer registered',
  ERROR: 'The run could not be queued',
};

function lastRunText(policy?: BackupPolicySummary) {
  if (!policy?.lastRunAt) return 'No run yet';
  const when = new Date(policy.lastRunAt).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'});
  const status = policy.lastBackupStatus;
  const what = policy.lastResult === 'QUEUED' && status ? ({COMPLETED: 'Completed', FAILED: 'Failed', RUNNING: 'Running', EXPIRED: 'Missed: phone was not opened in time', QUEUED: 'Waiting for the phone'} as Record<string, string>)[status] || RESULTS.QUEUED : RESULTS[policy.lastResult || ''] || '';
  return `${when}${what ? ` · ${what}` : ''}`;
}

const nextText = (iso?: string | null) => (iso ? new Date(iso).toLocaleString([], {weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : 'Not scheduled');
const field = 'h-8 rounded-lg border border-[#294866] bg-[#071a31] px-2 text-xs text-white outline-none focus:border-blue-400';

export function ScheduleManager({devices, policies, onChanged}: {devices: BackupEligibleDevice[]; policies: BackupPolicySummary[]; onChanged: () => Promise<void> | void}) {
  const sources = useMemo(() => devices.filter(device => device.eligible), [devices]);
  const byDevice = useMemo(() => new Map(policies.map(policy => [policy.deviceId, policy])), [policies]);
  const [editing, setEditing] = useState<string | null>(sources.length === 1 ? sources[0].id : null);
  if (!sources.length && !policies.length) {
    return <p className="p-10 text-center text-sm text-slate-400">No verified device can be scheduled yet. Verify a device first (My Devices → Verify ownership), then set its backup schedule here.</p>;
  }
  const rows = sources.length ? sources.map(device => ({id: device.id, name: device.name, detail: device.model || device.platform})) : policies.map(policy => ({id: policy.deviceId, name: policy.deviceName, detail: policy.deviceModel || policy.deviceType || ''}));
  return (
    <div className="space-y-2 p-3">
      <p className="px-1 text-xs text-slate-400">The schedule runs on the server. Your phone carries it out when iSaveCloud is open and its conditions are met; a run it misses is picked up for 12 hours.</p>
      {rows.map(row => (
        <div key={row.id} className="rounded-xl border border-[#294866] bg-[#091c33] p-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#18344e]"><Smartphone className="h-4 w-4 text-blue-300" /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{row.name}</p>
              <p className="truncate text-[11px] text-slate-500">{row.detail}</p>
            </div>
            {byDevice.get(row.id) ? <Badge className={byDevice.get(row.id)!.enabled ? 'bg-green-500/20 text-green-300' : 'bg-amber-500/20 text-amber-300'}>{byDevice.get(row.id)!.enabled ? 'Scheduled' : 'Paused'}</Badge> : <Badge className="bg-slate-500/20 text-slate-300">Not set up</Badge>}
            <Button variant="outline" className="h-8 border-[#294866] px-3 text-xs" onClick={() => setEditing(editing === row.id ? null : row.id)}>{editing === row.id ? 'Close' : byDevice.get(row.id) ? 'Edit' : 'Set schedule'}</Button>
          </div>
          {byDevice.get(row.id) ? (
            <div className="mt-2 grid gap-2 text-xs sm:grid-cols-3">
              <p className="text-slate-400">Schedule<br /><span className="text-white">{byDevice.get(row.id)!.description || byDevice.get(row.id)!.schedule}</span></p>
              <p className="text-slate-400">Next run<br /><span className="text-white">{byDevice.get(row.id)!.enabled ? nextText(byDevice.get(row.id)!.nextRunAt) : 'Paused'}</span></p>
              <p className="text-slate-400">Last run<br /><span className="text-white">{lastRunText(byDevice.get(row.id))}</span></p>
            </div>
          ) : null}
          {editing === row.id ? <ScheduleEditor deviceId={row.id} policy={byDevice.get(row.id)} onSaved={async () => { await onChanged(); }} /> : null}
        </div>
      ))}
    </div>
  );
}

function ScheduleEditor({deviceId, policy, onSaved}: {deviceId: string; policy?: BackupPolicySummary; onSaved: () => Promise<void>}) {
  const [draft, setDraft] = useState<Draft>(() => ({...DEFAULT_DRAFT, ...(policy ? {...fromCron(policy.schedule), enabled: policy.enabled, wifiOnly: policy.wifiOnly, chargingOnly: policy.chargingOnly, minimumBatteryPercent: policy.minimumBatteryPercent, retentionDays: policy.retentionDays} : {})}));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setError(''); }, [draft]);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => ({...current, [key]: value}));
  const timeZone = useMemo(() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } }, []);
  const time = `${String(draft.hour).padStart(2, '0')}:${String(draft.minute).padStart(2, '0')}`;

  async function save(next: Draft) {
    if (next.frequency === 'weekly' && !next.days.length) { setError('Choose at least one day.'); return; }
    setSaving(true); setError('');
    try {
      await backupApi.savePolicy(deviceId, {enabled: next.enabled, schedule: toCron(next), timezone: timeZone, wifiOnly: next.wifiOnly, chargingOnly: next.chargingOnly, minimumBatteryPercent: next.minimumBatteryPercent, retentionDays: next.retentionDays, selectedFolders: []});
      await onSaved();
      toast.success(next.enabled ? 'Backup schedule saved.' : 'Scheduled backups paused.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The schedule could not be saved.');
    } finally { setSaving(false); }
  }

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-[#1d3a5b] bg-[#071a31] p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-slate-400"><CalendarClock className="h-3.5 w-3.5" /> Repeat</span>
        <select className={field} value={draft.frequency} onChange={event => set('frequency', event.target.value as Frequency)} aria-label="How often">
          <option value="daily">Every day</option>
          <option value="weekly">On chosen days</option>
          <option value="every">Every few hours</option>
        </select>
        {draft.frequency === 'every' ? (
          <select className={field} value={draft.every} onChange={event => set('every', Number(event.target.value))} aria-label="Hours between backups">
            {EVERY.map(hours => <option key={hours} value={hours}>{hours === 1 ? 'Every hour' : `Every ${hours} hours`}</option>)}
          </select>
        ) : (
          <>
            <span className="text-slate-400">at</span>
            <input type="time" className={field} value={time} onChange={event => { const [h, m] = event.target.value.split(':').map(Number); if (Number.isFinite(h) && Number.isFinite(m)) setDraft(current => ({...current, hour: h, minute: m})); }} aria-label="Time of day" />
            <span className="text-slate-500">({timeZone})</span>
          </>
        )}
      </div>
      {draft.frequency === 'weekly' ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days of the week">
          {DAYS.map((name, index) => {
            const on = draft.days.includes(index);
            return <button key={name} type="button" aria-pressed={on} onClick={() => set('days', on ? draft.days.filter(day => day !== index) : [...draft.days, index])} className={`h-7 rounded-full border px-3 font-semibold ${on ? 'border-blue-400 bg-blue-500/25 text-blue-100' : 'border-[#294866] text-slate-400'}`}>{name}</button>;
          })}
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2"><input type="checkbox" checked={draft.wifiOnly} onChange={event => set('wifiOnly', event.target.checked)} /> Only on Wi-Fi</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={draft.chargingOnly} onChange={event => set('chargingOnly', event.target.checked)} /> Only while charging</label>
        <label className="flex items-center gap-2">Minimum battery <input type="number" min={15} max={100} className={`${field} w-16`} value={draft.minimumBatteryPercent} onChange={event => set('minimumBatteryPercent', Math.max(15, Math.min(100, Number(event.target.value) || 15)))} />%</label>
        <label className="flex items-center gap-2">Keep backups <input type="number" min={1} max={3650} className={`${field} w-20`} value={draft.retentionDays} onChange={event => set('retentionDays', Math.max(1, Math.min(3650, Number(event.target.value) || 30)))} /> days</label>
      </div>
      {error ? <p className="text-red-300" role="alert">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button className="h-8 bg-blue-600 px-4 text-xs hover:bg-blue-500" disabled={saving} onClick={() => void save({...draft, enabled: true})}>
          {saving ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Check className="mr-1 h-3.5 w-3.5" />}{policy?.enabled ? 'Save schedule' : 'Turn on schedule'}
        </Button>
        {policy?.enabled ? <Button variant="outline" className="h-8 border-[#294866] px-3 text-xs" disabled={saving} onClick={() => void save({...draft, enabled: false})}>Pause</Button> : null}
        <span className="text-[11px] text-slate-500">Needs folders chosen on the phone (Storage &amp; Backup). The phone must have iSaveCloud open.</span>
      </div>
    </div>
  );
}
