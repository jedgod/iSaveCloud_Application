import StaffManagementCenter from '@/features/staff-management/StaffManagementCenter';
import {WorkspaceProvider} from '@/components/workspace-context';

// Staff workspace page (guarded by the /staff/* check in middleware.ts). What it shows is decided by the operations API for the signed-in
// role; the page never widens that.
export default function StaffWorkspaceStaffManagementPage(): React.JSX.Element {
  return (
    <WorkspaceProvider workspace={{kind: 'staff', active: 'staff-management'}}>
      <StaffManagementCenter />
    </WorkspaceProvider>
  );
}
