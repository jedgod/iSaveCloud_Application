'use client';
import StaffShell from '@/components/staff/staff-shell';
import OwnershipReviewQueue from '@/components/ownership-review-queue';

// Staff with the security permission (and administrators) review ownership documents here. Authorization is enforced by the API.
export default function StaffOwnershipReviews() {
  return (
    <StaffShell active="ownership" name="Support Team" role="Staff">
      <OwnershipReviewQueue />
    </StaffShell>
  );
}
