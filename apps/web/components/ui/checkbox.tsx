import * as React from 'react';
import {cn} from '@/lib/utils';

type CheckboxProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type' | 'onChange'
> & {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
};

export function Checkbox({
  className,
  onCheckedChange,
  ...props
}: CheckboxProps) {
  return (
    <input
      type="checkbox"
      className={cn(
        'h-4 w-4 rounded border-slate-300 text-blue-600',
        className,
      )}
      onChange={event => onCheckedChange?.(event.target.checked)}
      {...props}
    />
  );
}
