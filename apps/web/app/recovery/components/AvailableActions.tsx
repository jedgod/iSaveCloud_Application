'use client';

import React, {useState} from 'react';
import {
  Archive,
  BadgeCheck,
  CheckCircle2,
  CloudUpload,
  Download,
  FileText,
  KeyRound,
  Lock,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  Volume2,
  XCircle,
  type LucideIcon,
} from 'lucide-react';

export type AvailableActionHandlers = {
  onLockDevice?: () => void;
  onEnableLostMode?: () => void;
  onRefreshLocation?: () => void;
  onNotifyContacts: () => void;
  onStopLostMode?: () => void;
  onBackupNow?: () => void;
  onPreserveEvidence?: () => void;
  onSyncSecurityStatus?: () => void;
  onRevokeAccess?: () => void;
  onOpenResponseCenter?: () => void;
  onMarkRecovered?: () => void;
  onDownloadPoliceReport: () => void;
  onDownloadEvidenceZip: () => void;
  onOpenCaseWorkspace?: () => void;
  onEditCase?: () => void;
};

type Tab = 'protect' | 'recovery';

/** A case is in Lost Mode while its status says so (the same rule the Recovery Workflow panel uses). */
export const isLostModeActive = (status?: string) => ['LOST_MODE_ACTIVE', 'LOCKED'].includes(String(status || '').toUpperCase());

/**
 * Recovery Center > Case Overview > Available Actions. Protect holds the remote and data actions, Recovery holds the case actions. Every button calls the same
 * handler the rest of the page already uses (one backend action, one authorization path); the ones this release cannot do are shown faded with the reason on hover.
 * Stop Lost Mode is a red high-risk control at the bottom: only active while Lost Mode is, and the server asks for recent two-step verification.
 */
export function AvailableActions({caseStatus, hasCase, hasDevice, busy, handlers}: {caseStatus?: string; hasCase: boolean; hasDevice: boolean; busy?: string; handlers: AvailableActionHandlers}) {
  const [tab, setTab] = useState<Tab>('protect');
  const lost = isLostModeActive(caseStatus);
  const noCase = hasCase ? undefined : 'There is no active recovery case.';
  const noDevice = hasDevice ? undefined : 'The case has no registered device.';

  return (
    <div>
      <div className="mb-3 flex items-center justify-between xl:mb-1.5">
        <h3 className="text-lg font-bold xl:text-sm">Available Actions</h3>
        <div role="tablist" aria-label="Action groups" className="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs">
          {(['protect', 'recovery'] as Tab[]).map(value => (
            <button key={value} role="tab" aria-selected={tab === value} type="button" onClick={() => setTab(value)}
              className={`rounded-md px-3 py-1 font-semibold capitalize transition ${tab === value ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'}`}>{value}</button>
          ))}
        </div>
      </div>

      {tab === 'protect' ? (
        <div className="space-y-2 xl:space-y-1">
          <Group title="Protection Actions" />
          <Row icon={Lock} title="Lock Device" onClick={handlers.onLockDevice} busy={busy === 'lock'} off={noCase || noDevice} />
          <Row icon={ShieldAlert} title="Enable Lost Mode" isNew onClick={handlers.onEnableLostMode} busy={busy === 'lost'} off={noCase || (lost ? 'Lost Mode is already active.' : undefined)} />
          <Row icon={RefreshCw} title="Refresh Location" onClick={handlers.onRefreshLocation} busy={busy === 'locate'} off={noCase || noDevice} />
          <Row icon={Volume2} title="Play Sound" onClick={undefined} off="Alarm delivery has not been certified for this release." />
          <Row icon={Users} title="Notify Trusted Contacts" onClick={handlers.onNotifyContacts} busy={busy === 'notify'} off={noCase} />
          <Group title="Data & Access Actions" />
          <Row icon={CloudUpload} title="Backup Now" isNew onClick={handlers.onBackupNow} busy={busy === 'backup'} off={noCase || noDevice} />
          <Row icon={Archive} title="Preserve Evidence" isNew onClick={handlers.onPreserveEvidence} busy={busy === 'preserve'} off={noCase} />
          <Row icon={KeyRound} title="Revoke Device Access" isNew onClick={handlers.onRevokeAccess} off={noCase || noDevice} />
          <Row icon={BadgeCheck} title="Sync Security Status" isNew onClick={handlers.onSyncSecurityStatus} busy={busy === 'sync'} off={noCase || noDevice} />
          <button type="button" onClick={handlers.onStopLostMode} disabled={!lost || busy === 'stop'} title={lost ? 'Asks for recent two-step verification and your confirmation' : noCase || 'Lost Mode is not active.'}
            className="mt-1 flex h-12 w-full items-center justify-between rounded-md border border-red-700 bg-red-950/40 px-4 text-sm text-red-400 transition hover:bg-red-950/60 disabled:cursor-not-allowed disabled:opacity-45 xl:h-9 xl:text-xs">
            <span className="flex items-center gap-3"><XCircle className="h-5 w-5" />{busy === 'stop' ? 'Stopping…' : 'Stop Lost Mode'}</span>
            <span className="text-xs">Requires verification</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2 xl:space-y-1">
          <Group title="Case Actions" />
          <Row icon={CheckCircle2} title="Mark Recovered" onClick={handlers.onMarkRecovered} off={noCase} />
          <Row icon={FileText} title="Generate Police Report" onClick={handlers.onDownloadPoliceReport} off={noCase} />
          <Row icon={Download} title="Download Evidence Package" onClick={handlers.onDownloadEvidenceZip} off={noCase} />
          <Row icon={ShieldCheck} title="Open Case Workspace" onClick={handlers.onOpenCaseWorkspace} off={noCase} />
          <Row icon={Pencil} title="Edit Case" onClick={handlers.onEditCase} off={noCase} />
          <Row icon={ShieldAlert} title="Response Center" onClick={handlers.onOpenResponseCenter} off={noCase || noDevice} />
        </div>
      )}
    </div>
  );
}

function Group({title}: {title: string}) {
  return <p className="pt-1 text-xs font-semibold text-slate-300 xl:pt-0.5 xl:text-[11px]">{title}</p>;
}

function Row({icon: Icon, title, isNew, onClick, busy, off}: {icon: LucideIcon; title: string; isNew?: boolean; onClick?: () => void; busy?: boolean; off?: string}) {
  const disabled = Boolean(off) || !onClick || Boolean(busy);
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={off || undefined} aria-busy={busy || undefined}
      className="flex h-12 w-full items-center justify-between rounded-md border border-slate-800 bg-slate-900/60 px-4 text-sm text-slate-100 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 xl:h-9 xl:text-xs">
      <span className="flex items-center gap-3">
        {busy ? <RefreshCw className="h-5 w-5 animate-spin text-cyan-300" /> : <Icon className="h-5 w-5 text-cyan-300" />}
        {title}
      </span>
      {isNew ? <span className="rounded bg-green-600 px-1.5 py-0.5 text-[10px] font-bold text-white">New</span> : null}
    </button>
  );
}
