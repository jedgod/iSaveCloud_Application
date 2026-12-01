'use client';

import {useCallback, useEffect, useMemo, useState} from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import {AlertTriangle, ArrowLeft, Check, Clock, Laptop, Loader2, Lock, MapPin, Plus, RefreshCw, ShieldCheck, Smartphone, Tablet, Trash2, UserCheck, X} from 'lucide-react';
import {AppShell} from '@/components/app-shell';

type CapabilityStatus = 'available' | 'unsupported' | 'enrollment_required' | 'unverified' | 'blocked_byod' | 'stale' | 'device_inactive' | 'lost_mode_required';
type Capability = {command: string; status: CapabilityStatus; reason?: string; risk: string};
type Command = {id: string; commandType: string; status: string; risk: string; queuedAt: string; completedAt?: string | null; expiresAt: string; errorCode?: string | null; approvalRequired?: boolean};
type Device = {
  id: string; platform: 'IOS' | 'IPADOS' | 'ANDROID'; ownership: 'PERSONAL' | 'COMPANY'; enrollmentType: string; enrollmentState: string; status: string;
  model?: string | null; osVersion?: string | null; isSupervised: boolean; lastCheckinAt?: string | null; capabilitiesAt?: string | null; capabilities: Capability[];
  commands?: Command[];
};
type Plan = {planId: string; status: string; lapsed: boolean; maxDevices: number | null; features: string[]};

const STATES = ['PROVISIONING_PENDING', 'OWNER_VERIFIED', 'POLICY_PENDING', 'POLICY_VERIFIED'];
const STATE_LABEL: Record<string, string> = {
  NOT_ENROLLED: 'Not enrolled', PROVISIONING_PENDING: 'Provisioning', OWNER_VERIFIED: 'Owner verified', POLICY_PENDING: 'Applying policy', POLICY_VERIFIED: 'Verified', DEGRADED: 'Needs attention', REVOKED: 'Removed',
};
// A queued action is not an applied one. These say what each state really means.
const COMMAND_STATUS: Record<string, string> = {
  QUEUED: 'Queued. Not on the device yet', AWAITING_APPROVAL: 'Waiting for a second person to approve', DISPATCHING: 'Sending', SENT: 'Sent. Waiting for the device to confirm',
  ACKNOWLEDGED: 'Confirmed by the device', ERROR: 'Failed', EXPIRED: 'Expired before the device answered', CANCELLED: 'Cancelled',
};
const ACTIONS: {command: string; label: string; tone?: 'danger'; needsMessage?: boolean}[] = [
  {command: 'DeviceInformation', label: 'Refresh'},
  {command: 'DeviceLock', label: 'Lock'},
  {command: 'EnableLostMode', label: 'Start Lost Mode', needsMessage: true},
  {command: 'DisableLostMode', label: 'Stop Lost Mode'},
  {command: 'RestartDevice', label: 'Restart'},
  {command: 'RetireDevice', label: 'Remove work data'},
  {command: 'EraseDevice', label: 'Erase device', tone: 'danger'},
];

// Plan feature each action needs (mirrors the service's command catalog; the service re-checks on every request and again at send time).
const COMMAND_FEATURE: Record<string, string> = {
  DeviceInformation: 'device.inventory', DeviceLock: 'device.remote_lock', EnableLostMode: 'device.lost_mode', DisableLostMode: 'device.lost_mode',
  RestartDevice: 'device.remote_lock', RetireDevice: 'device.inventory', EraseDevice: 'device.erase',
};
const planIncludes = (plan: Plan | null, command: string) => !plan || plan.features.includes('*') || plan.features.includes(COMMAND_FEATURE[command] ?? command);

async function api<T = unknown>(path: string, init?: RequestInit): Promise<{ok: boolean; status: number; data: T & {code?: string; message?: string; error?: string}}> {
  const response = await fetch(`/api/mdm/${path}`, {...init, headers: {'content-type': 'application/json', ...(init?.headers ?? {})}, credentials: 'same-origin', cache: 'no-store'});
  const data = await response.json().catch(() => ({}));
  return {ok: response.ok, status: response.status, data};
}
const errorText = (data: {code?: string; message?: string; error?: string}) => data.message || data.error || data.code || 'Something went wrong. Try again.';
const when = (value?: string | null) => (value ? new Date(value).toLocaleString() : '—');

function PlatformIcon({platform}: {platform: Device['platform']}) {
  const Icon = platform === 'IPADOS' ? Tablet : platform === 'IOS' ? Smartphone : Laptop;
  return <Icon className="h-5 w-5" aria-hidden="true" />;
}

function StateTrack({state}: {state: string}) {
  const index = STATES.indexOf(state);
  const bad = state === 'DEGRADED' || state === 'REVOKED';
  return (
    <ol className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]" aria-label={`Enrollment: ${STATE_LABEL[state] ?? state}`}>
      {STATES.map((s, i) => (
        <li key={s} className={`rounded-full px-2.5 py-1 font-semibold ${bad ? 'bg-slate-800 text-slate-500' : i <= index ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-500'}`}>{STATE_LABEL[s]}</li>
      ))}
      {bad ? <li className="rounded-full bg-amber-500/15 px-2.5 py-1 font-semibold text-amber-300">{STATE_LABEL[state]}</li> : null}
    </ol>
  );
}

export default function ManagedDevicesPage() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [enroll, setEnroll] = useState(false);
  const [lost, setLost] = useState<Device | null>(null);
  const [erase, setErase] = useState<Device | null>(null);
  const [pending, setPending] = useState<Command[]>([]);
  const [commands, setCommands] = useState<Record<string, Command[]>>({});

  const load = useCallback(async () => {
    const [d, p, a] = await Promise.all([api<{devices: Device[]}>('devices'), api<Plan>('entitlements'), api<{commands: Command[]}>('commands/pending-approval')]);
    if (!d.ok) return setError(d.status === 503 ? 'Device management is not available on this server yet.' : errorText(d.data));
    setError('');
    setDevices(d.data.devices);
    if (p.ok) setPlan(p.data);
    if (a.ok) setPending(a.data.commands);
    const details = await Promise.all(d.data.devices.slice(0, 20).map(device => api<{commands: Command[]}>(`devices/${device.id}`).then(r => [device.id, r.ok ? r.data.commands : []] as const)));
    setCommands(Object.fromEntries(details));
  }, []);

  useEffect(() => { void load(); }, [load]);
  // Poll while anything is still in flight so "Sent" turns into "Confirmed" without a manual refresh.
  const inFlight = useMemo(() => Object.values(commands).flat().some(c => ['QUEUED', 'DISPATCHING', 'SENT', 'AWAITING_APPROVAL'].includes(c.status)), [commands]);
  useEffect(() => {
    if (!inFlight) return;
    const timer = setInterval(() => void load(), 8000);
    return () => clearInterval(timer);
  }, [inFlight, load]);

  async function run(device: Device, command: string, extra: {params?: Record<string, string>; confirmation?: string} = {}) {
    setBusy(`${device.id}:${command}`);
    setNotice('');
    const result = await api<Command>('commands', {method: 'POST', headers: {'idempotency-key': `${device.id}:${command}:${Math.floor(Date.now() / 60000)}`}, body: JSON.stringify({deviceId: device.id, type: command, ...extra})});
    setBusy('');
    if (!result.ok) return setError(errorText(result.data));
    setError('');
    setNotice(result.data.status === 'AWAITING_APPROVAL' ? 'Request created. A second person must approve it before it is sent.' : 'Request queued. It will show as confirmed once the device answers.');
    void load();
  }

  return (
    <AppShell>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/devices" className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4" /> All devices</Link>
          <h1 className="mt-2 text-2xl font-black md:text-3xl">Managed devices</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">Phones and tablets enrolled for protection. What you can do depends on who owns the device and what it has verified.</p>
          {plan ? <p className="mt-2 text-xs text-slate-500">Plan: <span className="font-semibold capitalize text-slate-300">{plan.planId}</span>{plan.lapsed ? ' · subscription inactive (view and export only)' : ''}{plan.maxDevices != null ? ` · up to ${plan.maxDevices} devices` : ''}</p> : null}
        </div>
        <button type="button" onClick={() => setEnroll(true)} disabled={plan?.lapsed} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-500 disabled:opacity-50"><Plus className="h-4 w-4" /> Enroll a device</button>
      </div>

      {error ? <p role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p> : null}
      {notice ? <p role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-200"><Check className="mt-0.5 h-4 w-4 shrink-0" />{notice}</p> : null}

      {pending.length ? (
        <section className="mb-6 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4" aria-label="Approvals">
          <h2 className="flex items-center gap-2 text-sm font-bold text-amber-200"><UserCheck className="h-4 w-4" /> Waiting for your approval</h2>
          <ul className="mt-3 space-y-2">
            {pending.map(c => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{c.commandType} requested {when(c.queuedAt)}</span>
                <span className="flex gap-2">
                  <button type="button" className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white" onClick={async () => { const r = await api(`commands/${c.id}/approval`, {method: 'POST', body: JSON.stringify({approved: true})}); if (!r.ok) setError(errorText(r.data)); void load(); }}>Approve</button>
                  <button type="button" className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-bold" onClick={async () => { const r = await api(`commands/${c.id}/approval`, {method: 'POST', body: JSON.stringify({approved: false, reason: 'Rejected'})}); if (!r.ok) setError(errorText(r.data)); void load(); }}>Reject</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!devices ? <p className="flex items-center gap-2 text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p> : devices.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center">
          <ShieldCheck className="mx-auto h-10 w-10 text-blue-400" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-bold">No managed devices yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">Enroll a phone or tablet to verify it, protect it, and use it with Lost Mode and recovery.</p>
        </div>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {devices.map(device => {
            const caps = new Map(device.capabilities.map(c => [c.command, c]));
            return (
              <li key={device.id} className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="rounded-xl bg-slate-800 p-2.5 text-blue-300"><PlatformIcon platform={device.platform} /></span>
                    <div>
                      <h3 className="font-bold">{device.model || (device.platform === 'ANDROID' ? 'Android device' : 'Apple device')}</h3>
                      <p className="text-xs text-slate-400">{device.osVersion ? `OS ${device.osVersion} · ` : ''}Last seen {when(device.lastCheckinAt)}</p>
                    </div>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${device.ownership === 'PERSONAL' ? 'bg-violet-500/15 text-violet-300' : 'bg-blue-500/15 text-blue-300'}`}>{device.ownership === 'PERSONAL' ? 'Personal' : 'Company'}</span>
                </div>
                {device.status === 'LOST' ? <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-amber-300"><MapPin className="h-4 w-4" /> Lost Mode is on</p> : null}
                <StateTrack state={device.enrollmentState} />

                {device.ownership === 'PERSONAL' ? <p className="mt-3 rounded-lg bg-violet-500/10 p-2.5 text-xs text-violet-200">Personal device: only work data is managed. iSaveCloud cannot lock, locate or erase the whole device.</p> : null}

                <div className="mt-4 flex flex-wrap gap-2">
                  {ACTIONS.map(action => {
                    const cap = caps.get(action.command);
                    if (!cap || cap.status === 'unsupported') return null;
                    const entitled = planIncludes(plan, action.command);
                    const available = cap.status === 'available' && entitled;
                    const hiddenForByod = device.ownership === 'PERSONAL' && cap.status === 'blocked_byod';
                    if (hiddenForByod) return null; // never show a dead "Lock" button on a personal phone
                    const key = `${device.id}:${action.command}`;
                    return (
                      <button
                        key={action.command} type="button" disabled={!available || busy === key} title={available ? undefined : !entitled ? 'Upgrade your plan to use this' : cap.reason}
                        onClick={() => (action.command === 'EnableLostMode' ? setLost(device) : action.command === 'EraseDevice' ? setErase(device) : void run(device, action.command))}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40 ${action.tone === 'danger' ? 'border-red-500/50 text-red-300 hover:bg-red-500/10' : 'border-slate-600 hover:bg-slate-800'}`}>
                        {busy === key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : action.command === 'DeviceLock' ? <Lock className="h-3.5 w-3.5" /> : action.command === 'DeviceInformation' ? <RefreshCw className="h-3.5 w-3.5" /> : action.tone === 'danger' ? <Trash2 className="h-3.5 w-3.5" /> : null}
                        {action.label}
                      </button>
                    );
                  })}
                </div>
                {device.capabilities.some(c => c.status === 'stale') ? <p className="mt-2 text-xs text-amber-300">This device’s state is out of date. Press Refresh before using other actions.</p> : null}
                {device.capabilities.some(c => c.status === 'enrollment_required' && c.command === 'DeviceLock') ? <p className="mt-2 text-xs text-slate-400">{device.capabilities.find(c => c.command === 'DeviceLock')?.reason}</p> : null}

                {(commands[device.id] ?? []).length ? (
                  <ul className="mt-4 space-y-1.5 border-t border-slate-800 pt-3 text-xs" aria-label="Recent actions">
                    {(commands[device.id] ?? []).slice(0, 4).map(c => (
                      <li key={c.id} className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{c.commandType}</span>
                        <span className={`flex items-center gap-1 ${c.status === 'ACKNOWLEDGED' ? 'text-emerald-300' : c.status === 'ERROR' || c.status === 'EXPIRED' ? 'text-red-300' : 'text-slate-400'}`}>{['QUEUED', 'SENT', 'DISPATCHING', 'AWAITING_APPROVAL'].includes(c.status) ? <Clock className="h-3 w-3" /> : null}{COMMAND_STATUS[c.status] ?? c.status}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {enroll ? <EnrollDialog onClose={() => { setEnroll(false); void load(); }} /> : null}
      {lost ? <LostModeDialog device={lost} onClose={() => setLost(null)} onSubmit={async (message, phone) => { const d = lost; setLost(null); await run(d, 'EnableLostMode', {params: {message, ...(phone ? {phoneNumber: phone} : {})}}); }} /> : null}
      {erase ? <EraseDialog device={erase} onClose={() => setErase(null)} onSubmit={async confirmation => { const d = erase; setErase(null); await run(d, 'EraseDevice', {confirmation}); }} /> : null}
    </AppShell>
  );
}

function Modal({title, onClose, children}: {title: string; onClose: () => void; children: React.ReactNode}) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-lg font-black">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function LostModeDialog({device, onClose, onSubmit}: {device: Device; onClose: () => void; onSubmit: (message: string, phone: string) => void}) {
  const [message, setMessage] = useState('This device is lost. Please call the number below.');
  const [phone, setPhone] = useState('');
  return (
    <Modal title="Start Lost Mode" onClose={onClose}>
      <p className="mt-2 text-sm text-slate-400">The message is shown on the lock screen of this {device.platform === 'ANDROID' ? 'Android device' : 'device'}. Lost Mode only turns on once the device confirms it.</p>
      <label className="mt-4 block text-sm font-semibold">Message<textarea value={message} onChange={e => setMessage(e.target.value)} maxLength={200} rows={3} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm" /></label>
      <label className="mt-3 block text-sm font-semibold">Callback number (optional)<input value={phone} onChange={e => setPhone(e.target.value)} maxLength={32} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm" /></label>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-lg border border-slate-600 px-4 py-2 text-sm font-bold">Cancel</button>
        <button type="button" disabled={!message.trim()} onClick={() => onSubmit(message.trim(), phone.trim())} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Start Lost Mode</button>
      </div>
    </Modal>
  );
}

function EraseDialog({device, onClose, onSubmit}: {device: Device; onClose: () => void; onSubmit: (confirmation: string) => void}) {
  const phrase = `ERASE ${device.id.slice(0, 8)}`;
  const [typed, setTyped] = useState('');
  return (
    <Modal title="Erase this device" onClose={onClose}>
      <p className="mt-2 text-sm text-red-200">This permanently removes everything on the device. It needs a second person to approve before it is sent, and cannot be undone.</p>
      <label className="mt-4 block text-sm font-semibold">Type <code className="rounded bg-slate-800 px-1.5 py-0.5">{phrase}</code> to confirm<input value={typed} onChange={e => setTyped(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm" autoComplete="off" /></label>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-lg border border-slate-600 px-4 py-2 text-sm font-bold">Cancel</button>
        <button type="button" disabled={typed !== phrase} onClick={() => onSubmit(typed)} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Request erase</button>
      </div>
    </Modal>
  );
}

type Disclosure = {version: string; text: string};

function EnrollDialog({onClose}: {onClose: () => void}) {
  const [platform, setPlatform] = useState<'IOS' | 'ANDROID'>('IOS');
  const [ownership, setOwnership] = useState<'PERSONAL' | 'COMPANY'>('PERSONAL');
  const [maid, setMaid] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [disclosure, setDisclosure] = useState<Disclosure | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{link?: string; qr?: string; token?: string; expiresAt?: string} | null>(null);

  useEffect(() => {
    setAgreed(false);
    void api<Disclosure>(`consent?kind=${ownership}`).then(r => r.ok && setDisclosure(r.data));
  }, [ownership]);

  async function start() {
    setBusy(true);
    setError('');
    const consentVersion = ownership === 'PERSONAL' ? disclosure?.version : undefined;
    const response = platform === 'IOS'
      ? await api<{profileUrl: string; expiresAt: string}>('enrollments/apple', {method: 'POST', body: JSON.stringify({platform: 'IOS', ownership, consentVersion, managedAppleId: maid || undefined, enrollmentType: ownership === 'PERSONAL' ? 'APPLE_USER_ENROLLMENT' : 'APPLE_DEVICE_ENROLLMENT'})})
      : await api<{qrCode?: string; enrollmentToken: string; expiresAt: string}>('android/enrollments', {method: 'POST', body: JSON.stringify({ownership, consentVersion, enrollmentType: ownership === 'PERSONAL' ? 'ANDROID_WORK_PROFILE' : 'ANDROID_FULLY_MANAGED'})});
    setBusy(false);
    if (!response.ok) return setError(response.status === 402 ? `${errorText(response.data)} Upgrade your plan to continue.` : errorText(response.data));
    const data = response.data as {profileUrl?: string; qrCode?: string; enrollmentToken?: string; expiresAt: string};
    const code = data.profileUrl ?? data.qrCode;
    setResult({link: data.profileUrl, token: data.enrollmentToken, expiresAt: data.expiresAt, qr: code ? await QRCode.toDataURL(code, {margin: 1, width: 220}) : undefined});
  }

  const canStart = !busy && (ownership === 'COMPANY' || (agreed && disclosure)) && (platform !== 'IOS' || ownership !== 'PERSONAL' || maid.includes('@'));

  return (
    <Modal title="Enroll a device" onClose={onClose}>
      {result ? (
        <div className="mt-4 space-y-3 text-sm">
          <p className="text-slate-300">Open this on the device you are enrolling. The link works once and expires at {when(result.expiresAt)}.</p>
          {result.qr ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={result.qr} alt="Enrollment QR code" className="mx-auto rounded-lg bg-white p-2" width={220} height={220} /> : null}
          {result.link ? <input readOnly value={result.link} onFocus={e => e.currentTarget.select()} className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs" aria-label="Enrollment link" /> : null}
          <div className="flex justify-end"><button type="button" onClick={onClose} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white">Done</button></div>
        </div>
      ) : (
        <div className="mt-4 space-y-4 text-sm">
          <fieldset><legend className="font-semibold">Device</legend>
            <div className="mt-2 flex gap-2">{(['IOS', 'ANDROID'] as const).map(p => <button key={p} type="button" aria-pressed={platform === p} onClick={() => setPlatform(p)} className={`rounded-lg border px-4 py-2 font-bold ${platform === p ? 'border-blue-500 bg-blue-500/15' : 'border-slate-700'}`}>{p === 'IOS' ? 'iPhone / iPad' : 'Android'}</button>)}</div>
          </fieldset>
          <fieldset><legend className="font-semibold">Who owns it?</legend>
            <div className="mt-2 grid gap-2">{(['PERSONAL', 'COMPANY'] as const).map(o => (
              <label key={o} className={`cursor-pointer rounded-lg border p-3 ${ownership === o ? 'border-blue-500 bg-blue-500/10' : 'border-slate-700'}`}>
                <input type="radio" name="ownership" className="mr-2" checked={ownership === o} onChange={() => setOwnership(o)} />
                <span className="font-bold">{o === 'PERSONAL' ? 'Personal device (BYOD)' : 'Company-owned device'}</span>
                <span className="mt-1 block text-xs text-slate-400">{o === 'PERSONAL' ? 'Work data is kept separate. Your personal side stays private.' : 'Full-device management for a device your organisation owns.'}</span>
              </label>))}</div>
          </fieldset>
          {ownership === 'PERSONAL' && platform === 'IOS' ? <label className="block font-semibold">Managed Apple ID<input value={maid} onChange={e => setMaid(e.target.value)} placeholder="name@appleid.example.com" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2" /><span className="mt-1 block text-xs font-normal text-slate-400">Apple User Enrollment needs a Managed Apple ID.</span></label> : null}
          {disclosure ? (
            <div className="rounded-lg bg-slate-800 p-3 text-xs text-slate-200"><p className="font-bold">What management means</p><p className="mt-1">{disclosure.text}</p>
              {ownership === 'PERSONAL' ? <label className="mt-3 flex items-start gap-2 font-semibold"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="mt-0.5" /> I understand and agree</label> : null}</div>
          ) : null}
          {error ? <p role="alert" className="text-red-300">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-600 px-4 py-2 font-bold">Cancel</button>
            <button type="button" disabled={!canStart} onClick={() => void start()} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-bold text-white disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Continue</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
