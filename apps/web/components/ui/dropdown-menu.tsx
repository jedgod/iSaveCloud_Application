import * as React from 'react';
import {createPortal} from 'react-dom';
import {cn} from '@/lib/utils';

type DropdownContextValue = {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  triggerRef: React.MutableRefObject<HTMLElement | null>;
  contentRef: React.MutableRefObject<HTMLDivElement | null>;
};

const DropdownContext = React.createContext<DropdownContextValue | null>(null);

export function DropdownMenu({children}: {children: React.ReactNode}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);

  return (
    <DropdownContext.Provider value={{open, setOpen, triggerRef, contentRef}}>
      <div className="relative inline-block">{children}</div>
    </DropdownContext.Provider>
  );
}

export function DropdownMenuTrigger({
  asChild,
  children,
}: {
  asChild?: boolean;
  children: React.ReactElement<{
    onClick?: (event: React.MouseEvent) => void;
  }>;
}) {
  const ctx = React.useContext(DropdownContext);
  if (!ctx) {
    return children;
  }

  const props = {
    ref: (node: HTMLElement | null) => {
      ctx.triggerRef.current = node;
    },
    onClick: (event: React.MouseEvent) => {
      ctx.setOpen(v => !v);
      if (children.props.onClick) {
        children.props.onClick(event);
      }
    },
  };

  return React.cloneElement(children, asChild ? props : {...props});
}

export function DropdownMenuContent({
  className,
  align = 'start',
  children,
}: {
  className?: string;
  align?: 'start' | 'end';
  children: React.ReactNode;
}) {
  const ctx = React.useContext(DropdownContext);
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  React.useLayoutEffect(() => {
    if (!ctx?.open) {
      return;
    }

    const updatePosition = () => {
      const trigger = ctx.triggerRef.current;
      const content = ctx.contentRef.current;
      if (!trigger || !content) {
        return;
      }

      const triggerRect = trigger.getBoundingClientRect();
      const contentWidth = content.offsetWidth;
      const viewportPadding = 8;

      let left =
        align === 'end' ? triggerRect.right - contentWidth : triggerRect.left;
      left = Math.max(
        viewportPadding,
        Math.min(left, window.innerWidth - contentWidth - viewportPadding),
      );

      // Keep the whole menu on screen: open below the button, flip above it when there is more room there, and scroll inside the menu when neither fits.
      // scrollHeight is the full content height whatever maxHeight is, so nothing is reset before measuring (resetting it made the menu jump).
      const gap = 8;
      const below = window.innerHeight - triggerRect.bottom - gap - viewportPadding;
      const above = triggerRect.top - gap - viewportPadding;
      const wanted = content.scrollHeight;
      const openBelow = wanted <= below || below >= above;
      const room = Math.max(120, Math.floor(openBelow ? below : above));
      const height = Math.min(wanted, room);
      const top = Math.round(openBelow ? triggerRect.bottom + gap : Math.max(viewportPadding, triggerRect.top - gap - height));
      const set = (name: 'maxHeight' | 'overflowY' | 'top' | 'left', value: string) => { if (content.style[name] !== value) content.style[name] = value; };
      set('maxHeight', `${room}px`);
      set('overflowY', 'auto');
      set('top', `${top}px`);
      set('left', `${Math.round(left)}px`);
      content.style.zIndex = '9999';
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    const onScroll = (event: Event) => {
      if (ctx.contentRef.current?.contains(event.target as Node)) return; // scrolling the menu itself must not reposition it
      updatePosition();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', onScroll, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx?.open, align]);

  React.useEffect(() => {
    if (!ctx?.open) {
      return;
    }

    const closeIfOutside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) {
        return;
      }

      if (ctx.contentRef.current?.contains(target)) {
        return;
      }
      if (ctx.triggerRef.current?.contains(target)) {
        return;
      }
      ctx.setOpen(false);
    };

    window.addEventListener('mousedown', closeIfOutside);
    return () => window.removeEventListener('mousedown', closeIfOutside);
  }, [ctx]);

  if (!ctx?.open || !mounted) {
    return null;
  }

  return createPortal(
    <div
      ref={ctx.contentRef}
      className={cn(
        'fixed min-w-44 rounded-md border border-slate-200 bg-white p-1 text-slate-950 opacity-100 shadow-lg backdrop-blur-none isolation-isolate',
        className,
      )}
      onMouseDown={event => event.stopPropagation()}>
      {children}
    </div>,
    document.body,
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('px-2 py-1.5 text-sm font-semibold', className)}
      {...props}
    />
  );
}

export function DropdownMenuItem({
  className,
  onClick,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const ctx = React.useContext(DropdownContext);

  return (
    <button
      type="button"
      className={cn(
        'flex w-full items-center rounded-sm bg-inherit px-2 py-1.5 text-sm text-left transition hover:bg-slate-100',
        className,
      )}
      onClick={event => {
        onClick?.(event);
        ctx?.setOpen(false);
      }}
      {...props}>
      {children}
    </button>
  );
}

export function DropdownMenuSeparator({className}: {className?: string}) {
  return <div className={cn('my-1 h-px bg-slate-200', className)} />;
}
