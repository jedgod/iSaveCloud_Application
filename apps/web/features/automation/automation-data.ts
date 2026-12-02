/**
 * Automation Center: types, tab list, and SAMPLE data.
 *
 * There is no automation engine behind this page yet (no API for workflows, triggers or approvals), so everything below is sample
 * content that shows the target design. The page labels itself "Preview · sample data" and must keep doing so until these arrays are
 * replaced by data from a real source. Keep React out of this file: icons are referenced by key and resolved by the component.
 */

export type Tone = 'green' | 'violet' | 'amber' | 'red' | 'blue' | 'teal' | 'pink';

export type StatKey = 'active' | 'triggers' | 'executed' | 'approvals' | 'failed' | 'score';
export type AutomationStat = {key: StatKey; value: string; label: string; badge: string; tone: Tone; trend?: 'up'};

export const AUTOMATION_STATS: ReadonlyArray<AutomationStat> = [
  {key: 'active', value: '12', label: 'Active Automations', badge: 'Running', tone: 'green'},
  {key: 'triggers', value: '28', label: 'Security Triggers', badge: '+18%', tone: 'violet', trend: 'up'},
  {key: 'executed', value: '247', label: 'Actions Executed', badge: '+32%', tone: 'green', trend: 'up'},
  {key: 'approvals', value: '5', label: 'Pending Approvals', badge: 'Requires Action', tone: 'amber'},
  {key: 'failed', value: '2', label: 'Failed Workflows', badge: 'Review', tone: 'red'},
  {key: 'score', value: '96%', label: 'Protection Score', badge: 'Excellent', tone: 'green'},
];

export type TabKey = 'overview' | 'builder' | 'automations' | 'triggers' | 'approvals' | 'history' | 'integrations' | 'settings';
export type AutomationTab = {key: TabKey; label: string; description: string};

export const AUTOMATION_TABS: ReadonlyArray<AutomationTab> = [
  {key: 'overview', label: 'Overview', description: ''},
  {key: 'builder', label: 'Workflow Builder', description: 'Design a workflow from a trigger, conditions and actions, then test it before it goes live.'},
  {key: 'automations', label: 'Automations', description: 'See every automation, switch it on or off, and review how often it runs.'},
  {key: 'triggers', label: 'Triggers', description: 'Security events that can start a workflow, such as a SIM change, an unusual login or a failed backup.'},
  {key: 'approvals', label: 'Approvals', description: 'Sensitive actions wait here for a second person to approve them before anything runs.'},
  {key: 'history', label: 'History', description: 'Every run, with its outcome, linked to the Activity & Audit trail.'},
  {key: 'integrations', label: 'Integrations', description: 'The iSaveCloud modules a workflow can read from and act on.'},
  {key: 'settings', label: 'Settings', description: 'Defaults for notifications, approval rules and who may create automations.'},
];

export type CategoryKey = 'security' | 'device' | 'backup' | 'family' | 'other';
export type AutomationCategory = {key: CategoryKey; label: string; count: number; color: string};

export const AUTOMATION_CATEGORIES: ReadonlyArray<AutomationCategory> = [
  {key: 'security', label: 'Security & Access', count: 4, color: '#8b5cf6'},
  {key: 'device', label: 'Device Protection', count: 3, color: '#c084fc'},
  {key: 'backup', label: 'Backup & Recovery', count: 2, color: '#f43f5e'},
  {key: 'family', label: 'Family & Alerts', count: 2, color: '#f59e0b'},
  {key: 'other', label: 'Other', count: 1, color: '#2dd4bf'},
];

export type RecentKind = 'theft' | 'sim' | 'backup' | 'login' | 'recovery';
export type RecentAutomation = {id: string; kind: RecentKind; title: string; detail: string; status: 'Executed' | 'Pending' | 'Failed'; time: string; tone: Tone};

export const RECENT_AUTOMATIONS: ReadonlyArray<RecentAutomation> = [
  {id: 'r1', kind: 'theft', title: 'Stolen Device Response', detail: 'Lock device, track location, notify family', status: 'Executed', time: 'Today, 04:15 PM', tone: 'red'},
  {id: 'r2', kind: 'sim', title: 'SIM Change Detected', detail: 'Verify ownership, alert user, step-up auth', status: 'Executed', time: 'Today, 03:13 PM', tone: 'blue'},
  {id: 'r3', kind: 'backup', title: 'Backup Failure Alert', detail: 'Retry backup and notify user', status: 'Pending', time: 'Today, 02:51 PM', tone: 'violet'},
  {id: 'r4', kind: 'login', title: 'Unusual Login Activity', detail: 'Require MFA and record audit', status: 'Executed', time: 'Today, 02:41 PM', tone: 'violet'},
  {id: 'r5', kind: 'recovery', title: 'Recovery Completed', detail: 'Generate recovery report and update status', status: 'Executed', time: 'Today, 02:03 PM', tone: 'green'},
];

export type TemplateKind = 'theft' | 'login' | 'backup' | 'family';
export type WorkflowTemplate = {id: string; kind: TemplateKind; title: string; detail: string; tone: Tone};

export const WORKFLOW_TEMPLATES: ReadonlyArray<WorkflowTemplate> = [
  {id: 't1', kind: 'theft', title: 'Device Theft Response', detail: 'Locate, lock, and start recovery', tone: 'blue'},
  {id: 't2', kind: 'login', title: 'Suspicious Login', detail: 'Step-up authentication & alert', tone: 'green'},
  {id: 't3', kind: 'backup', title: 'Backup & Restore', detail: 'Auto backup, verify, and recover', tone: 'blue'},
  {id: 't4', kind: 'family', title: 'Family Protection', detail: 'Notify trusted contacts & share status', tone: 'violet'},
];

export type ModuleKind = 'protection' | 'devices' | 'recovery' | 'backups' | 'family' | 'activity';
export type ConnectedModule = {kind: ModuleKind; label: string; href: string; tone: Tone};

/** These link to real pages of the app, so they are the one part of this screen that is not sample data. */
export const CONNECTED_MODULES: ReadonlyArray<ConnectedModule> = [
  {kind: 'protection', label: 'Protection Center', href: '/protection', tone: 'blue'},
  {kind: 'devices', label: 'My Devices', href: '/devices', tone: 'blue'},
  {kind: 'recovery', label: 'Lost / Stolen', href: '/recovery', tone: 'amber'},
  {kind: 'backups', label: 'Backups', href: '/backup', tone: 'blue'},
  {kind: 'family', label: 'Family', href: '/sharing', tone: 'violet'},
  {kind: 'activity', label: 'Activity & Audit', href: '/activity', tone: 'violet'},
];

export function totalAutomations(categories: ReadonlyArray<AutomationCategory> = AUTOMATION_CATEGORIES): number {
  return categories.reduce((sum, item) => sum + item.count, 0);
}

export function categoryPercent(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0;
}

/** Arc lengths for an SVG donut drawn with stroke-dasharray. `gap` keeps visible breaks between segments. */
export function donutSegments(categories: ReadonlyArray<AutomationCategory>, radius: number, gap = 2): Array<{key: CategoryKey; color: string; length: number; offset: number}> {
  const circumference = 2 * Math.PI * radius;
  const total = totalAutomations(categories);
  if (total === 0) return [];
  let offset = 0;
  return categories.filter(item => item.count > 0).map(item => {
    const share = (item.count / total) * circumference;
    const segment = {key: item.key, color: item.color, length: Math.max(share - gap, 0.5), offset};
    offset += share;
    return segment;
  });
}
