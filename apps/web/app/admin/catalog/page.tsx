'use client';

import AdminShell from '@/components/admin/admin-shell';
import {CatalogAdmin} from '@/components/admin/catalog-admin';
import u from '../users/users.module.css';

// Same-origin fetch. The app's step-up layer (StepUpGate) wraps window.fetch: a 403 STEP_UP_REQUIRED / MFA_STEP_UP_REQUIRED from the API opens the
// password/MFA dialog and retries once, and the session cookies are attached by the BFF, so this is the existing authenticated, MFA-aware request path.
const request = (path: string, init?: RequestInit) => fetch(path, {...init, credentials: 'same-origin'});

export default function AdminCatalogPage() {
  return (
    <AdminShell active="catalog" adminName="Administrator" adminRole="Admin">
      <div className={u.page}>
        <CatalogAdmin request={request} />
      </div>
    </AdminShell>
  );
}
