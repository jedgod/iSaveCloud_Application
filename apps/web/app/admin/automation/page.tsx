import AutomationCenter from '@/features/automation/AutomationCenter';
import {WorkspaceProvider} from '@/components/workspace-context';

// Admin-only workflow interface backed by the shared PostgreSQL admin-workspace API.
export default function AdminAutomationPage(): React.JSX.Element {
  return (
    <WorkspaceProvider workspace={{kind: 'admin', active: 'automation'}}>
      <AutomationCenter />
    </WorkspaceProvider>
  );
}
