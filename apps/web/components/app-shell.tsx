'use client';

import type {ReactNode} from 'react';
import {ProtectedRoute} from './protected-route';
import Sidebar from './sidebar';

type AppShellProps = {
  children: ReactNode;
  backgroundClassName?: string;
  contentClassName?: string;
};

export function AppShell({
  children,
  backgroundClassName = 'bg-slate-950 text-white',
  contentClassName = 'mx-auto max-w-7xl p-5 md:p-8',
}: AppShellProps): React.JSX.Element {
  return (
    <ProtectedRoute>
      <div className={`min-h-screen md:pl-60 ${backgroundClassName}`}>
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        <Sidebar />
        <main id="main-content" tabIndex={-1} className={contentClassName}>
          {children}
        </main>
      </div>
    </ProtectedRoute>
  );
}
