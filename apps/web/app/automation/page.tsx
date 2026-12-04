import UserAutomationCenter from '@/features/automation/UserAutomationCenter';

// Customer-facing Automation Center. Admin workflow management lives separately under /admin/automation.
export default function AutomationPage(): React.JSX.Element {
  return <UserAutomationCenter />;
}
