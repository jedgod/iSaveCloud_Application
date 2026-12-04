'use client';

import type {ReactNode} from 'react';
import AdminShell from '@/components/admin/admin-shell';
import StaffShell from '@/components/staff/staff-shell';
import {getCurrentUser} from '@/lib/current-user';
import {ProtectedRoute} from './protected-route';
import Sidebar from './sidebar';
import {useWorkspace} from './workspace-context';
import {useSidebarPin} from '@/lib/use-sidebar-pin';

type AppShellProps = {
  children: ReactNode;
  backgroundClassName?: string;
  contentClassName?: string;
};

// The customer pages size themselves to one screen (h-screen, no page scroll). Inside the admin and staff frames the frame itself scrolls,
// so those two rules are dropped there and the page simply grows.
const dropScreenFit = (classes: string): string => classes.replace(/\bxl:(h-screen|overflow-hidden)\b/g, '').replace(/\s+/g, ' ').trim();

export function AppShell({
  children,
  backgroundClassName = 'bg-slate-950 text-white',
  contentClassName = 'mx-auto max-w-7xl p-5 md:p-8',
}: AppShellProps): React.JSX.Element {
  const workspace = useWorkspace();
  const {pinned, toggle, side, toggleSide, moved} = useSidebarPin('user');

  if (workspace.kind !== 'customer') {
    // Admin and staff routes are guarded by the middleware (role check), exactly like every other /admin and /staff page.
    const user = getCurrentUser();
    // The page keeps its own dark design inside the workspace frame. On desktop it covers the whole working area: the frame's content padding
    // (18px 20px 24px) is cancelled and the page is at least as tall as the space under the 60px top bar. Below xl it stays a rounded panel.
    const body = (
      <div className={`rounded-xl xl:-mx-5 xl:-mt-4.5 xl:-mb-6 xl:min-h-[calc(100vh-60px)] xl:rounded-none ${backgroundClassName} ${dropScreenFit(contentClassName)}`}>{children}</div>
    );
    return workspace.kind === 'admin' ? (
      <AdminShell active={workspace.active} adminName={user.fullName || 'Administrator'} adminRole={user.role || 'Admin'}>
        {body}
      </AdminShell>
    ) : (
      <StaffShell active={workspace.active} name={user.fullName || 'Staff'} role={user.role || 'Staff'}>
        {body}
      </StaffShell>
    );
  }

  return (
    <ProtectedRoute>
      <div className={`min-h-screen transition-[padding] duration-200 motion-reduce:transition-none ${side === 'right' ? (pinned ? 'md:pr-60' : 'md:pr-16') : pinned ? 'md:pl-60' : 'md:pl-16'} ${backgroundClassName}`}>
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        <Sidebar pinned={pinned} onTogglePin={toggle} side={side} onToggleSide={toggleSide} moved={moved} />
        <main id="main-content" tabIndex={-1} className={contentClassName}>
          {children}
        </main>
      </div>
    </ProtectedRoute>
  );
}
