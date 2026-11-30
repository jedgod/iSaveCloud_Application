'use client';

import {useEffect, useState} from 'react';
import StaffShell from '@/components/staff/staff-shell';
import ComplaintsMap from '@/components/complaints/complaints-map';

export default function StaffComplaintsMapPage() {
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  useEffect(() => {
    fetch('/api/operations/summary', {cache: 'no-store'})
      .then(response => (response.ok ? response.json() : null))
      .then(summary => summary && setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff'}));
  }, []);
  return (
    <StaffShell active="complaints-map" name={me?.name || 'Support Team'} role={me?.role || 'Staff'}>
      <ComplaintsMap mode="staff" />
    </StaffShell>
  );
}
