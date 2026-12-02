import AutomationCenter from '@/features/automation/AutomationCenter';
import {WorkspaceProvider} from '@/components/workspace-context';

// Admin workspace page (guarded by the /admin/* administrator check in middleware.ts). Sample data only: see features/automation/automation-data.ts.
export default function AdminAutomationPage(): React.JSX.Element {
  return (
    <WorkspaceProvider workspace={{kind: 'admin', active: 'automation'}}>
      <AutomationCenter />
    </WorkspaceProvider>
  );
}
