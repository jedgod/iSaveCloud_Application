'use client';

import {createContext, useContext, type ReactNode} from 'react';
import type {AdminNavKey} from '@/components/admin/admin-shell';
import type {StaffNavKey} from '@/components/staff/staff-shell';

/**
 * Which workspace a page belongs to. iSaveCloud has three, and they do not share pages or sidebars; they are connected only through
 * the backend API:
 *   customer : /dashboard, /protection, ...        (components/sidebar.tsx)
 *   admin    : /admin/*                           (components/admin/admin-shell.tsx)
 *   staff    : /staff/*                           (components/staff/staff-shell.tsx)
 *
 * A page that draws itself with <AppShell> is a customer page unless its route wraps it in <WorkspaceProvider>. AppShell reads this and
 * draws the admin or staff frame instead, so the same page component can live in a different workspace without being edited.
 */
export type Workspace = {kind: 'customer'} | {kind: 'admin'; active: AdminNavKey} | {kind: 'staff'; active: StaffNavKey};

const WorkspaceContext = createContext<Workspace>({kind: 'customer'});

export function WorkspaceProvider({workspace, children}: {workspace: Workspace; children: ReactNode}): React.JSX.Element {
  return <WorkspaceContext.Provider value={workspace}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): Workspace {
  return useContext(WorkspaceContext);
}
