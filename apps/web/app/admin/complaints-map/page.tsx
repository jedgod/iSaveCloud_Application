'use client';

import {useEffect, useState} from 'react';
import AdminShell from '@/components/admin/admin-shell';
import ComplaintsMap from '@/components/complaints/complaints-map';

export default function AdminComplaintsMapPage() {
  const [me, setMe] = useState<{name: string} | null>(null);
  useEffect(() => {
    fetch('/api/operations/summary', {cache: 'no-store'})
      .then(response => (response.ok ? response.json() : null))
      .then(summary => summary && setMe({name: summary.user?.name || 'Administrator'}))
      .catch(() => undefined);
  }, []);
  return (
    <AdminShell active="complaints-map" adminName={me?.name || 'Administrator'} adminRole={me ? 'Admin' : 'Verifying access'}>
      <ComplaintsMap mode="admin" />
    </AdminShell>
  );
}
