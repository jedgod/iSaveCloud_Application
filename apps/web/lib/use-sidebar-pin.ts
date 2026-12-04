'use client';
/**
 * Sidebar preferences, remembered per workspace (admin, staff, user) in localStorage:
 *  - pinned: the full sidebar takes its own column. Unpinned: it collapses to an icon rail that slides open over the page while
 *    the pointer (or keyboard focus) is on it.
 *  - side: which edge of the screen the sidebar sits on, left (default) or right.
 * Read with useSyncExternalStore so a page change never flashes the other state.
 */
import {useCallback, useState, useSyncExternalStore} from 'react';

export type SidebarScope = 'admin' | 'staff' | 'user';
export type SidebarSide = 'left' | 'right';
const EVENT = 'isc-sidebar-pin';
const pinKey = (scope: SidebarScope) => `isc.sidebar.pinned.${scope}`;
const sideKey = (scope: SidebarScope) => `isc.sidebar.side.${scope}`;

function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

function get(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function set(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // storage unavailable (private mode): nothing to remember
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useSidebarPin(scope: SidebarScope): {
  pinned: boolean;
  toggle: () => void;
  side: SidebarSide;
  toggleSide: () => void;
  /** True right after the person moved the sidebar in this page view: play the slide-in from the new side. */
  moved: boolean;
} {
  const pinned = useSyncExternalStore(subscribe, () => get(pinKey(scope)) !== '0', () => true);
  const side = useSyncExternalStore(subscribe, () => (get(sideKey(scope)) === 'right' ? 'right' : 'left'), () => 'left' as const);
  const [moved, setMoved] = useState(false);
  const toggle = useCallback(() => set(pinKey(scope), get(pinKey(scope)) !== '0' ? '0' : '1'), [scope]);
  const toggleSide = useCallback(() => {
    set(sideKey(scope), get(sideKey(scope)) === 'right' ? 'left' : 'right');
    setMoved(true);
  }, [scope]);
  return {pinned, toggle, side, toggleSide, moved};
}
