'use client';
import StaffShell from '@/components/staff/staff-shell';
import OperationsPanel from '@/components/operations-panel';
import u from '../../admin/users/users.module.css';

export default function StaffReviews() {
  return (
    <StaffShell active="communications" name="Support Team" role="Staff">
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Request Reviews</h1>
            <p>Track operational requests and message reviews.</p>
          </div>
        </div>
        <OperationsPanel title="Approved Operations" onChanged={() => {}} />
      </div>
    </StaffShell>
  );
}
