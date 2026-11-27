'use client';

import * as React from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';
import {cn} from '@/lib/utils';

/**
 * A panel that slides in from the right edge over a dimmed page (the existing "Sheet" export is a centred dialog). Escape, the close button and a click on the
 * dimmed area close it; focus moves into the panel when it opens and returns to the button that opened it when it closes; the page behind does not scroll.
 */
export function SideSheet({open, onOpenChange, title, description, children, footer, className}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  const [mounted, setMounted] = React.useState(false);
  const panel = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => setMounted(true), []);
  // The parent passes a new function on every render; keep the latest in a ref so re-renders never re-run the open/close effect below (that stole focus from inputs).
  const closeRef = React.useRef(onOpenChange);
  closeRef.current = onOpenChange;

  React.useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') closeRef.current(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, [open]);

  if (!mounted || !open) return null;
  return createPortal(
    <div className="fixed inset-0 z-3000 bg-black/55" onClick={() => onOpenChange(false)}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={event => event.stopPropagation()}
        className={cn('absolute inset-y-0 right-0 flex w-full max-w-[420px] flex-col border-l border-[#1c4262] bg-[#06192b] text-slate-100 shadow-2xl outline-none animate-in slide-in-from-right duration-200', className)}>
        <div className="flex items-start justify-between gap-3 border-b border-[#173752] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">{title}</h2>
            {description ? <p className="mt-0.5 text-xs text-slate-400">{description}</p> : null}
          </div>
          <button type="button" aria-label="Close" onClick={() => onOpenChange(false)} className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer ? <div className="border-t border-[#173752] bg-[#06192b] p-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
