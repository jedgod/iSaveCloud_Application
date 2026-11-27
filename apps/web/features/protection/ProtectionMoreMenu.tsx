'use client';

import {useCallback, useEffect, useState} from 'react';
import {useRouter} from 'next/navigation';
import {CloudUpload, Download, History, Image as ImageIcon, Info, LocateFixed, Lock, MoreHorizontal, Pencil, RefreshCw, ScanLine, ShieldAlert, ShieldCheck, Siren, Trash2, Users, ArrowRightLeft, Eraser, ChevronUp, Stethoscope, BadgeCheck, FileKey} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog, DialogContent, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger} from '@/components/ui/dropdown-menu';
import {SideSheet} from '@/components/ui/side-sheet';
import {buildLiveApiUrl, liveRequest} from '@/lib/live-api-client';
import {describeCommandError, sendDeviceCommand} from '@/features/protection/device-command';
import {deviceMoreApi} from '@/features/devices/services/device-more.api';
import {OwnershipTransferPanel} from '@/features/devices/components/OwnershipTransferPanel';

type Cap = {supported: boolean; reason: string | null};
type Caps = Record<string, Cap>;
type Dialogs = 'rename' | 'scan' | 'lock' | 'lost' | 'backup' | 'remove' | 'proof' | 'transfer' | 'wipe' | 'prevent' | null;
type Sheets = 'diagnostics' | 'trust' | 'events' | 'photos' | 'locate' | null;

const fail = (error: unknown) => {
  const raw = error instanceof Error ? error.message : String(error);
  try { const parsed = JSON.parse(raw); return parsed.error || parsed.message || parsed.code || raw; } catch { return raw; }
};
const when = (value?: string | null) => (value ? new Date(value).toLocaleString() : '—');

/**
 * More actions for one device on the Protection Center. Every action reuses the route that already owns it (commands go through POST /devices/:id/commands, the one
 * authorization path); what the device cannot do right now is disabled with the reason on hover, taken from the server's capability list, not guessed here.
 */
export function ProtectionMoreMenu({device, className, onOpenDetails, onChanged}: {device: {id: string; name: string}; className: string; onOpenDetails: (id: string) => void; onChanged: () => void}) {
  const router = useRouter();
  const [caps, setCaps] = useState<Caps | null>(null);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [sheet, setSheet] = useState<Sheets>(null);
  const [blocked, setBlocked] = useState<{title: string; reason: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const toggle = (group: string) => {
    setCollapsed(current => ({...current, [group]: !current[group]}));
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); // the menu changed height: let it re-fit the screen
  };
  const id = encodeURIComponent(device.id);

  const loadCaps = useCallback(() => {
    liveRequest<{actions: Caps}>(`/devices/${id}/security/capabilities`).then(result => setCaps(result.actions)).catch(() => setCaps(null));
  }, [id]);
  useEffect(() => { loadCaps(); }, [loadCaps]);

  // Alarm and wipe are never offered, whether or not the capability list has loaded.
  const fixed: Caps = {
    playAlarm: {supported: false, reason: 'Alarm delivery has not been certified for this release.'},
  };
  const effective: Caps = {...(caps || {}), ...fixed};
  const cap = (key: string): Cap | undefined => effective[key];
  async function run(task: () => Promise<unknown>, done: string) {
    setBusy(true);
    try { await task(); toast.success(done); setDialog(null); onChanged(); loadCaps(); }
    catch (error) { toast.error(describeCommandError(error)); }
    finally { setBusy(false); }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`More actions for ${device.name}`} title="More actions" className={className}><MoreHorizontal className="h-4 w-4" /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 border border-[#1c4262]! bg-[#071c31]! p-1 text-slate-100!">
          <DropdownMenuLabel className="bg-transparent! px-2 py-1.5 text-sm! text-white!">Device Actions<span className="block text-xs font-normal text-slate-400">{device.name}</span></DropdownMenuLabel>
          <Sep /><Group title="Device Management" open={!collapsed.device} onToggle={() => toggle('device')} />
          {!collapsed.device ? (
          <>
          <Item caps={effective} onBlocked={setBlocked} icon={Info} label="Device Details" onClick={() => onOpenDetails(device.id)} />
          <Item caps={effective} onBlocked={setBlocked} icon={Pencil} label="Rename Device" onClick={() => setDialog('rename')} />
          <Item caps={effective} onBlocked={setBlocked} icon={ScanLine} label="Run Security Scan" capKey="securityScan" onClick={() => setDialog('scan')} />
          <Item caps={effective} onBlocked={setBlocked} icon={Stethoscope} label="Device Diagnostics" onClick={() => setSheet('diagnostics')} />
          <Item caps={effective} onBlocked={setBlocked} icon={BadgeCheck} label="Device Trust Status" onClick={() => setSheet('trust')} />
          <Item caps={effective} onBlocked={setBlocked} icon={History} label="Security Activity Log" onClick={() => setSheet('events')} />
          </>
          ) : null}
          <Sep /><Group title="Protection & Recovery" open={!collapsed.protection} onToggle={() => toggle('protection')} />
          {!collapsed.protection ? (
          <>
          <Item caps={effective} onBlocked={setBlocked} icon={LocateFixed} label="Locate Device" capKey="locate" onClick={() => setSheet('locate')} />
          <Item caps={effective} onBlocked={setBlocked} icon={Lock} label="Lock Device" capKey="lock" onClick={() => setDialog('lock')} />
          <Item caps={effective} onBlocked={setBlocked} icon={ShieldAlert} label="Activate Lost Mode" capKey="lostMode" onClick={() => setDialog('lost')} />
          <Item caps={effective} onBlocked={setBlocked} icon={Siren} label="Play Alarm" capKey="playAlarm" onClick={() => undefined} />
          <Item caps={effective} onBlocked={setBlocked} icon={CloudUpload} label="Backup Now" capKey="backupNow" onClick={() => setDialog('backup')} />
          <Item caps={effective} onBlocked={setBlocked} icon={RefreshCw} label="Refresh Device Status" onClick={() => { onChanged(); loadCaps(); toast.success('Showing the latest status the device has reported.'); }} />
          </>
          ) : null}
          <Sep /><Group title="Ownership & Evidence" open={!collapsed.ownership} onToggle={() => toggle('ownership')} />
          {!collapsed.ownership ? (
          <>
          <Item caps={effective} onBlocked={setBlocked} icon={ImageIcon} label="Ownership Photos" onClick={() => setSheet('photos')} />
          <Item caps={effective} onBlocked={setBlocked} icon={FileKey} label="Generate Ownership Proof" onClick={() => setDialog('proof')} />
          <Item caps={effective} onBlocked={setBlocked} icon={Download} label="Export Security Report" onClick={() => void run(async () => {
            const response = await fetch(buildLiveApiUrl(`/devices/${id}/security/report`), {credentials: 'same-origin'});
            if (!response.ok) throw new Error(await response.text());
            const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a');
            a.href = url; a.download = `${device.name.replace(/[^\w-]+/g, '-')}-security-report.json`; a.click(); URL.revokeObjectURL(url);
          }, 'Security report downloaded.')} />
          <Item caps={effective} onBlocked={setBlocked} icon={Users} label="Manage Device Sharing" onClick={() => router.push('/sharing')} />
          <Item caps={effective} onBlocked={setBlocked} icon={ArrowRightLeft} label="Transfer Ownership" capKey="transfer" onClick={() => setDialog('transfer')} />
          </>
          ) : null}
          <Sep /><Group title="Danger Zone" open={!collapsed.danger} onToggle={() => toggle('danger')} />
          {!collapsed.danger ? (
          <>
          <Item caps={effective} onBlocked={setBlocked} icon={ShieldCheck} label="Prevent Wipe" capKey="preventWipe" onClick={() => setDialog('prevent')} />
          <Item caps={effective} onBlocked={setBlocked} icon={Eraser} label="Remote Wipe" capKey="remoteWipe" danger onClick={() => setDialog('wipe')} />
          <Item caps={effective} onBlocked={setBlocked} icon={Trash2} label="Remove Device" danger onClick={() => setDialog('remove')} />
        
          </>
          ) : null}</DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={blocked !== null} onOpenChange={next => { if (!next) setBlocked(null); }}>
        <DialogContent className="max-w-md border-slate-800 bg-[#071426] text-white">
          <DialogHeader><DialogTitle>{blocked?.title} needs this device enrolled</DialogTitle></DialogHeader>
          <p className="mt-2 text-sm text-slate-300">{device.name} has not proved its hardware key to iSaveCloud yet, so the server will not send it remote commands. This protects you: nobody can lock or locate a device that is not verified as yours.</p>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-xs text-slate-300"><li>Open iSaveCloud on {device.name}, signed in to this account.</li><li>Go to Recovery, choose this device, and tap Enrollment.</li><li>Confirm your two-step code. Then come back here and reopen More.</li></ol>
          <div className="mt-4 flex justify-end"><button type="button" onClick={() => setBlocked(null)} className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-500">Got it</button></div>
        </DialogContent>
      </Dialog>
      <RenameDialog open={dialog === 'rename'} device={device} busy={busy} onClose={() => setDialog(null)} onSave={name => run(() => liveRequest(`/devices/${id}/rename`, {method: 'PATCH', body: JSON.stringify({name})}), 'Device renamed.')} />
      <ScanDialog open={dialog === 'scan'} busy={busy} onClose={() => setDialog(null)} onStart={mode => run(() => liveRequest(`/devices/${id}/security-scan`, {method: 'POST', body: JSON.stringify({scanMode: mode})}), 'Diagnostics requested. The device reports back when it has run them.')} />
      <ConfirmDialog open={dialog === 'lock'} title="Lock this device?" busy={busy} confirm="Lock device" onClose={() => setDialog(null)}
        body={`This asks ${device.name} to lock the next time it checks in. You may be asked to confirm your two-step code. The request is queued; it is not locked until the device reports it.`}
        onConfirm={() => run(() => sendDeviceCommand(device.id, 'REMOTE_LOCK', 'Lock requested from the Protection Center'), 'Lock requested. It runs when the device next checks in.')} />
      <ConfirmDialog open={dialog === 'backup'} title="Back up this device now?" busy={busy} confirm="Start backup" onClose={() => setDialog(null)}
        body="Asks the device to start an encrypted backup. If one is already waiting, you will get that one instead of a second."
        onConfirm={() => run(() => sendDeviceCommand(device.id, 'BACKUP_DEVICE', 'Backup requested from the Protection Center'), 'Backup requested.')} />
      <ConfirmDialog open={dialog === 'prevent'} title="Turn on Prevent Wipe?" busy={busy} confirm="Request Prevent Wipe" onClose={() => setDialog(null)}
        body={`Asks ${device.name} to block the supported reset paths. It works only on a managed device, takes effect only when the device confirms it with a signed receipt, and cannot stop every hardware or recovery-mode reset. You will be asked to confirm your two-step code.`}
        onConfirm={() => run(() => postPatps(device.id, 'prevent-wipe', {}), 'Prevent Wipe requested. It is active only when the device confirms it.')} />
      <WipeDialog open={dialog === 'wipe'} device={device} busy={busy} onClose={() => setDialog(null)} onWipe={(typed, caseId) => run(() => postPatps(device.id, 'remote-wipe', {typedConfirmation: typed, recoveryCaseId: caseId}), 'Wipe requested. It is done only when the device sends a signed receipt that the operating system erased it.')} />
      <RemoveDialog open={dialog === 'remove'} device={device} busy={busy} onClose={() => setDialog(null)} onRemove={() => run(() => liveRequest(`/devices/${id}`, {method: 'DELETE'}), 'Device removed.')} />
      <ProofDialog open={dialog === 'proof'} deviceId={device.id} onClose={() => setDialog(null)} />
      <Dialog open={dialog === 'transfer'} onOpenChange={open => { if (!open) setDialog(null); }}>
        <DialogContent className="max-w-xl border-slate-800 bg-[#071426] text-white"><DialogHeader><DialogTitle>Transfer ownership</DialogTitle></DialogHeader><OwnershipTransferPanel deviceId={device.id} deviceName={device.name} /></DialogContent>
      </Dialog>

      <DataSheet open={sheet === 'diagnostics'} title="Device Diagnostics" path={`/devices/${id}/diagnostics`} onClose={() => setSheet(null)} render={(d: any) => (
        <dl className="space-y-2 text-xs">
          <Row k="Battery" v={d.lastHeartbeat?.battery != null ? `${d.lastHeartbeat.battery}%` : 'Not reported'} />
          <Row k="Battery health" v={d.batteryHealth || 'Not reported'} />
          <Row k="Storage used" v={d.storageUsedGb != null && d.storageTotalGb != null ? `${d.storageUsedGb} of ${d.storageTotalGb} GB` : 'Not reported'} />
          <Row k="Last heartbeat" v={when(d.lastHeartbeat?.createdAt)} />
          <Row k="Network" v={d.lastHeartbeat?.network || 'Not reported'} />
          <Row k="Monitoring" v={d.monitoringEnabled ? 'Switched on' : 'Off'} />
        </dl>)} />
      <DataSheet open={sheet === 'trust'} title="Device Trust Status" path={`/devices/${id}/protection`} onClose={() => setSheet(null)} render={(d: any) => (
        <dl className="space-y-2 text-xs">
          <Row k="R6 hardware-key attestation" v={d.trust?.attestedAt ? `Attested ${when(d.trust.attestedAt)}` : 'Not enrolled'} />
          <Row k="R7 trust state" v={d.trust ? d.trust.state : 'No trust record'} />
          <Row k="Currently verified" v={d.trust?.verified ? 'Yes' : 'No'} />
          <Row k="Risk score" v={d.trust ? `${d.trust.riskScore} / 100 (lower is better)` : '—'} />
          <Row k="Last verified" v={when(d.trust?.lastVerifiedAt)} />
          <Row k="Ownership dispute" v={d.openDispute ? 'Open' : 'None'} />
          {!d.trust ? <p className="pt-2 text-slate-400">This device has not proved its hardware key yet, so remote Lock, Locate and Backup are unavailable until it is enrolled.</p> : null}
        </dl>)} />
      <DataSheet open={sheet === 'events'} title="Security Activity Log" path={`/devices/${id}/protection/events`} onClose={() => setSheet(null)} render={(d: any) => (
        d.items?.length ? <ul className="divide-y divide-[#173752] text-xs">{d.items.map((e: any) => <li key={e.id} className="py-2"><b className="block break-words">{String(e.action).replace(/_/g, ' ').toLowerCase()}</b><span className="text-slate-400">{when(e.at)} · {String(e.severity).toLowerCase()}</span></li>)}</ul>
          : <p className="text-xs text-slate-400">No security events recorded for this device. Display and language preference changes are in Activity &amp; Audit.</p>)} />
      <PhotosSheet open={sheet === 'photos'} deviceId={device.id} onClose={() => setSheet(null)} />
      <LocateSheet open={sheet === 'locate'} deviceId={device.id} support={cap('locate')} onClose={() => setSheet(null)} />
      <LostModeDialog open={dialog === 'lost'} busy={busy} deviceName={device.name} onClose={() => setDialog(null)}
        onActivate={(message, callbackNumber) => run(() => sendDeviceCommand(device.id, 'LOST_MODE', 'Lost Mode requested from the Protection Center', {...(message ? {message} : {}), ...(callbackNumber ? {callbackNumber} : {})}), 'Lost Mode requested. It starts when the device next checks in.')} />
    </>
  );
}

// Defined at module level so the menu items keep their identity between renders (defining them inside the menu re-created them on every render).
function Item({icon: Icon, label, capKey, onClick, danger, caps, onBlocked}: {icon: any; label: string; capKey?: string; onClick: () => void; danger?: boolean; caps: Caps | null; onBlocked: (info: {title: string; reason: string}) => void}) {
  const c = capKey ? caps?.[capKey] : undefined;
  const unsupported = Boolean(c && !c.supported);
  // "Needs enrolment" is something you can fix, so it stays a live button that explains what to do. Only things this release can never do are faded out.
  const fixable = unsupported && /enrol/i.test(c?.reason || '');
  const faded = unsupported && !fixable;
  return (
    <DropdownMenuItem onClick={fixable ? () => onBlocked({title: label, reason: c?.reason || ''}) : onClick} disabled={faded} title={unsupported ? c?.reason || 'Not available' : undefined}
      className={`gap-2 bg-transparent! hover:bg-white/10! disabled:cursor-not-allowed disabled:opacity-45 ${danger ? 'text-red-400!' : 'text-slate-100!'}`}>
      <Icon className={`h-4 w-4 ${danger ? 'text-red-400' : 'text-blue-300'}`} />{label}
      {fixable ? <span className="ml-auto rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">Enrol first</span> : null}
    </DropdownMenuItem>
  );
}
function Group({title, open, onToggle}: {title: string; open: boolean; onToggle: () => void}) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center justify-between rounded-sm px-2 pb-1 pt-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-200">
      {title}<ChevronUp className={`h-3.5 w-3.5 transition-transform ${open ? '' : 'rotate-180'}`} />
    </button>
  );
}
function Sep() { return <DropdownMenuSeparator className="bg-[#173752]!" />; }

function Row({k, v}: {k: string; v: React.ReactNode}) { return <div className="flex justify-between gap-3"><dt className="text-slate-400">{k}</dt><dd className="text-right text-slate-100">{v}</dd></div>; }

/** Loads one read-only endpoint when opened and renders it in a side panel, with loading and error states. */
function DataSheet({open, title, path, render, onClose}: {open: boolean; title: string; path: string; render: (data: any) => React.ReactNode; onClose: () => void}) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setData(null); setError('');
    if (!open) return;
    let alive = true;
    liveRequest<any>(path).then(value => { if (alive) setData(value ?? {}); }).catch(e => { if (alive) setError(fail(e)); });
    return () => { alive = false; };
  }, [open, path]);
  return <SideSheet open={open} onOpenChange={next => { if (!next) onClose(); }} title={title}><div className="p-4">{error ? <p className="text-sm text-red-400">{error}</p> : data === null ? <p className="text-sm text-slate-400">Loading…</p> : render(data)}</div></SideSheet>;
}

function PhotosSheet({open, deviceId, onClose}: {open: boolean; deviceId: string; onClose: () => void}) {
  const [urls, setUrls] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setUrls(null); setError('');
    if (!open) return;
    let alive = true; const made: string[] = [];
    (async () => {
      try {
        const list = await liveRequest<Array<{id: string}>>(`/devices/${encodeURIComponent(deviceId)}/photos`);
        for (const photo of list) {
          const response = await fetch(buildLiveApiUrl(`/devices/${encodeURIComponent(deviceId)}/photos/${photo.id}`), {credentials: 'same-origin', cache: 'no-store'});
          if (response.ok) made.push(URL.createObjectURL(await response.blob()));
        }
        if (alive) setUrls([...made]);
      } catch (e) { if (alive) setError(fail(e)); }
    })();
    return () => { alive = false; made.forEach(url => URL.revokeObjectURL(url)); };
  }, [open, deviceId]);
  return (
    <SideSheet open={open} onOpenChange={next => { if (!next) onClose(); }} title="Ownership Photos" description="Private to you. Only you can see these.">
      <div className="p-4">{error ? <p className="text-sm text-red-400">{error}</p> : urls === null ? <p className="text-sm text-slate-400">Loading…</p> : urls.length
        ? <div className="grid grid-cols-2 gap-2">{urls.map(url => /* eslint-disable-next-line @next/next/no-img-element */ <img key={url} src={url} alt="Ownership photo" className="aspect-square w-full rounded-lg object-cover" />)}</div>
        : <p className="text-xs text-slate-400">No ownership photos yet. Add them from the iSaveCloud mobile app (Recovery &gt; Photos).</p>}</div>
    </SideSheet>
  );
}

const dark = 'max-w-md border-slate-800 bg-[#071426] text-white';
function Footer({busy, confirm, onClose, onConfirm, danger, disabled}: {busy: boolean; confirm: string; onClose: () => void; onConfirm: () => void; danger?: boolean; disabled?: boolean}) {
  return <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border border-[#245078] px-3 py-2 text-sm text-slate-200 hover:bg-white/5">Cancel</button><button type="button" disabled={busy || disabled} onClick={onConfirm} className={`rounded-lg px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 ${danger ? 'bg-red-600 hover:bg-red-500' : 'bg-blue-600 hover:bg-blue-500'}`}>{busy ? 'Working…' : confirm}</button></div>;
}
function ConfirmDialog({open, title, body, confirm, busy, onClose, onConfirm}: {open: boolean; title: string; body: string; confirm: string; busy: boolean; onClose: () => void; onConfirm: () => void}) {
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}><DialogContent className={dark}><DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader><p className="mt-2 text-sm text-slate-300">{body}</p><Footer busy={busy} confirm={confirm} onClose={onClose} onConfirm={onConfirm} /></DialogContent></Dialog>;
}
function RenameDialog({open, device, busy, onClose, onSave}: {open: boolean; device: {name: string}; busy: boolean; onClose: () => void; onSave: (name: string) => void}) {
  const [name, setName] = useState(device.name);
  useEffect(() => { if (open) setName(device.name); }, [open, device.name]);
  const clean = name.trim();
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}><DialogContent className={dark}><DialogHeader><DialogTitle>Rename device</DialogTitle></DialogHeader>
    <input value={name} maxLength={80} autoFocus onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && clean && clean !== device.name) onSave(clean); }} className="mt-3 w-full rounded-md border border-[#245078] bg-[#07182a] px-3 py-2 text-sm text-white" />
    <Footer busy={busy} confirm="Save name" onClose={onClose} onConfirm={() => onSave(clean)} disabled={!clean || clean === device.name} /></DialogContent></Dialog>;
}
function ScanDialog({open, busy, onClose, onStart}: {open: boolean; busy: boolean; onClose: () => void; onStart: (mode: string) => void}) {
  const [mode, setMode] = useState('QUICK');
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}><DialogContent className={dark}><DialogHeader><DialogTitle>Run security diagnostics</DialogTitle></DialogHeader>
    <p className="mt-2 text-sm text-slate-300">Asks the device to check the security indicators it supports. This is not a full antivirus scan.</p>
    <select value={mode} onChange={e => setMode(e.target.value)} className="mt-3 w-full rounded-md border border-[#245078] bg-[#07182a] px-3 py-2 text-sm text-white"><option value="QUICK">Quick diagnostics</option><option value="FULL">Extended diagnostics</option></select>
    <Footer busy={busy} confirm="Start diagnostics" onClose={onClose} onConfirm={() => onStart(mode)} /></DialogContent></Dialog>;
}
function RemoveDialog({open, device, busy, onClose, onRemove}: {open: boolean; device: {name: string}; busy: boolean; onClose: () => void; onRemove: () => void}) {
  const [typed, setTyped] = useState('');
  useEffect(() => { if (open) setTyped(''); }, [open]);
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}><DialogContent className={dark}><DialogHeader><DialogTitle>Remove this device?</DialogTitle></DialogHeader>
    <p className="mt-2 text-sm text-slate-300">This deregisters {device.name} from your account. Its protection, recovery and remote actions stop. Type the device name to confirm.</p>
    <input value={typed} onChange={e => setTyped(e.target.value)} placeholder={device.name} className="mt-3 w-full rounded-md border border-[#245078] bg-[#07182a] px-3 py-2 text-sm text-white" />
    <Footer busy={busy} confirm="Remove device" danger onClose={onClose} onConfirm={onRemove} disabled={typed.trim() !== device.name} /></DialogContent></Dialog>;
}
function ProofDialog({open, deviceId, onClose}: {open: boolean; deviceId: string; onClose: () => void}) {
  const [state, setState] = useState<{busy: boolean; code?: string; error?: string}>({busy: false});
  useEffect(() => { if (open) setState({busy: false}); }, [open]);
  async function generate() {
    setState({busy: true});
    try { const proof = await deviceMoreApi.ownershipProof(deviceId); setState({busy: false, code: proof.proofCode}); }
    catch (e) { setState({busy: false, error: fail(e)}); }
  }
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}><DialogContent className={dark}><DialogHeader><DialogTitle>Ownership proof</DialogTitle></DialogHeader>
    <p className="mt-2 text-sm text-slate-300">Creates an ownership proof code for this device that you can share with police or an insurer.</p>
    {state.code ? <p className="mt-3 break-all rounded-md border border-[#245078] bg-[#07182a] p-3 font-mono text-sm">{state.code}</p> : null}
    {state.error ? <p className="mt-3 text-sm text-red-400">{state.error}</p> : null}
    <Footer busy={state.busy} confirm={state.code ? 'Generate again' : 'Generate proof'} onClose={onClose} onConfirm={() => void generate()} /></DialogContent></Dialog>;
}

type Fix = {lat: number; lng: number; recordedAt: string} | null;
/** Asks for a fresh location, then watches for the device's answer (every 5 seconds, for up to two minutes). Shows the last known position meanwhile. */
function LocateSheet({open, deviceId, support, onClose}: {open: boolean; deviceId: string; support?: Cap; onClose: () => void}) {
  const [fix, setFix] = useState<Fix | undefined>(undefined);
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const id = encodeURIComponent(deviceId);
  const load = useCallback(async () => {
    try { const value = await liveRequest<Fix>(`/devices/${id}/location`); setFix(value && value.lat != null ? value : null); return value; } catch { setFix(null); return null; }
  }, [id]);
  useEffect(() => { setFix(undefined); setWaitingSince(null); setNote(''); if (open) void load(); }, [open, load]);
  useEffect(() => {
    if (!open || waitingSince === null) return;
    const timer = window.setInterval(async () => {
      const value = await load();
      if (value && new Date(value.recordedAt).getTime() > waitingSince) { setWaitingSince(null); setNote('Location updated.'); }
      else if (Date.now() - waitingSince > 120000) { setWaitingSince(null); setNote('No update yet. The device reports its position when it next checks in; this page will show it when you reopen it.'); }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [open, waitingSince, load]);
  async function request() {
    setBusy(true); setNote('');
    try { await sendDeviceCommand(deviceId, 'LOCATE_DEVICE', 'Location requested from the Protection Center'); setWaitingSince(Date.now()); }
    catch (error) { setNote(describeCommandError(error)); }
    finally { setBusy(false); }
  }
  const unavailable = support?.supported === false;
  return (
    <SideSheet open={open} onOpenChange={next => { if (!next) onClose(); }} title="Locate Device">
      <div className="space-y-3 p-4 text-xs">
        {fix === undefined ? <p className="text-slate-400">Loading…</p> : fix ? <>
          <Row k="Last known position" v={`${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}`} /><Row k="Reported" v={when(fix.recordedAt)} />
          <a className="block rounded-lg border border-[#245078] px-3 py-2 text-center text-blue-200 hover:bg-white/5" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${fix.lat}&mlon=${fix.lng}#map=16/${fix.lat}/${fix.lng}`}>Open map at this position</a>
        </> : <p className="text-slate-400">No location has been reported by this device yet.</p>}
        {waitingSince !== null ? <p className="flex items-center gap-2 text-amber-300"><RefreshCw className="h-3.5 w-3.5 animate-spin" />Waiting for the device to report its position…</p> : null}
        {note ? <p className={/updated/i.test(note) ? 'text-green-400' : 'text-amber-300'}>{note}</p> : null}
        {unavailable ? <p className="text-slate-400">{support?.reason}</p> : null}
        <button type="button" disabled={busy || unavailable || waitingSince !== null} onClick={() => void request()} className="w-full rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white hover:bg-blue-500 disabled:opacity-50">{busy ? 'Requesting…' : 'Request a fresh location'}</button>
      </div>
    </SideSheet>
  );
}

function LostModeDialog({open, busy, deviceName, onClose, onActivate}: {open: boolean; busy: boolean; deviceName: string; onClose: () => void; onActivate: (message: string, callbackNumber: string) => void}) {
  const [message, setMessage] = useState('');
  const [callback, setCallback] = useState('');
  useEffect(() => { if (open) { setMessage(''); setCallback(''); } }, [open]);
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}><DialogContent className={dark}><DialogHeader><DialogTitle>Activate Lost Mode?</DialogTitle></DialogHeader>
    <p className="mt-2 text-sm text-slate-300">Asks {deviceName} to lock and show your message. You may be asked to confirm your two-step code. It starts when the device next checks in. For a full recovery case, use Recovery.</p>
    <label className="mt-3 block text-xs text-slate-300">Message on the screen (optional)<textarea value={message} maxLength={200} onChange={e => setMessage(e.target.value)} rows={3} placeholder="This phone is lost. Please call me." className="mt-1 w-full rounded-md border border-[#245078] bg-[#07182a] px-3 py-2 text-sm text-white" /></label>
    <label className="mt-2 block text-xs text-slate-300">Phone number to call (optional)<input value={callback} maxLength={32} onChange={e => setCallback(e.target.value)} inputMode="tel" className="mt-1 w-full rounded-md border border-[#245078] bg-[#07182a] px-3 py-2 text-sm text-white" /></label>
    <Footer busy={busy} confirm="Activate Lost Mode" danger onClose={onClose} onConfirm={() => onActivate(message.trim(), callback.trim())} /></DialogContent></Dialog>;
}

async function postPatps(deviceId: string, path: 'prevent-wipe' | 'remote-wipe', body: Record<string, string>) {
  return liveRequest(`/devices/${encodeURIComponent(deviceId)}/patps/${path}`, {method: 'POST', headers: {'Idempotency-Key': `web-${path}-${crypto.randomUUID()}`}, body: JSON.stringify(body)});
}

/** Remote Wipe: irreversible. Needs the exact typed confirmation and the open recovery case (found automatically). The server re-checks everything and the result is only "requested". */
function WipeDialog({open, device, busy, onClose, onWipe}: {open: boolean; device: {id: string; name: string}; busy: boolean; onClose: () => void; onWipe: (typed: string, caseId: string) => void}) {
  const [typed, setTyped] = useState('');
  const [caseId, setCaseId] = useState<string | null>(null);
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    setTyped(''); setCaseId(null); setLooked(false);
    if (!open) return;
    let alive = true;
    liveRequest<{recoveryCase: {id: string} | null}>(`/patps/devices/${encodeURIComponent(device.id)}`).then(r => { if (alive) { setCaseId(r.recoveryCase?.id ?? null); setLooked(true); } }).catch(() => { if (alive) setLooked(true); });
    return () => { alive = false; };
  }, [open, device.id]);
  const phrase = `WIPE ${device.name}`;
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}><DialogContent className={dark}><DialogHeader><DialogTitle>Erase this device?</DialogTitle></DialogHeader>
    <p className="mt-2 text-sm text-red-300">This permanently erases {device.name}. It cannot be undone.</p>
    <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-300"><li>Needs a recovery case for this device with its evidence preserved{looked ? (caseId ? ` (found: ${caseId.slice(0, 8)}…).` : ' (none found).') : '.'}</li><li>Needs a recent, completed, encrypted backup.</li><li>You will be asked for your two-step code.</li><li>It is done only when the device sends a receipt, signed with its hardware key, that the operating system erased it. Until then it is only requested.</li></ul>
    <p className="mt-3 text-xs text-slate-400">Type <b className="text-white">{phrase}</b> to confirm.</p>
    <input value={typed} onChange={e => setTyped(e.target.value)} placeholder={phrase} className="mt-1 w-full rounded-md border border-red-900 bg-[#07182a] px-3 py-2 text-sm text-white" />
    <Footer busy={busy} confirm="Erase device" danger onClose={onClose} onConfirm={() => caseId && onWipe(typed, caseId)} disabled={typed !== phrase || !caseId} /></DialogContent></Dialog>;
}
