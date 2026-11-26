'use client';

import Link from 'next/link';
import {useEffect, useState} from 'react';
import {FileText, ShieldCheck, ShieldQuestion} from 'lucide-react';
import {SideSheet} from '@/components/ui/side-sheet';
import {DeviceImage, deviceCategory} from '@/components/device-image';
import {liveRequest} from '@/lib/live-api-client';

type Details = {
  id: string; name: string; type?: string; model?: string; brand?: string; osFamily?: string; osVersion?: string; status: string; lastSyncAt?: string;
  secureDeviceId?: string; monitoringEnabled?: boolean; remoteLockEnabled?: boolean;
  registrationMetadata?: {registrationStatus?: string};
  commands?: Array<{command: string; status: string; completedAt?: string; result?: {success?: boolean}}>;
};
type Trust = {state: string; risk_score: number; attested_at?: string | null; last_verified_at?: string | null};
type Fix = {lat: number; lng: number; recordedAt: string} | null;
type Loaded = {details: Details; trust: Trust | null; fix: Fix};

const DAY = 24 * 60 * 60 * 1000;
const ago = (value?: string | null) => {
  if (!value) return 'Never';
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
};

/**
 * Read-only security overview for one device, opened from the eye button on the Protection Center. It shows only what the server actually knows: a setting
 * the device has never reported reads "Not verified", never a guess. Nothing here changes the device.
 */
export function DeviceSecuritySheet({deviceId, onClose}: {deviceId: string | null; onClose: () => void}) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [showId, setShowId] = useState(false);

  useEffect(() => {
    setData(null); setError(''); setShowId(false);
    if (!deviceId) return;
    let alive = true;
    const id = encodeURIComponent(deviceId);
    Promise.all([
      liveRequest<Details>(`/devices/${id}/details`),
      liveRequest<Trust>(`/r7/devices/${id}/trust`).catch(() => null), // 404 = the device has not been enrolled yet
      liveRequest<Fix>(`/devices/${id}/location`).catch(() => null),
    ]).then(([details, trust, fix]) => { if (alive) setData({details, trust, fix}); })
      .catch(() => { if (alive) setError('Could not load this device. Close the panel and try again.'); });
    return () => { alive = false; };
  }, [deviceId]);

  const d = data?.details; const trust = data?.trust ?? null;
  const verifiedAt = trust?.last_verified_at || trust?.attested_at;
  const verified = Boolean(trust && trust.state === 'verified' && verifiedAt && Date.now() - new Date(verifiedAt).getTime() < DAY);
  const online = d ? ['ONLINE', 'SYNCING', 'LOCKED'].includes(String(d.status).toUpperCase()) : false;
  const scan = d?.commands?.find(c => /SCAN/i.test(c.command) && (c.status === 'COMPLETED' || c.completedAt));

  const protection: Array<[string, string, boolean]> = d ? [
    ['Device encryption', 'Not verified', false],
    ['Screen lock protection', 'Not verified', false],
    ['Real-time monitoring', d.monitoringEnabled ? 'Enabled' : 'Not verified', Boolean(d.monitoringEnabled)],
    ['Device attestation', verified ? 'Verified' : 'Not verified', verified],
    ['Root detection', 'Not verified', false],
    ['SIM change monitoring', 'Not verified', false],
    ['Remote recovery capability', verified && d.remoteLockEnabled ? 'Ready' : 'Not verified', Boolean(verified && d.remoteLockEnabled)],
  ] : [];

  return (
    <SideSheet open={Boolean(deviceId)} onOpenChange={open => { if (!open) onClose(); }} title="Device Security Details">
      {error ? <p className="p-4 text-sm text-red-400">{error}</p> : !d ? <p className="p-4 text-sm text-slate-400">Loading…</p> : (
        <div className="space-y-5 p-4 text-sm">
          <div className="flex items-center gap-3">
            <DeviceImage deviceId={d.id} category={deviceCategory(d.type, d.osFamily)} className="h-16 w-16 rounded-lg bg-[#0a2640] object-contain p-1" />
            <div className="min-w-0">
              <p className="truncate text-base font-semibold">{d.name}</p>
              <p className="truncate text-xs text-slate-400">{[d.type, d.model].filter(Boolean).join(' · ')}</p>
              <p className={`mt-0.5 text-xs ${online ? 'text-green-400' : 'text-slate-400'}`}>● {online ? 'Online' : 'Offline'}</p>
              <p className={`flex items-center gap-1 text-xs ${verified ? 'text-green-400' : 'text-amber-400'}`}>
                {verified ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldQuestion className="h-3.5 w-3.5" />}{verified ? 'Protection verified' : 'Protection not yet verified'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-[#1c4262] p-3"><p className="text-xs text-slate-400">Security Score</p><p className="mt-1 text-lg font-semibold">—</p><p className="text-xs text-slate-500">{scan ? 'Scan completed' : 'Awaiting diagnostics'}</p></div>
            <div className="rounded-lg border border-[#1c4262] p-3"><p className="text-xs text-slate-400">Threat Status</p><p className="mt-1 text-lg font-semibold">{scan?.result?.success ? 'Clear' : 'Unknown'}</p><p className="text-xs text-slate-500">{scan ? 'Last scan finished' : 'No completed scan'}</p></div>
          </div>

          <Section title="Device Information">
            <Row label="Manufacturer" value={d.brand || '—'} />
            <Row label="Model" value={d.model || '—'} />
            <Row label="Operating system" value={[d.osFamily, d.osVersion].filter(Boolean).join(' ') || '—'} />
            <Row label="Device ID" value={showId ? <span className="font-mono text-xs">{d.secureDeviceId || '—'}</span> : <button type="button" className="text-blue-400 hover:underline" onClick={() => setShowId(true)}>View registered ID</button>} />
            <Row label="Last seen" value={ago(d.lastSyncAt)} />
            <Row label="Registration status" value={(d.registrationMetadata?.registrationStatus || 'DRAFT').toLowerCase().replace(/^./, c => c.toUpperCase())} />
          </Section>

          <Section title="Security & Protection">
            {protection.map(([label, value, good]) => <Row key={label} label={label} value={<span className={good ? 'text-green-400' : 'text-slate-500'}>{value}</span>} icon={good} />)}
          </Section>

          <Section title="Location & Recovery">
            <Row label="Last known location" value={data?.fix ? `${data.fix.lat.toFixed(4)}, ${data.fix.lng.toFixed(4)} · ${ago(data.fix.recordedAt)}` : 'Unavailable'} />
            <Row label="Registration location" value={<Link className="text-blue-400 hover:underline" href={`/devices?device=${encodeURIComponent(d.id)}`}>View record</Link>} />
            <Row label="Lost Mode" value={<Link className="text-blue-400 hover:underline" href="/recovery">Check status</Link>} />
          </Section>

          <Link href="/settings" className="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-500"><FileText className="h-4 w-4" />View Full Security Report</Link>
        </div>
      )}
    </SideSheet>
  );
}

function Section({title, children}: {title: string; children: React.ReactNode}) {
  return <section><h3 className="mb-2 border-b border-[#173752] pb-1 text-xs font-semibold uppercase tracking-wide text-slate-300">{title}</h3><div className="space-y-2">{children}</div></section>;
}
function Row({label, value, icon}: {label: string; value: React.ReactNode; icon?: boolean}) {
  return <div className="flex items-center justify-between gap-3 text-xs"><span className="flex items-center gap-2 text-slate-300">{icon !== undefined ? <ShieldCheck className={`h-3.5 w-3.5 ${icon ? 'text-green-400' : 'text-slate-600'}`} /> : null}{label}</span><span className="text-right text-slate-200">{value}</span></div>;
}
