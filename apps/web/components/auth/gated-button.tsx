'use client';

import type {ReactNode} from 'react';
import type {Plan} from '@/lib/feature-gating';
import {canUseFeature} from '@/lib/feature-gating';

export function GatedButton({
  plan,
  feature,
  children,
  onClick,
  className,
  lockedClassName,
  title,
}: {
  plan: Plan;
  feature: string;
  children: ReactNode;
  onClick?: () => void;
  className?: string;
  lockedClassName?: string;
  title?: string;
}) {
  const allowed = canUseFeature(plan, feature);

  return (
    <button
      type="button"
      disabled={!allowed}
      onClick={allowed ? onClick : undefined}
      title={allowed ? title : 'Upgrade plan to unlock this action'}
      className={`${className || ''} ${
        !allowed ? lockedClassName || 'cursor-not-allowed opacity-50' : ''
      }`.trim()}>
      {children}
    </button>
  );
}
