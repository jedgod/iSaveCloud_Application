'use client';

import * as React from 'react';
import {cn} from '@/lib/utils';
import {useI18n} from '@/components/i18n-provider';

type SwitchProps = {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  className?: string;
  disabled?: boolean;
};

export function Switch({
  checked,
  onCheckedChange,
  className,
  disabled,
}: SwitchProps) {
  const {t} = useI18n();
  return (
    <button
      type="button"
      aria-label={checked ? t('web.switch.disableOption') : t('web.switch.enableOption')}
      title={checked ? t('web.switch.disableOption') : t('web.switch.enableOption')}
      disabled={disabled}
      className={cn(
        'inline-flex h-6 w-11 items-center rounded-full border border-slate-700 p-0.5 transition-colors',
        checked ? 'bg-cyan-500' : 'bg-slate-700',
        disabled && 'cursor-not-allowed opacity-50',
        className,
      )}
      onClick={() => onCheckedChange?.(!checked)}>
      <span
        className={cn(
          'block h-5 w-5 rounded-full bg-white transition-transform',
          checked ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </button>
  );
}
