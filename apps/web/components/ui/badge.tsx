import * as React from 'react';

type BadgeProps = React.HTMLAttributes<HTMLSpanElement>;

export function Badge({ className = '', ...props }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full border border-white/20 px-2 py-0.5 text-xs font-semibold ${className}`}
      {...props}
    />
  );
}
