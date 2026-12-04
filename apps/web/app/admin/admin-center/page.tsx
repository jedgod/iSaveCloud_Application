import AdminCenter from '@/features/admin-center/AdminCenter';
import {WorkspaceProvider} from '@/components/workspace-context';

// Admin workspace page (guarded by the /admin/* administrator check in middleware.ts and again by the API).
export default function AdminCenterPage(): React.JSX.Element {
  return (
    <WorkspaceProvider workspace={{kind: 'admin', active: 'admin-center'}}>
      <AdminCenter />
    </WorkspaceProvider>
  );
}
