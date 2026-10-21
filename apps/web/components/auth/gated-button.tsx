'use client';

import type {ReactNode} from 'react';
import type {Plan} from '@/lib/feature-gating';
import {canUseFeature} from '@/lib/feature-gating';
import {useI18n} from '@/components/i18n-provider';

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
  const {t} = useI18n();
  const allowed = canUseFeature(plan, feature);

  return (
    <button
      type="button"
      disabled={!allowed}
      onClick={allowed ? onClick : undefined}
      title={allowed ? title : t('web.gatedButton.upgradePlanToUnlockThis')}
      className={`${className || ''} ${
        !allowed ? lockedClassName || 'cursor-not-allowed opacity-50' : ''
      }`.trim()}>
      {children}
    </button>
  );
}
