'use client';

import Link from 'next/link';
import {useCallback, useEffect, useMemo, useState} from 'react';
import {ChevronUp} from 'lucide-react';
import {SideSheet} from '@/components/ui/side-sheet';
import {liveRequest} from '@/lib/live-api-client';

type State = 'off' | 'enabled' | 'pending_sync' | 'unsupported' | 'verified_active';
type Settings = Record<string, any>;
type Loaded = {
  version: number; settings: Settings; defaults: Settings; statuses: Record<string, State>; support: Record<string, boolean>; platform: string; enrolled: boolean;
  options: {scanType: string[]; autoScanFrequency: string[]; offlineThresholdMinutes: number[]; alertSeverity: string[]; backupFrequency: string[]; locationIntervalMinutes: number[]; notificationChannels: string[]};
};

const LABEL: Record<State, {text: string; cls: string; hint: string}> = {
  off: {text: '', cls: '', hint: ''},
  enabled: {text: 'Enabled', cls: 'bg-blue-500/15 text-blue-300', hint: 'Saved. The server applies it, or it applies once this device is enrolled.'},
  pending_sync: {text: 'Pending sync', cls: 'bg-amber-500/15 text-amber-300', hint: 'Saved. The enrolled device has not confirmed it yet.'},
  unsupported: {text: 'Unsupported', cls: 'bg-slate-500/20 text-slate-300', hint: 'This device or agent cannot do this, so it is not protecting anything.'},
  verified_active: {text: 'Verified active', cls: 'bg-green-500/15 text-green-300', hint: 'The enrolled device confirmed it applied these exact settings.'},
};

const GROUPS: Array<{id: string; title: string; rows: Array<[string, string, string]>}> = [
  {id: 'realtime', title: 'Real-Time Protection', rows: [
    ['monitoring', 'Device monitoring', 'Monitor device security and availability'],
    ['autoScans', 'Automatic security scans', 'Schedule supported security diagnostics'],
    ['riskDetection', 'Risk detection', 'Detect supported security indicators'],
    ['rootDetection', 'Root / jailbreak detection', 'Monitor device integrity']]},
  {id: 'antitheft', title: 'Anti-Theft Protection', rows: [
    ['simAlerts', 'SIM change alerts', 'Notify owner of detected SIM changes'],
    ['unauthorizedAccessAlerts', 'Unauthorized access alerts', 'Report supported access violations'],
    ['offlineAlerts', 'Device offline alerts', 'Notify owner when device stops reporting'],
    ['locationMonitoring', 'Location monitoring', 'Requires location permission and your consent']]},
  {id: 'recovery', title: 'Recovery Controls', rows: [
    ['remoteLock', 'Remote lock', 'Supported enrolled devices only'],
    ['remoteWipe', 'Remote wipe', 'Supported managed devices only'],
    ['lostMode', 'Lost Mode', 'Enable supported recovery capability'],
    ['recoveryNotifications', 'Recovery notifications', 'Notify owner of recovery activity']]},
  {id: 'backup', title: 'Backup & Privacy', rows: [
    ['autoBackups', 'Automatic encrypted backups', 'Schedule device backups'],
    ['eventLogging', 'Security event logging', 'Maintain authorized security records'],
    ['locationHistory', 'Location history', 'Apply consent and retention policies']]},
];
const SENSITIVE = ['remoteLock', 'remoteWipe', 'lostMode', 'recoveryNotifications', 'trustedNetworks', 'locationConsent'];
const OFFLINE: Record<number, string> = {15: '15 minutes', 30: '30 minutes', 60: '1 hour', 1440: '24 hours'};
const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const fail = (error: unknown) => {
  const raw = error instanceof Error ? error.message : String(error);
  try { const parsed = JSON.parse(raw); return parsed.error || parsed.message || raw; } catch { return raw; }
};

/**
 * Device-specific protection configuration, opened from the gear on the Protection Center. Everything saves to PostgreSQL through
 * /devices/:id/protection-settings and the enrolled device agent picks it up from there; each switch shows what is really true about it
 * (Enabled, Pending sync, Unsupported or Verified active). Nothing here touches account settings.
 */
export function DeviceProtectionSettingsSheet({deviceId, deviceName, onClose}: {deviceId: string | null; deviceName: string; onClose: () => void}) {
  const [server, setServer] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<Settings>({});
  const [open, setOpen] = useState<Record<string, boolean>>({realtime: true, antitheft: true, recovery: true, backup: true, extra: true});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [network, setNetwork] = useState('');

  const load = useCallback(async () => {
    if (!deviceId) return;
    setError('');
    try {
      const loaded = await liveRequest<Loaded>(`/devices/${encodeURIComponent(deviceId)}/protection-settings`);
      setServer(loaded); setDraft(loaded.settings);
    } catch (e) { setError(fail(e)); }
  }, [deviceId]);

  useEffect(() => { setServer(null); setDraft({}); setNotice(''); setNetwork(''); void load(); }, [load]);

  const changed = useMemo(() => (server ? Object.keys(server.settings).filter(key => JSON.stringify(server.settings[key]) !== JSON.stringify(draft[key])) : []), [server, draft]);
  const set = (key: string, value: unknown) => { setNotice(''); setDraft(current => ({...current, [key]: value})); };

  async function save() {
    if (!server || !deviceId || !changed.length) return;
    setBusy(true); setError(''); setNotice('');
    const patch = Object.fromEntries(changed.map(key => [key, draft[key]]));
    try {
      const next = await liveRequest<Loaded>(`/devices/${encodeURIComponent(deviceId)}/protection-settings`, {method: 'PUT', body: JSON.stringify({expectedVersion: server.version, settings: patch})});
      setServer(next); setDraft(next.settings); setNotice('Saved. The device picks the changes up the next time it checks in.');
    } catch (e) { setError(fail(e)); }
    finally { setBusy(false); }
  }

  async function restore() {
    if (!server || !deviceId) return;
    if (!window.confirm('Restore the supported protection defaults for this device? Your current choices will be replaced.')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await liveRequest<Loaded>(`/devices/${encodeURIComponent(deviceId)}/protection-settings/restore`, {method: 'POST', body: JSON.stringify({expectedVersion: server.version})});
      setServer(next); setDraft(next.settings); setNotice('Defaults restored.');
    } catch (e) { setError(fail(e)); }
    finally { setBusy(false); }
  }

  const needsCheck = changed.some(key => SENSITIVE.includes(key));
  const addNetwork = () => {
    const name = network.trim();
    if (!name) return;
    if (!(draft.trustedNetworks || []).includes(name)) set('trustedNetworks', [...(draft.trustedNetworks || []), name]);
    setNetwork('');
  };

  const footer = (
    <div className="space-y-2">
      {error ? <p role="alert" className="text-xs text-red-400">{error}{/changed somewhere else/i.test(error) ? <button type="button" className="ml-2 underline" onClick={() => void load()}>Reload</button> : null}</p> : null}
      {notice ? <p className="text-xs text-green-400">{notice}</p> : needsCheck ? <p className="text-xs text-amber-300">Recovery changes ask you to confirm your sign-in first.</p> : null}
      <div className="grid grid-cols-[1fr_2fr] gap-3">
        <button type="button" onClick={onClose} className="rounded-lg border border-[#245078] px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/5">Cancel</button>
        <button type="button" disabled={!changed.length || busy} onClick={() => void save()} className="rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Saving…' : 'Save Settings'}</button>
      </div>
    </div>
  );

  return (
    <SideSheet open={Boolean(deviceId)} onOpenChange={next => { if (!next) onClose(); }} title="Device Protection Settings" description={deviceName} footer={server ? footer : undefined}>
      {!server ? <p className={`p-4 text-sm ${error ? 'text-red-400' : 'text-slate-400'}`}>{error || 'Loading…'}</p> : (
        <div className="space-y-1 px-4 py-3 text-sm">
          <p className="rounded-lg border border-[#173752] bg-[#08223a] p-2 text-[11px] leading-relaxed text-slate-400">
            {server.enrolled ? 'This device is enrolled, so saved settings are sent to it.' : 'This device is not enrolled yet, so settings are saved and apply once it is.'}{' '}
            <b className="text-blue-300">Enabled</b> saved · <b className="text-amber-300">Pending sync</b> waiting for the device · <b className="text-slate-300">Unsupported</b> this device cannot do it · <b className="text-green-300">Verified active</b> the device confirmed it.
          </p>

          {GROUPS.map(group => (
            <Section key={group.id} title={group.title} open={open[group.id]} onToggle={() => setOpen(current => ({...current, [group.id]: !current[group.id]}))}>
              {group.rows.map(([key, label, description]) => {
                const supported = server.support[key];
                const state: State = !draft[key] ? 'off' : !supported ? 'unsupported' : draft[key] !== server.settings[key] ? 'off' : server.statuses[key];
                return <ToggleRow key={key} id={key} label={label} description={description} on={Boolean(draft[key])} disabled={!supported && !draft[key]} state={state} unsupportedHere={!supported} onChange={value => set(key, value)} />;
              })}
              {group.id === 'realtime' ? <SelectRow label="Scan type" value={draft.scanType} options={server.options.scanType.map(v => [v, v === 'custom' ? 'Custom diagnostics' : cap(v)])} onChange={v => set('scanType', v)} /> : null}
              {group.id === 'realtime' ? <SelectRow label="Automatic frequency" value={draft.autoScanFrequency} options={server.options.autoScanFrequency.map(v => [v, cap(v)])} onChange={v => set('autoScanFrequency', v)} /> : null}
              {group.id === 'antitheft' ? <SelectRow label="Offline alert threshold" value={String(draft.offlineThresholdMinutes)} options={server.options.offlineThresholdMinutes.map(v => [String(v), OFFLINE[v] || `${v} minutes`])} onChange={v => set('offlineThresholdMinutes', Number(v))} /> : null}
              {group.id === 'antitheft' ? <SelectRow label="Security alert severity" value={draft.alertSeverity} options={[['all', 'All'], ['medium', 'Medium and above'], ['critical', 'Critical only']]} onChange={v => set('alertSeverity', v)} /> : null}
              {group.id === 'backup' ? <SelectRow label="Backup frequency" value={draft.backupFrequency} options={server.options.backupFrequency.map(v => [v, cap(v)])} onChange={v => set('backupFrequency', v)} /> : null}
            </Section>
          ))}

          <Section title="Additional Settings" open={open.extra} onToggle={() => setOpen(current => ({...current, extra: !current.extra}))}>
            <div className="py-2">
              <p className="text-xs font-medium text-slate-200">Notification channel</p>
              <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-slate-300">
                {server.options.notificationChannels.map(channel => (
                  <label key={channel} className="flex items-center gap-1.5"><input type="checkbox" checked={(draft.notificationChannels || []).includes(channel)} onChange={e => set('notificationChannels', e.target.checked ? [...(draft.notificationChannels || []), channel] : (draft.notificationChannels || []).filter((c: string) => c !== channel))} />{cap(channel)}</label>
                ))}
                <label className="flex items-center gap-1.5 text-slate-500" title="SMS is not available yet"><input type="checkbox" disabled />SMS (not available)</label>
              </div>
            </div>
            <div className="py-2">
              <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={Boolean(draft.locationConsent)} onChange={e => set('locationConsent', e.target.checked)} />I consent to location reporting for this device</label>
              <SelectRow label="Location reporting" value={String(draft.locationIntervalMinutes)} options={server.options.locationIntervalMinutes.map(v => [String(v), `Every ${v} minutes`])} onChange={v => set('locationIntervalMinutes', Number(v))} />
            </div>
            <div className="py-2">
              <p className="text-xs font-medium text-slate-200">Trusted networks</p>
              <p className="text-[11px] text-slate-500">Authorized Wi-Fi networks for this device.</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">{(draft.trustedNetworks || []).map((name: string) => <li key={name} className="flex items-center gap-1 rounded-full bg-[#0d2d4a] px-2 py-0.5 text-xs text-slate-200">{name}<button type="button" aria-label={`Remove ${name}`} className="text-slate-400 hover:text-white" onClick={() => set('trustedNetworks', draft.trustedNetworks.filter((n: string) => n !== name))}>×</button></li>)}</ul>
              <div className="mt-2 flex gap-2"><input value={network} maxLength={64} onChange={e => setNetwork(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addNetwork(); } }} placeholder="Network name" className="min-w-0 flex-1 rounded-md border border-[#245078] bg-[#07182a] px-2 py-1.5 text-xs text-slate-100" /><button type="button" onClick={addNetwork} className="rounded-md border border-[#245078] px-3 text-xs text-blue-200 hover:bg-white/5">Add</button></div>
            </div>
            <LinkRow label="Trusted contacts" hint="Manage recovery contacts" href="/sharing" />
            <LinkRow label="Recovery authorization" hint="Manage two-step verification and recovery policies" href="/settings" />
            <div className="flex items-center justify-between py-2"><span><p className="text-xs font-medium text-slate-200">Restore settings</p><p className="text-[11px] text-slate-500">Return to the supported protection defaults</p></span><button type="button" disabled={busy} onClick={() => void restore()} className="rounded-md border border-[#245078] px-3 py-1.5 text-xs text-blue-200 hover:bg-white/5 disabled:opacity-50">Restore</button></div>
          </Section>
        </div>
      )}
    </SideSheet>
  );
}

function Section({title, open, onToggle, children}: {title: string; open: boolean; onToggle: () => void; children: React.ReactNode}) {
  return (
    <section className="border-t border-[#173752] pt-1 first-of-type:border-0">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center justify-between py-2 text-left text-sm font-semibold">{title}<ChevronUp className={`h-4 w-4 transition ${open ? '' : 'rotate-180'}`} /></button>
      {open ? <div className="divide-y divide-[#102f4a]/60 pb-2">{children}</div> : null}
    </section>
  );
}

function ToggleRow({id, label, description, on, disabled, state, unsupportedHere, onChange}: {id: string; label: string; description: string; on: boolean; disabled: boolean; state: State; unsupportedHere: boolean; onChange: (value: boolean) => void}) {
  const badge = LABEL[state];
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="min-w-0">
        <span className="block text-xs font-medium text-slate-100">{label}{badge.text ? <span title={badge.hint} className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>{badge.text}</span> : null}</span>
        <span className="block text-[11px] text-slate-400">{unsupportedHere && !on ? 'Not supported on this device' : description}</span>
      </span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} id={`prot-${id}`} disabled={disabled} onClick={() => onChange(!on)} className={`relative h-5 w-9 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'bg-blue-600' : 'bg-slate-600'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
      </button>
    </div>
  );
}

function SelectRow({label, value, options, onChange}: {label: string; value: string; options: Array<[string, string]>; onChange: (value: string) => void}) {
  return (
    <label className="flex items-center justify-between gap-3 py-2 text-xs font-medium text-slate-200">{label}
      <select value={value} onChange={e => onChange(e.target.value)} className="rounded-md border border-[#245078] bg-[#07182a] px-2 py-1.5 text-xs text-slate-100">{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>
    </label>
  );
}

function LinkRow({label, hint, href}: {label: string; hint: string; href: string}) {
  return <div className="flex items-center justify-between py-2"><span><p className="text-xs font-medium text-slate-200">{label}</p><p className="text-[11px] text-slate-500">{hint}</p></span><Link href={href} className="rounded-md border border-[#245078] px-3 py-1.5 text-xs text-blue-200 hover:bg-white/5">Manage</Link></div>;
}
