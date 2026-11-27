'use client';

import React, {useCallback, useEffect, useState} from 'react';
import {Archive, KeyRound, ShieldCheck} from 'lucide-react';
import {toast} from 'sonner';
import {SideSheet} from '@/components/ui/side-sheet';
import {Dialog, DialogContent, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {liveRequest} from '@/lib/live-api-client';
import {describeCommandError} from '@/features/protection/device-command';

type CapabilityEntry = {status: 'verified' | 'reported' | 'unsupported' | 'unknown'; reported: boolean | null; verified: boolean; note: string | null};
export type Overview = {
  deviceId: string;
  ownership: {state: string; version: number; verifiedAt: string | null; lastTransitionAt: string};
  recoveryCase: {id: string; type: string; status: string} | null;
  reported: boolean;
  capabilities: {reportedAt: string | null; platform: string | null; agentVersion: string | null; managementMode: string; attestation: 'verified' | 'stale_or_unverified' | 'not_enrolled'; capabilities: Record<string, CapabilityEntry>};
  evidenceSnapshots: Array<{id: string; recoveryCaseId: string | null; sha256: string; createdAt: string; counts: Record<string, number>}>;
  notes: string[];
};

const STATE_LABEL: Record<string, string> = {
  PENDING_VERIFICATION: 'Pending verification', ACTIVE: 'Active', MISSING_REPORTED: 'Reported missing', STOLEN_REPORTED: 'Reported stolen', RECOVERY_PENDING: 'Recovery pending',
  RECOVERED: 'Recovered', TRANSFER_PENDING: 'Transfer pending', REVOKED: 'Revoked', DISPUTED: 'Disputed',
};
const CAP_LABEL: Record<string, string> = {hardwareKey: 'Hardware key', remoteLock: 'Remote lock', remoteLocate: 'Remote locate', backup: 'Backup', resetProtection: 'Reset protection', tamperDetection: 'Tamper detection', secureBoot: 'Secure boot'};
const BADGE: Record<CapabilityEntry['status'], {text: string; cls: string}> = {
  verified: {text: 'Verified by server', cls: 'bg-green-500/15 text-green-300'},
  reported: {text: 'Reported by device', cls: 'bg-amber-500/15 text-amber-300'},
  unsupported: {text: 'Unsupported', cls: 'bg-slate-500/20 text-slate-300'},
  unknown: {text: 'Unknown', cls: 'bg-slate-600/20 text-slate-400'},
};

/** Hook shared by the sheet and by the Recovery buttons, so both use the same two backend calls. */
export function usePatps(deviceId?: string) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!deviceId) return;
    setError('');
    try { setData(await liveRequest<Overview>(`/patps/devices/${encodeURIComponent(deviceId)}`)); } catch (e) { setError(describeCommandError(e)); }
  }, [deviceId]);
  return {data, error, load};
}

export async function preserveEvidence(deviceId: string) {
  return liveRequest<{id: string; sha256: string; createdAt: string; counts: Record<string, number>}>(`/patps/devices/${encodeURIComponent(deviceId)}/evidence-snapshot`, {method: 'POST', body: '{}'});
}
export async function revokeDeviceAccess(deviceId: string) {
  return liveRequest<{revoked: boolean; keysRevoked: number; trustRevoked: number; commandsCancelled: number; next: string}>(`/patps/devices/${encodeURIComponent(deviceId)}/revoke-agent`, {method: 'POST', body: JSON.stringify({confirm: true})});
}

/**
 * Stolen Device Response Center: the ownership state (which follows the real recovery case), what the device can really do (claimed vs verified by the server),
 * the sealed evidence snapshots, and the two PATPS actions. Lock, Locate, Lost Mode and Backup stay in Available Actions (one command route, one policy).
 * The server asks for recent two-step verification for the snapshot and the revoke; the app's global prompt handles it.
 */
export function StolenDeviceResponseCenter({deviceId, open, onClose}: {deviceId?: string; open: boolean; onClose: () => void}) {
  const {data, error, load} = usePatps(deviceId);
  const [busy, setBusy] = useState('');
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  useEffect(() => { if (open) void load(); }, [open, load]);

  async function snapshot() {
    if (!deviceId) return;
    setBusy('snapshot');
    try { const result = await preserveEvidence(deviceId); toast.success(`Evidence preserved (${result.sha256.slice(0, 12)}…).`); await load(); }
    catch (e) { toast.error(describeCommandError(e)); }
    finally { setBusy(''); }
  }
  async function revoke() {
    if (!deviceId) return;
    setBusy('revoke');
    try { const result = await revokeDeviceAccess(deviceId); toast.success(result.next); setConfirmRevoke(false); await load(); }
    catch (e) { toast.error(describeCommandError(e)); }
    finally { setBusy(''); }
  }

  return (
    <>
      <SideSheet open={open} onOpenChange={next => { if (!next) onClose(); }} title="Stolen Device Response Center" description="What is recorded and what the device can really do">
        {error ? <p className="p-4 text-sm text-red-400">{error}</p> : !data ? <p className="p-4 text-sm text-slate-400">Loading…</p> : (
          <div className="space-y-5 p-4 text-xs">
            <section className="rounded-lg border border-[#1c4262] p-3">
              <p className="text-slate-400">Ownership state</p>
              <p className={`mt-0.5 text-base font-semibold ${data.reported ? 'text-red-300' : 'text-green-300'}`}>{STATE_LABEL[data.ownership.state] || data.ownership.state}</p>
              <p className="mt-1 text-slate-500">{data.recoveryCase ? `Following recovery case ${data.recoveryCase.id.slice(0, 8)}… (${data.recoveryCase.type.toLowerCase()}, ${data.recoveryCase.status.toLowerCase().replace(/_/g, ' ')}).` : 'No recovery case for this device.'} Changed {new Date(data.ownership.lastTransitionAt).toLocaleString()}.</p>
            </section>

            <section>
              <h3 className="mb-2 border-b border-[#173752] pb-1 text-xs font-semibold uppercase tracking-wide text-slate-300">What this device can do</h3>
              <p className="mb-2 text-slate-400">Attestation: <b className={data.capabilities.attestation === 'verified' ? 'text-green-300' : 'text-amber-300'}>{data.capabilities.attestation === 'verified' ? 'Verified' : data.capabilities.attestation === 'not_enrolled' ? 'Device not enrolled' : 'Out of date'}</b>{data.capabilities.reportedAt ? ` · agent reported ${new Date(data.capabilities.reportedAt).toLocaleString()}` : ' · the agent has not reported yet'}</p>
              <ul className="space-y-2">
                {Object.entries(data.capabilities.capabilities).map(([key, entry]) => (
                  <li key={key}>
                    <div className="flex items-center justify-between"><span className="text-slate-200">{CAP_LABEL[key] || key}</span><span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${BADGE[entry.status].cls}`}>{BADGE[entry.status].text}</span></div>
                    {entry.note ? <p className="text-[11px] text-slate-500">{entry.note}</p> : null}
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h3 className="mb-2 border-b border-[#173752] pb-1 text-xs font-semibold uppercase tracking-wide text-slate-300">Preserved evidence</h3>
              {data.evidenceSnapshots.length ? <ul className="space-y-1.5">{data.evidenceSnapshots.map(item => <li key={item.id} className="rounded-md border border-[#173752] p-2"><span className="text-slate-200">{new Date(item.createdAt).toLocaleString()}</span><span className="block break-all font-mono text-[10px] text-slate-500">sha256 {item.sha256}</span><span className="text-[11px] text-slate-400">{item.counts ? `${item.counts.locations ?? 0} locations · ${item.counts.commands ?? 0} commands · ${item.counts.securityEvents ?? 0} security events · ${item.counts.backups ?? 0} backups` : ''}</span></li>)}</ul> : <p className="text-slate-500">Nothing preserved yet.</p>}
              <button type="button" disabled={busy !== ''} onClick={() => void snapshot()} className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"><Archive className="h-4 w-4" />{busy === 'snapshot' ? 'Preserving…' : 'Preserve evidence now'}</button>
              <p className="mt-1 text-[11px] text-slate-500">Seals the cloud-side records (locations, commands, security events, backups). It reads nothing from the device. A sealed snapshot cannot be edited or deleted.</p>
            </section>

            <section>
              <h3 className="mb-2 border-b border-[#173752] pb-1 text-xs font-semibold uppercase tracking-wide text-red-300">Danger zone</h3>
              <button type="button" disabled={busy !== ''} onClick={() => setConfirmRevoke(true)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-700 bg-red-950/40 px-3 py-2 font-semibold text-red-300 hover:bg-red-950/60 disabled:opacity-50"><KeyRound className="h-4 w-4" />Revoke device access</button>
              <p className="mt-1 text-[11px] text-slate-500">Cuts this device off from remote commands. The device stays registered and must be enrolled again.</p>
            </section>

            <ul className="space-y-1 text-[11px] text-slate-500">{data.notes.map(note => <li key={note} className="flex gap-1.5"><ShieldCheck className="mt-0.5 h-3 w-3 shrink-0" />{note}</li>)}</ul>
          </div>
        )}
      </SideSheet>

      <Dialog open={confirmRevoke} onOpenChange={setConfirmRevoke}>
        <DialogContent className="max-w-md border-slate-800 bg-[#071426] text-white">
          <DialogHeader><DialogTitle>Revoke this device&apos;s access?</DialogTitle></DialogHeader>
          <p className="mt-2 text-sm text-slate-300">This revokes the device&apos;s hardware key and trust, and cancels any command still waiting for it. Lock, Locate, Lost Mode and Backup stop working until it is enrolled again. You will be asked to confirm your two-step code.</p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmRevoke(false)} className="rounded-lg border border-[#245078] px-3 py-2 text-sm text-slate-200 hover:bg-white/5">Cancel</button>
            <button type="button" disabled={busy === 'revoke'} onClick={() => void revoke()} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50">{busy === 'revoke' ? 'Revoking…' : 'Revoke access'}</button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
