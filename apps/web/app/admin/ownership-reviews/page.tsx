'use client';
import AdminShell from '@/components/admin/admin-shell';
import OwnershipReviewQueue from '@/components/ownership-review-queue';

export default function AdminOwnershipReviews() {
  return (
    <AdminShell active="ownership" adminName="Administrator" adminRole="Administrator">
      <OwnershipReviewQueue />
    </AdminShell>
  );
}
