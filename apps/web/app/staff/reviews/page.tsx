'use client';
import StaffShell from '@/components/staff/staff-shell';
import OperationsPanel from '@/components/operations-panel';
export default function StaffReviews() {
  return (
    <StaffShell active="communications" name="Support Team" role="Staff">
      <h1>Request Reviews</h1>
      <p>Track operational requests and message reviews.</p>
      <OperationsPanel title="Approved Operations" onChanged={() => {}} />
    </StaffShell>
  );
}
