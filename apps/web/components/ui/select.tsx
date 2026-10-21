'use client';

import * as React from 'react';
import {cn} from '@/lib/utils';
import {useI18n} from '@/components/i18n-provider';

type SelectContextValue = {
  value: string;
  onValueChange: (value: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
};

const SelectContext = React.createContext<SelectContextValue | null>(null);

function useSelectContext(componentName: string) {
  const context = React.useContext(SelectContext);
  if (!context) {
    throw new Error(`${componentName} must be used within Select`);
  }
  return context;
}

type SelectProps = {
  value: string;
  onValueChange: (value: string) => void;
  children: React.ReactNode;
};

export function Select({value, onValueChange, children}: SelectProps) {
  const [open, setOpen] = React.useState(false);

  return (
    <SelectContext.Provider value={{value, onValueChange, open, setOpen}}>
      <div className="relative">{children}</div>
    </SelectContext.Provider>
  );
}

type SelectTriggerProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

export function SelectTrigger({
  className,
  children,
  ...props
}: SelectTriggerProps) {
  const {open, setOpen} = useSelectContext('SelectTrigger');

  return (
    <button
      type="button"
      className={cn(
        'flex h-10 w-full items-center justify-between rounded-md border border-slate-700 bg-slate-900/50 px-3 py-2 text-sm text-slate-100',
        className,
      )}
      onClick={() => setOpen(!open)}
      {...props}>
      {children}
    </button>
  );
}

type SelectContentProps = React.HTMLAttributes<HTMLDivElement>;

export function SelectContent({
  className,
  children,
  ...props
}: SelectContentProps) {
  const {open} = useSelectContext('SelectContent');

  if (!open) {
    return null;
  }

  return (
    <div
      className={cn(
        'absolute z-50 mt-2 w-full rounded-md border border-slate-700 bg-slate-950 p-1 shadow-lg',
        className,
      )}
      {...props}>
      {children}
    </div>
  );
}

type SelectValueProps = {
  placeholder?: string;
};

export function SelectValue({placeholder}: SelectValueProps) {
  const {t} = useI18n();
  const {value} = useSelectContext('SelectValue');

  return (
    <span className="truncate text-left">
      {value || placeholder || t('web.select.select')}
    </span>
  );
}

type SelectItemProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  value: string;
};

export function SelectItem({
  value,
  className,
  children,
  ...props
}: SelectItemProps) {
  const {
    value: selected,
    onValueChange,
    setOpen,
  } = useSelectContext('SelectItem');
  const active = selected === value;

  return (
    <button
      type="button"
      className={cn(
        'block w-full rounded px-2 py-2 text-left text-sm text-slate-200 hover:bg-slate-800',
        active && 'bg-slate-800 text-cyan-300',
        className,
      )}
      onClick={() => {
        onValueChange(value);
        setOpen(false);
      }}
      {...props}>
      {children}
    </button>
  );
}
