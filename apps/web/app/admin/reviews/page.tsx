'use client';
import AdminShell from '@/components/admin/admin-shell';
import OperationsPanel from '@/components/operations-panel';
export default function AdminReviews() {
  return (
    <AdminShell
      active="security"
      adminName="Administrator"
      adminRole="Administrator">
      <h1>Pending Approvals</h1>
      <p>
        Review staff requests and customer messages. You cannot approve your own
        request.
      </p>
      <OperationsPanel title="Approved Operations" onChanged={() => {}} />
    </AdminShell>
  );
}
