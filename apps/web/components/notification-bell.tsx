'use client';

import Link from 'next/link';
import {useCallback, useEffect, useRef, useState} from 'react';
import {Bell} from 'lucide-react';
import {liveRequest} from '@/lib/live-api-client';

type Item = {id: string; title: string; description?: string; severity?: string; createdAt: string};

const SEEN_KEY = 'isavecloud.notifications.seenAt';
const POLL_MS = 60_000;

function readSeen(): number {
  try {
    return Number(window.localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}
function writeSeen(value: number) {
  try {
    window.localStorage.setItem(SEEN_KEY, String(value));
  } catch {
    // Private mode or blocked storage: the unread count just resets on reload.
  }
}
function ago(value: string) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return '';
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/**
 * Notification bell for the signed-in pages: a badge with the number of activity events newer than the last time the list was
 * opened, and a popover with the latest events. Data comes from the same /mobile/activity feed as the Activity page.
 */
export function NotificationBell({className = 'relative p-2 text-slate-300', iconClassName = 'h-5 w-5'}: {className?: string; iconClassName?: string}) {
  const [items, setItems] = useState<Item[]>([]);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [seenAt, setSeenAt] = useState(0);
  const wrapper = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await liveRequest<{items?: Item[]}>('/mobile/activity');
      setItems((response.items || []).slice(0, 8));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    setSeenAt(readSeen());
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (wrapper.current && !wrapper.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  const unread = items.filter(item => new Date(item.createdAt).getTime() > seenAt).length;

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next) void load();
  }
  function markAllRead() {
    const now = Date.now();
    writeSeen(now);
    setSeenAt(now);
  }

  return (
    <div ref={wrapper} className="relative">
      <button
        type="button"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
        className={className}>
        <Bell className={iconClassName} />
        {unread ? (
          <span className="pointer-events-none absolute -right-1.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[9px] font-bold leading-none text-white ring-2 ring-[#031225]">
            {Math.min(9, unread)}
            {unread > 9 ? '+' : ''}
          </span>
        ) : null}
      </button>
      {open ? (
        <div role="dialog" aria-label="Notifications" className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-[#294866] bg-[#0a2039] text-left text-xs text-slate-100 shadow-2xl">
          <div className="flex items-center justify-between border-b border-[#1d3a5b] px-3 py-2">
            <b className="text-sm">Notifications</b>
            <button type="button" onClick={markAllRead} disabled={!unread} className="text-[11px] text-blue-400 disabled:text-slate-500">
              Mark all read
            </button>
          </div>
          <div className="max-h-80 overflow-y-auto">
            {failed ? <p className="p-4 text-center text-slate-400">Could not load notifications.</p> : null}
            {!failed && !items.length ? <p className="p-4 text-center text-slate-400">No notifications yet.</p> : null}
            {items.map(item => {
              const isNew = new Date(item.createdAt).getTime() > seenAt;
              return (
                <Link key={item.id} href="/activity" onClick={() => setOpen(false)} className="flex gap-2 border-b border-[#18344e] px-3 py-2 last:border-0 hover:bg-[#10304f]">
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${isNew ? 'bg-blue-400' : 'bg-transparent'}`} />
                  <span className="min-w-0 flex-1">
                    <b className="block truncate">{item.title}</b>
                    {item.description ? <small className="block truncate text-slate-400">{item.description}</small> : null}
                  </span>
                  <time className="shrink-0 text-[10px] text-slate-500">{ago(item.createdAt)}</time>
                </Link>
              );
            })}
          </div>
          <Link href="/activity" onClick={() => setOpen(false)} className="block border-t border-[#1d3a5b] px-3 py-2 text-center text-blue-400 hover:bg-[#10304f]">
            View all activity
          </Link>
        </div>
      ) : null}
    </div>
  );
}
