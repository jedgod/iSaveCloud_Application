'use client';

import type {LucideIcon} from 'lucide-react';

type RecoveryStatusCardProps = {
  title: string;
  value: number | string;
  detail: string;
  icon: LucideIcon;
  tone: 'cyan' | 'emerald' | 'amber';
};

const toneClasses = {
  cyan: 'text-cyan-300 bg-cyan-400/10',
  emerald: 'text-emerald-300 bg-emerald-400/10',
  amber: 'text-amber-300 bg-amber-400/10',
};

export function RecoveryStatusCard({
  title,
  value,
  detail,
  icon: Icon,
  tone,
}: RecoveryStatusCardProps): React.JSX.Element {
  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-5">
      <div
        className={`mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl ${toneClasses[tone]}`}>
        <Icon className="h-5 w-5" />
      </div>
      <p className="text-sm text-slate-300">{title}</p>
      <p className="mt-2 text-4xl font-black text-white">{value}</p>
      <p className="mt-3 text-sm leading-6 text-slate-400">{detail}</p>
    </article>
  );
}
