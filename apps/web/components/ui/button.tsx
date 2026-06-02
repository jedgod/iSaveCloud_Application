import * as React from 'react';
import {cn} from '@/lib/utils';

type ButtonVariant =
  | 'default'
  | 'outline'
  | 'secondary'
  | 'ghost'
  | 'destructive';
type ButtonSize = 'default' | 'sm' | 'lg' | 'icon';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      asChild,
      className,
      variant = 'default',
      size = 'default',
      type = 'button',
      children,
      ...props
    },
    ref,
  ) {
    const classes = cn(
      'inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 disabled:pointer-events-none disabled:opacity-50',
      variant === 'default' && 'bg-slate-900 text-white hover:bg-slate-800',
      variant === 'outline' &&
        'border border-slate-700 bg-slate-900/50 text-slate-100 hover:bg-slate-800',
      variant === 'secondary' &&
        'bg-slate-800 text-slate-100 hover:bg-slate-700',
      variant === 'ghost' &&
        'bg-transparent text-slate-200 hover:bg-slate-800/70',
      variant === 'destructive' && 'bg-red-600 text-white hover:bg-red-500',
      size === 'default' && 'h-10 px-4 py-2',
      size === 'sm' && 'h-9 px-3 text-xs',
      size === 'lg' && 'h-11 px-6 text-base',
      size === 'icon' && 'h-10 w-10 p-0',
      className,
    );

    if (asChild && React.isValidElement(children)) {
      return React.cloneElement(children as React.ReactElement<any>, {
        className: cn(
          (children.props as {className?: string}).className,
          classes,
        ),
        ...props,
      });
    }

    return (
      <button ref={ref} type={type} className={classes} {...props}>
        {children}
      </button>
    );
  },
);

Button.displayName = 'Button';
