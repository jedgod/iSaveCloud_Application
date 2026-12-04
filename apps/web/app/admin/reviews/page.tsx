'use client';
import AdminShell from '@/components/admin/admin-shell';
import OperationsPanel from '@/components/operations-panel';
import u from '../users/users.module.css';

export default function AdminReviews() {
  return (
    <AdminShell active="approvals" adminName="Administrator" adminRole="Admin">
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Pending Approvals</h1>
            <p>Review staff requests and customer messages. You cannot approve your own request.</p>
          </div>
        </div>
        <OperationsPanel title="Approved Operations" onChanged={() => {}} />
      </div>
    </AdminShell>
  );
}
