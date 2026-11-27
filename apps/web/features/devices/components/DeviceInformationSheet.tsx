'use client';

/*
 * Device Information sheet (opened from the "..." button on My Devices). A right-hand, read-only inspector in the usual fleet-console pattern:
 * identity header with status chips, then Overview / Registration / Ownership tabs. Every value is either real data or an explicit "Not reported" / "Unavailable";
 * nothing is filled in. Identifiers can be copied. Esc or the backdrop closes it; focus moves into the sheet and returns to the opener.
 * Type scale: title 16, section label 10.5 caps, value 12.5, caption 11. Plain elements are used (no shared Button) so utilities never conflict.
 */
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {BatteryMedium, Check, Copy, HardDrive, Laptop, MapPin, ShieldAlert, ShieldCheck, Smartphone, Tablet, X} from 'lucide-react';
import type {DeviceRegistrationMetadata} from '@isavecloud/shared-contracts';
import {OwnershipParityPanel} from './OwnershipParityPanel';
import {backupApi, type BackupStorageUsage} from '@/features/backups/services/backup.api';
import {liveRequest} from '@/lib/live-api-client';
import {toast} from 'sonner';

export type InfoDevice = {
  id: string;
  name: string;
  type: string;
  model: string;
  platform: string;
  osVersion?: string;
  status: string;
  trustStatus?: string;
  protected: boolean;
  backupEnabled: boolean;
  lastBackupAt?: string;
  backupSizeBytes: number;
  lastSeenAt?: string;
  location: string;
  battery?: number;
  lostMode: boolean;
  storageUsedGb: number;
  storageTotalGb: number;
  serialNumber?: string;
  imei?: string;
  snapshot?: {
    reportedAt: string | null;
    batteryPercent: number | null;
    charging: boolean | null;
    storageTotalBytes: number | null;
    storageAvailableBytes: number | null;
    networkType: string | null;
    apiLevel: number | null;
  } | null;
  lat?: number;
  lng?: number;
  accuracyM?: number;
  locationAt?: string;
  address?: string;
  backupLatestStatus?: string;
  backupLatestAt?: string;
  identifiers?: {
    serial: IdentifierState;
    imei: IdentifierState;
    imei2: IdentifierState;
    appCannotRead: boolean;
  };
};
type IdentifierState = {recorded: boolean; masked: string | null; source: string | null; enteredAt: string | null};

type Tab = 'overview' | 'registration' | 'ownership';
const TABS: Array<{id: Tab; label: string}> = [
  {id: 'overview', label: 'Overview'},
  {id: 'registration', label: 'Registration'},
  {id: 'ownership', label: 'Ownership'},
];

const pretty = (value?: string | null) => (value ? value.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : '');
const present = (value: unknown): value is string | number => value !== null && value !== undefined && String(value).trim() !== '';

function relative(value?: string) {
  if (!value) return null;
  const ms = Date.now() - Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} day${hours >= 48 ? 's' : ''} ago`;
}
function when(value?: string | null) {
  const stamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(stamp) ? new Date(stamp).toLocaleString() : null;
}
function bytes(value: number) {
  if (!value) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** i).toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

const HOUR = 3600000;
const digitsOnly = (value: string) => value.replace(/\D/g, '');
function luhnOk(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}
function imeiProblem(value: string): string | null {
  const d = digitsOnly(value);
  if (d.length !== 15) return 'An IMEI is 15 digits. Dial *#06# on the phone to see it.';
  return luhnOk(d) ? null : 'That IMEI does not pass its check digit. Re-check each digit.';
}
function serialProblem(value: string): string | null {
  const v = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (v.length < 5 || v.length > 32 || new Set(v).size < 3 || /^(UNKNOWN|NONE|NULL|NA|NOTAVAILABLE|NOTPROVIDED)$/.test(v)) return 'Enter the serial number exactly as the device shows it (5 to 32 letters and digits).';
  return null;
}
const sourceNote = (state: IdentifierState) =>
  state.source === 'OWNER_ENTRY' ? `Added by you${state.enteredAt ? ` · ${when(state.enteredAt)}` : ''} · permanent` : 'Recorded at registration · permanent';

/** "Phone report, 28 hr ago": where a value came from and how old it is. Old values are marked so they are not read as live. */
function provenance(source: string, at?: string | null) {
  const age = relative(at || undefined);
  const stale = at ? Date.now() - Date.parse(at) > 6 * HOUR : false;
  return `${source}${age ? ` · ${age}` : ''}${stale ? ' · may be out of date' : ''}`;
}
const gb = (bytes: number) => `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB`;
/** Subscription storage uses the plan's units (1 GB = 1024^3 bytes, as the quota is enforced). */
function planSize(bytes: number) {
  const gib = 1024 ** 3;
  if (bytes >= gib) return `${Number((bytes / gib).toFixed(bytes >= 10 * gib ? 0 : 1))} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  if (bytes > 0) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return '0 GB';
}
const PLAN_NAMES: Record<string, string> = {free: 'Free', basic: 'Basic', pro: 'Pro', enterprise: 'Enterprise'};

function chipTone(kind: 'good' | 'warn' | 'bad' | 'idle') {
  return {
    good: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    warn: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    bad: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
    idle: 'border-slate-500/30 bg-slate-500/10 text-slate-300',
  }[kind];
}
function Chip({kind, children}: {kind: 'good' | 'warn' | 'bad' | 'idle'; children: ReactNode}) {
  return <span className={`inline-flex h-5 items-center gap-1 rounded-full border px-2 text-[10.5px] font-bold uppercase tracking-wide ${chipTone(kind)}`}>{children}</span>;
}

function Section({title, children}: {title: string; children: ReactNode}) {
  return (
    <section className="rounded-lg border border-[#17304f] bg-[#091727]">
      <h3 className="border-b border-[#17304f] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400">{title}</h3>
      <dl className="divide-y divide-[#12263f]">{children}</dl>
    </section>
  );
}

function Row({label, value, copy, mono, tone, empty = 'Unavailable', note}: {label: string; value: ReactNode | null | undefined; copy?: string | null; mono?: boolean; tone?: 'good' | 'warn' | 'bad'; empty?: string; note?: ReactNode}) {
  const [copied, setCopied] = useState(false);
  const has = value !== null && value !== undefined && value !== '';
  async function doCopy() {
    if (!copy) return;
    try {
      await navigator.clipboard.writeText(copy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // clipboard unavailable: the value stays selectable
    }
  }
  const toneClass = tone === 'good' ? 'text-emerald-300' : tone === 'warn' ? 'text-amber-300' : tone === 'bad' ? 'text-rose-300' : 'text-slate-100';
  return (
    <div className="grid grid-cols-[112px_1fr_auto] items-center gap-2 px-3 py-1.5">
      <dt className="text-[11px] font-medium text-slate-400">{label}</dt>
      <dd className={`min-w-0 break-words text-[12.5px] font-semibold ${has ? toneClass : 'text-[12px] font-medium text-slate-500'} ${mono && has ? 'font-mono text-[12px] tracking-tight' : ''}`}>
        {has ? value : empty}
        {note ? <span className="mt-0.5 block text-[10.5px] font-medium leading-4 text-slate-500">{note}</span> : null}
      </dd>
      {copy ? (
        <button
          type="button"
          onClick={() => void doCopy()}
          aria-label={`Copy ${label}`}
          className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400">
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

function Meter({value, max, label, tone}: {value: number; max: number; label: string; tone: 'good' | 'warn' | 'bad'}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
  const bar = tone === 'good' ? 'bg-emerald-500' : tone === 'warn' ? 'bg-amber-500' : 'bg-rose-500';
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-1.5 w-full overflow-hidden rounded-full bg-[#0d2037]">
      <div className={`h-full rounded-full ${bar}`} style={{width: `${pct}%`}} />
    </div>
  );
}

/** Adds the identifiers that are not on record yet. Recorded ones are never shown here: they cannot be changed. */
function IdentifierForm({device, onDone, onCancel}: {device: InfoDevice; onDone: () => void; onCancel: () => void}) {
  const ids = device.identifiers;
  const need = {imei: !ids?.imei.recorded, imei2: !ids?.imei2.recorded, serial: !ids?.serial.recorded};
  const [values, setValues] = useState({imei: '', imei2: '', serial: ''});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: 'imei' | 'imei2' | 'serial', value: string) => setValues(current => ({...current, [key]: value}));

  function problem(): string | null {
    if (need.imei && values.imei.trim() && imeiProblem(values.imei)) return `IMEI 1: ${imeiProblem(values.imei)}`;
    if (need.imei2 && values.imei2.trim() && imeiProblem(values.imei2)) return `IMEI 2: ${imeiProblem(values.imei2)}`;
    if (need.imei && need.imei2 && values.imei.trim() && digitsOnly(values.imei) === digitsOnly(values.imei2)) return 'IMEI 2 must be different from IMEI 1.';
    if (need.serial && values.serial.trim() && serialProblem(values.serial)) return `Serial number: ${serialProblem(values.serial)}`;
    if (!values.imei.trim() && !values.imei2.trim() && !values.serial.trim()) return 'Enter at least one value.';
    return null;
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const issue = problem();
    if (issue) return setError(issue);
    setBusy(true);
    setError('');
    try {
      await liveRequest(`/devices/${encodeURIComponent(device.id)}/identifiers`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(need.imei && values.imei.trim() ? {imei: digitsOnly(values.imei)} : {}),
          ...(need.imei2 && values.imei2.trim() ? {imei2: digitsOnly(values.imei2)} : {}),
          ...(need.serial && values.serial.trim() ? {serialNumber: values.serial.trim()} : {}),
        }),
      });
      toast.success('Saved. These are stored encrypted and cannot be changed here.');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }
  const field = (key: 'imei' | 'imei2' | 'serial', label: string, placeholder: string, mode: 'numeric' | 'text') => (
    <label className="block">
      <span className="text-[11px] font-medium text-slate-400">{label}</span>
      <input
        value={values[key]}
        onChange={event => set(key, event.target.value)}
        inputMode={mode}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        maxLength={key === 'serial' ? 40 : 19}
        className="mt-0.5 h-8 w-full rounded-md border border-[#245078] bg-[#071321] px-2 font-mono text-[12px] text-white outline-none placeholder:text-slate-600 focus:border-cyan-400"
      />
    </label>
  );
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-cyan-500/30 bg-[#0a1c30] p-3" aria-label="Add device identifiers">
      <p className="text-[11.5px] leading-4 text-slate-300">
        Add what the phone could not supply itself. <b>IMEI:</b> dial <span className="font-mono">*#06#</span>. <b>Serial number:</b> Settings, About phone. Saved values are encrypted and <b>cannot be changed here</b>, so
        check them first.
      </p>
      {need.imei ? field('imei', 'IMEI 1', '15 digits', 'numeric') : null}
      {need.imei2 ? field('imei2', 'IMEI 2 (if the phone has two SIMs)', '15 digits, optional', 'numeric') : null}
      {need.serial ? field('serial', 'Serial number', 'As shown on the device', 'text') : null}
      {error ? <p role="alert" className="text-[11.5px] font-semibold text-rose-300">{error}</p> : null}
      <div className="flex justify-end gap-2 pt-0.5">
        <button type="button" onClick={onCancel} className="h-7 rounded-md border border-[#245078] px-3 text-[12px] font-bold text-slate-200 hover:bg-white/5">Cancel</button>
        <button type="submit" disabled={busy} className="h-7 rounded-md bg-cyan-600 px-3 text-[12px] font-bold text-white hover:bg-cyan-500 disabled:opacity-60">{busy ? 'Saving…' : 'Save permanently'}</button>
      </div>
    </form>
  );
}

export function DeviceInformationSheet({
  device,
  metadata,
  loading,
  onClose,
  onIdentifiersSaved,
}: {
  device: InfoDevice;
  metadata?: DeviceRegistrationMetadata | null;
  loading: boolean;
  onClose: () => void;
  onIdentifiersSaved?: () => void | Promise<void>;
}) {
  const [addingIds, setAddingIds] = useState(false);
  const [tab, setTab] = useState<Tab>('overview');
  // Storage belongs to the SUBSCRIPTION (account-wide), not to this phone: the plan's allowance and what completed backups use of it.
  const [usage, setUsage] = useState<{state: 'loading'} | {state: 'error'} | {state: 'ready'; value: BackupStorageUsage}>({state: 'loading'});
  useEffect(() => {
    let live = true;
    backupApi.usage().then(value => live && setUsage({state: 'ready', value})).catch(() => live && setUsage({state: 'error'}));
    return () => { live = false; };
  }, []);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const opener = useRef<Element | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose; // the parent passes a new function each render; the effect below must not re-run (it would steal focus)

  useEffect(() => {
    opener.current = document.activeElement;
    sheetRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);

  const kind = String(device.type || '').toUpperCase();
  const Icon = kind === 'LAPTOP' || kind === 'DESKTOP' ? Laptop : kind === 'TABLET' ? Tablet : Smartphone;
  const online = device.status === 'ONLINE';
  const trust = String(device.trustStatus || '').toLowerCase();
  const trustKind = trust === 'verified' ? 'good' : trust.includes('pending') || !trust ? 'warn' : 'bad';
  const m = metadata;
  const snap = device.snapshot || null;

  // Battery: the newest of (a battery value on the latest location report) and (the registration snapshot). Never a default.
  const liveAt = typeof device.battery === 'number' && device.locationAt ? Date.parse(device.locationAt) : NaN;
  const snapAt = snap?.reportedAt ? Date.parse(snap.reportedAt) : NaN;
  const battery =
    typeof device.battery === 'number' && Number.isFinite(liveAt) && !(Number.isFinite(snapAt) && snapAt > liveAt)
      ? {pct: device.battery, charging: null as boolean | null, note: provenance('Phone location report', device.locationAt)}
      : snap && snap.batteryPercent !== null
      ? {pct: snap.batteryPercent, charging: snap.charging, note: provenance('Registration snapshot', snap.reportedAt)}
      : null;

  // Storage: bytes the phone reported. The stored "used / total GB" columns hold defaults (0 / 128) for phones, so they are used only when they carry a real used value.
  const storage =
    snap && snap.storageTotalBytes
      ? {total: snap.storageTotalBytes, used: snap.storageAvailableBytes !== null ? snap.storageTotalBytes - snap.storageAvailableBytes : null, note: provenance('Registration snapshot', snap.reportedAt)}
      : device.storageTotalGb > 0 && device.storageUsedGb > 0
      ? {total: device.storageTotalGb * 1e9, used: device.storageUsedGb * 1e9, note: 'Entered at registration'}
      : null;

  // Identifiers arrive masked from the server. Android 10+ does not let an ordinary app read the serial number or IMEI, so say that instead of "Unavailable".
  const ids = device.identifiers;
  const serial = ids?.serial.masked || device.serialNumber || m?.serialNumberMasked || null;
  const imei = ids?.imei.masked || device.imei || m?.imei1Masked || null;
  const imei2 = ids?.imei2.masked || m?.imei2Masked || null;
  const restricted = ids ? ids.appCannotRead : /android/i.test(device.platform) && (snap?.apiLevel ?? 0) >= 29;
  const identifierReason = restricted ? 'Not recorded · this phone cannot supply it itself (Android 10+)' : 'Not recorded';
  const missingIds = ids ? [!ids.serial.recorded, !ids.imei.recorded, !ids.imei2.recorded].some(Boolean) : !serial || !imei;

  const hasFix = typeof device.lat === 'number' && typeof device.lng === 'number';
  const seen = relative(device.lastSeenAt);

  // Backup: describe the real state, not just "Off".
  const lastBackup = when(device.lastBackupAt);
  const seenBackup = relative(device.lastBackupAt);
  const latest = String(device.backupLatestStatus || '').toUpperCase();
  const backupState: {text: string; tone?: 'good' | 'warn' | 'bad'} = device.lastBackupAt
    ? {text: latest === 'FAILED' ? 'Last attempt failed' : latest === 'RUNNING' || latest === 'QUEUED' ? 'Backup in progress' : 'Active', tone: latest === 'FAILED' ? 'warn' : 'good'}
    : latest === 'RUNNING' || latest === 'QUEUED'
    ? {text: 'First backup in progress'}
    : latest === 'FAILED'
    ? {text: 'Last attempt failed', tone: 'warn'}
    : {text: 'No backup yet'};
  const backupEmpty = latest === 'RUNNING' || latest === 'QUEUED' ? 'In progress' : 'No completed backup';

  // Rendered into document.body: inside the page it can sit under a parent stacking layer, and the Leaflet map (tooltips, popups, controls) then draws over it.
  return createPortal(
    <div className="fixed inset-0 z-[2000]" role="presentation">
      <button type="button" aria-label="Close device information" tabIndex={-1} onClick={onClose} className="absolute inset-0 h-full w-full cursor-default bg-black/60 backdrop-blur-[2px]" />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${device.name} device information`}
        tabIndex={-1}
        className="absolute right-0 top-0 flex h-dvh w-full max-w-[480px] flex-col border-l border-[#17304f] bg-[#071321] text-white shadow-[-18px_0_48px_rgba(0,0,0,.45)] outline-none">
        {/* identity */}
        <header className="shrink-0 border-b border-[#17304f] bg-gradient-to-b from-[#0d1f35] to-[#071321] px-4 pb-3 pt-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#245078] bg-[#0b2238] text-cyan-300">
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[16px] font-extrabold leading-5">{device.name}</h2>
              <p className="truncate text-[11.5px] font-medium text-slate-400">
                {device.model || 'Unknown model'} · {device.platform}
                {device.osVersion ? ` ${device.osVersion}` : ''}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Chip kind={online ? 'good' : device.status === 'LOCKED' ? 'bad' : 'idle'}>
                  <span className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-emerald-400' : device.status === 'LOCKED' ? 'bg-rose-400' : 'bg-slate-400'}`} />
                  {pretty(device.status) || 'Unknown'}
                </Chip>
                <Chip kind={trustKind}>
                  {trustKind === 'good' ? <ShieldCheck className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
                  Trust: {pretty(device.trustStatus) || 'Pending'}
                </Chip>
                {device.lostMode ? <Chip kind="bad">Lost mode</Chip> : null}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div role="tablist" aria-label="Device information sections" className="mt-3 flex gap-1 border-b border-[#17304f]">
            {TABS.map(item => (
              <button
                key={item.id}
                id={`devinfo-tab-${item.id}`}
                role="tab"
                type="button"
                aria-selected={tab === item.id}
                aria-controls={`devinfo-panel-${item.id}`}
                tabIndex={tab === item.id ? 0 : -1}
                onClick={() => setTab(item.id)}
                onKeyDown={event => {
                  const at = TABS.findIndex(t => t.id === tab);
                  if (event.key === 'ArrowRight') setTab(TABS[(at + 1) % TABS.length].id);
                  if (event.key === 'ArrowLeft') setTab(TABS[(at + TABS.length - 1) % TABS.length].id);
                }}
                className={`-mb-px h-8 border-b-2 px-3 text-[12px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  tab === item.id ? 'border-cyan-400 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}>
                {item.label}
              </button>
            ))}
          </div>
        </header>

        {/* body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 [scrollbar-width:thin]" role="tabpanel" id={`devinfo-panel-${tab}`} aria-labelledby={`devinfo-tab-${tab}`}>
          {tab === 'overview' ? (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-[#17304f] bg-[#091727] p-3">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400">
                    <BatteryMedium className="h-3.5 w-3.5" />
                    Battery
                  </div>
                  {battery ? (
                    <>
                      <div className="mt-1 text-[18px] font-extrabold leading-6">
                        {battery.pct}%
                        {battery.charging ? <span className="ml-1.5 text-[11px] font-semibold text-emerald-300">charging</span> : null}
                      </div>
                      <Meter value={battery.pct} max={100} label="Battery level" tone={battery.pct <= 15 ? 'bad' : battery.pct <= 30 ? 'warn' : 'good'} />
                      <p className="mt-1 text-[10.5px] leading-4 text-slate-500">{battery.note}</p>
                    </>
                  ) : (
                    <div className="mt-1 text-[13px] font-semibold text-slate-500">Not reported by the phone</div>
                  )}
                </div>
                <div className="rounded-lg border border-[#17304f] bg-[#091727] p-3">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400">
                    <HardDrive className="h-3.5 w-3.5" />
                    Cloud storage
                  </div>
                  {usage.state === 'ready' ? (
                    <>
                      <div className="mt-1 text-[18px] font-extrabold leading-6">{`${planSize(usage.value.usedBytes)} / ${planSize(usage.value.totalBytes)}`}</div>
                      <Meter
                        value={usage.value.usedBytes}
                        max={usage.value.totalBytes}
                        label="Subscription storage used"
                        tone={usage.value.overQuota || usage.value.usedBytes / usage.value.totalBytes >= 0.9 ? 'bad' : usage.value.usedBytes / usage.value.totalBytes >= 0.75 ? 'warn' : 'good'}
                      />
                      <p className="mt-1 text-[10.5px] leading-4 text-slate-500">
                        {PLAN_NAMES[usage.value.plan] || usage.value.plan} plan · whole account
                        {usage.value.reservedBytes > 0 ? ` · ${planSize(usage.value.reservedBytes)} reserved` : ''}
                        {usage.value.overQuota ? ' · over quota' : ''}
                        {usage.value.entitlementStatus !== 'ACTIVE' ? ' · subscription not active' : ''}
                      </p>
                    </>
                  ) : usage.state === 'loading' ? (
                    <div className="mt-1 text-[13px] font-semibold text-slate-500" role="status">Loading…</div>
                  ) : (
                    <div className="mt-1 text-[13px] font-semibold text-slate-500">Couldn&apos;t load subscription storage</div>
                  )}
                </div>
              </div>

              <Section title="Identity">
                <Row label="Device ID" value={device.id} copy={device.id} mono />
                <Row label="Model" value={device.model} />
                <Row label="Platform" value={`${device.platform}${device.osVersion ? ` ${device.osVersion}` : ''}`} />
                <Row
                  label="Device disk"
                  value={storage ? (storage.used === null ? `${gb(storage.total)} total` : `${gb(storage.used)} used of ${gb(storage.total)}`) : null}
                  empty="Not reported by the phone"
                  note={storage ? storage.note : undefined}
                />
                <Row label="Serial number" value={serial} mono empty={identifierReason} note={ids?.serial.recorded ? sourceNote(ids.serial) : undefined} />
                <Row label="IMEI 1" value={imei} mono empty={identifierReason} note={ids?.imei.recorded ? sourceNote(ids.imei) : undefined} />
                <Row label="IMEI 2" value={imei2} mono empty="Not recorded" note={ids?.imei2.recorded ? sourceNote(ids.imei2) : undefined} />
              </Section>
              {missingIds && ids ? (
                addingIds ? (
                  <IdentifierForm
                    device={device}
                    onDone={() => {
                      setAddingIds(false);
                      void onIdentifiersSaved?.();
                    }}
                    onCancel={() => setAddingIds(false)}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingIds(true)}
                    className="flex h-8 w-full items-center justify-center rounded-lg border border-dashed border-cyan-500/50 text-[12px] font-bold text-cyan-300 hover:bg-cyan-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400">
                    Add the missing serial number / IMEI
                  </button>
                )
              ) : null}

              <Section title="Connectivity & location">
                <Row label="Status" value={pretty(device.status)} tone={online ? 'good' : undefined} />
                <Row label="Last seen" value={seen ? `${seen}${device.lastSeenAt ? ` · ${when(device.lastSeenAt)}` : ''}` : null} empty="Never reported" />
                <Row label="Network" value={device.snapshot?.networkType ? `${device.snapshot.networkType}` : null} empty="Not reported" note={device.snapshot?.networkType ? provenance('Registration snapshot', device.snapshot.reportedAt) : undefined} />
                <Row
                  label="Location"
                  empty="No location reported yet"
                  value={
                    hasFix ? (
                      <span className="inline-flex flex-wrap items-center gap-x-1.5">
                        <MapPin className="h-3 w-3 text-cyan-300" />
                        {device.address || `${(device.lat as number).toFixed(5)}, ${(device.lng as number).toFixed(5)}`}
                      </span>
                    ) : null
                  }
                  note={
                    hasFix ? (
                      <>
                        {typeof device.accuracyM === 'number' ? `±${Math.round(device.accuracyM)} m · ` : ''}
                        {provenance('Phone location report', device.locationAt)} ·{' '}
                        <a className="font-semibold text-cyan-300 hover:underline" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${device.lat}&mlon=${device.lng}#map=17/${device.lat}/${device.lng}`}>
                          Open in map
                        </a>
                      </>
                    ) : undefined
                  }
                />
              </Section>

              <Section title="Protection & backup">
                <Row label="Protected" value={device.protected ? 'Yes' : 'No'} tone={device.protected ? 'good' : 'warn'} />
                <Row label="Cloud backup" value={backupState.text} tone={backupState.tone} />
                <Row label="Last backup" value={lastBackup ? `${lastBackup}${seenBackup ? ` · ${seenBackup}` : ''}` : null} empty={backupEmpty} />
                <Row label="Backup size" value={bytes(device.backupSizeBytes)} empty={backupEmpty} />
              </Section>
            </>
          ) : null}

          {tab === 'registration' ? (
            loading ? (
              <p className="rounded-lg border border-[#17304f] bg-[#091727] p-3 text-[12px] text-slate-400" role="status">
                Loading registration details…
              </p>
            ) : !m ? (
              <p className="rounded-lg border border-[#17304f] bg-[#091727] p-3 text-[12px] text-slate-400">No registration details are available for this device.</p>
            ) : (
              <>
                <Section title="Registration">
                  <Row label="Status" value={pretty(m.registrationStatus)} tone={/verified|registered|complete/i.test(m.registrationStatus) ? 'good' : 'warn'} />
                  <div className="grid grid-cols-[112px_1fr] items-center gap-2 px-3 py-1.5">
                    <dt className="text-[11px] font-medium text-slate-400">Ownership score</dt>
                    <dd>
                      {m.ownershipScore == null ? (
                        <span className="text-[12.5px] font-semibold text-slate-500">Unavailable</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="flex-1">
                            <Meter value={m.ownershipScore} max={100} label="Ownership score" tone={m.ownershipScore >= 70 ? 'good' : m.ownershipScore >= 40 ? 'warn' : 'bad'} />
                          </div>
                          <span className="text-[12.5px] font-bold">{m.ownershipScore}%</span>
                        </div>
                      )}
                    </dd>
                  </div>
                  <Row label="Ownership type" value={pretty(m.ownershipType)} />
                  <Row label="Verified" value={when(m.ownershipVerifiedAt)} />
                  <Row label="Certificate" value={m.registrationCertificateAvailable ? 'Available' : 'Not issued'} tone={m.registrationCertificateAvailable ? 'good' : undefined} />
                </Section>
                <Section title="Purchase">
                  <Row label="Purchase date" value={m.purchaseDate} />
                  <Row label="Country" value={m.purchaseCountry} />
                  <Row label="Carrier" value={m.carrier} />
                  <Row label="Color" value={m.deviceColor} />
                  <Row label="Capacity" value={m.purchasedCapacity} />
                </Section>
                <Section title="Hardware identifiers (masked)">
                  <Row label="Serial number" value={m.serialNumberMasked} mono />
                  <Row label="IMEI 1" value={m.imei1Masked} mono />
                  <Row label="IMEI 2" value={m.imei2Masked} mono />
                  <Row label="EID" value={m.eidMasked} mono />
                  <Row label="ICCID" value={m.iccidMasked} mono />
                </Section>
              </>
            )
          ) : null}

          {tab === 'ownership' ? <OwnershipParityPanel deviceId={device.id} /> : null}
        </div>

        <footer className="flex shrink-0 items-center justify-between border-t border-[#17304f] px-4 py-2 text-[11px] text-slate-500">
          <span>Read-only · values not reported by the device show as Unavailable</span>
          <kbd className="rounded border border-[#245078] bg-[#0b2238] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">Esc</kbd>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
