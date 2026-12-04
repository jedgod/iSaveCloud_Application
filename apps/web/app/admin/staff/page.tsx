import StaffManagementCenter from '@/features/staff-management/StaffManagementCenter';
import {WorkspaceProvider} from '@/components/workspace-context';

// Admin workspace page (guarded by the /admin/* administrator check in middleware.ts and again by the API).
export default function AdminStaffManagementPage(): React.JSX.Element {
  return (
    <WorkspaceProvider workspace={{kind: 'admin', active: 'staff'}}>
      <StaffManagementCenter />
    </WorkspaceProvider>
  );
}
