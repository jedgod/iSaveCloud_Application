'use client';

import {FileText, MapPin, ShieldCheck, XCircle} from 'lucide-react';
import type {RecoveryCase} from '../types/recovery.types';
import {EvidenceTimeline} from './EvidenceTimeline';

type RecoveryCaseCardProps = {
  recoveryCase: RecoveryCase;
  onRecovered: () => Promise<void> | void;
  onClose: () => Promise<void> | void;
  onGenerateReport: () => Promise<void> | void;
};

export function RecoveryCaseCard({
  recoveryCase,
  onRecovered,
  onClose,
  onGenerateReport,
}: RecoveryCaseCardProps): React.JSX.Element {
  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-5 shadow-xl shadow-slate-950/20">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-cyan-300">
            {recoveryCase.type}
          </p>
          <h3 className="mt-2 text-xl font-black text-white">
            {recoveryCase.deviceId}
          </h3>
          <p className="mt-1 text-sm text-slate-400">
            Case ID: {recoveryCase.id}
          </p>
        </div>

        <span className="rounded-full border border-white/10 bg-slate-950/60 px-3 py-1 text-xs font-bold text-slate-200">
          {recoveryCase.status}
        </span>
      </div>

      <div className="mt-4 grid gap-3 text-sm text-slate-300">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-300" />
          Lost Mode command is managed by the recovery workflow.
        </div>
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-cyan-300" />
          Last known location is captured when the device has consented
          telemetry.
        </div>
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-amber-300" />
          Police report package can be generated from case evidence.
        </div>
      </div>

      {recoveryCase.description ? (
        <p className="mt-4 rounded-2xl border border-white/10 bg-slate-950/60 p-4 text-sm text-slate-300">
          {recoveryCase.description}
        </p>
      ) : null}

      <EvidenceTimeline evidence={recoveryCase.evidence ?? []} />

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void onGenerateReport()}
          className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-3 py-2 text-sm font-black text-slate-950">
          <FileText className="h-4 w-4" />
          Police Report
        </button>
        <button
          type="button"
          onClick={() => void onRecovered()}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm font-semibold text-slate-200">
          <ShieldCheck className="h-4 w-4" />
          Mark Recovered
        </button>
        <button
          type="button"
          onClick={() => void onClose()}
          className="inline-flex items-center gap-2 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm font-semibold text-red-100">
          <XCircle className="h-4 w-4" />
          Close Case
        </button>
      </div>
    </article>
  );
}
