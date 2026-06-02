'use client';

import {Clock3} from 'lucide-react';
import type {RecoveryEvidence} from '../types/recovery.types';

type EvidenceTimelineProps = {
  evidence: RecoveryEvidence[];
};

export function EvidenceTimeline({
  evidence,
}: EvidenceTimelineProps): React.JSX.Element {
  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-6">
      <div className="flex items-center gap-3">
        <Clock3 className="h-5 w-5 text-cyan-300" />
        <h2 className="text-xl font-black text-white">Evidence Timeline</h2>
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        Consent-based evidence only: last known location, IP/network changes,
        SIM change detection, unlock attempts, tamper signals, command history,
        owner proof, and cloud backup snapshots.
      </p>

      <div className="mt-5 space-y-3">
        {evidence.map(item => (
          <div
            key={item.id}
            className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-semibold text-white">{item.title}</p>
                <p className="mt-1 text-xs uppercase tracking-[0.18em] text-cyan-300">
                  {item.type}
                </p>
                {item.description ? (
                  <p className="mt-2 text-sm text-slate-400">
                    {item.description}
                  </p>
                ) : null}
              </div>
              <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-slate-200">
                {item.createdAt}
              </span>
            </div>
          </div>
        ))}
        {!evidence.length ? (
          <p className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 text-sm text-slate-400">
            Open a recovery case to see the evidence timeline.
          </p>
        ) : null}
      </div>
    </article>
  );
}
