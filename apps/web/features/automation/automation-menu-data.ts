import type {RecentKind} from './automation-data';

export type AutomationStatus = 'Active' | 'Executed' | 'Pending' | 'Failed' | 'Running' | 'Cancelled' | 'Disabled';
export type MenuGroup = 'inspect' | 'operations' | 'configuration' | 'specific' | 'management';
/** view: opens a read-only panel. confirm: needs an explicit confirmation. request: asks for a change and needs a confirmation too. */
export type MenuMode = 'view' | 'confirm' | 'request';

export type MenuAction = {
  id: string;
  label: string;
  hint: string;
  group: MenuGroup;
  mode: MenuMode;
  danger?: boolean;
  /** High-risk change: it must be approved by a second person before it takes effect. */
  approval?: boolean;
  /** False when the service has nothing behind this action yet; the menu shows it disabled instead of pretending. */
  available: boolean;
  /** The service action this item calls (mutating items only). */
  api?: string;
};

export const GROUP_LABEL: Record<MenuGroup, string> = {
  inspect: 'Inspect',
  operations: 'Operations',
  configuration: 'Configuration',
  specific: 'This automation',
  management: 'Management',
};
const GROUP_ORDER: ReadonlyArray<MenuGroup> = ['inspect', 'operations', 'configuration', 'specific', 'management'];

/** Menu items the service can really perform, and the service action each one calls. */
export const API_ACTION: Readonly<Record<string, string>> = {
  retry: 'retry', cancel: 'cancel', escalate: 'escalate', edit: 'edit', duplicate: 'duplicate', notifications: 'notifications',
  pause: 'pause', enable: 'enable', archive: 'archive', delete: 'delete', 'login-revoke': 'revoke-sessions',
};
/** Read-only items backed by real records (the automation, its runs and its audit trail). */
const VIEW_BACKED = new Set(['view-details', 'view-error', 'view-pending', 'view-progress', 'history', 'audit', 'report', 'inspect-queue', 'inspect-logs']);

const a = (id: string, label: string, hint: string, group: MenuGroup, mode: MenuMode, extra: Partial<MenuAction> = {}): MenuAction => ({
  id, label, hint, group, mode, available: mode === 'view' ? VIEW_BACKED.has(id) : id in API_ACTION, api: API_ACTION[id], ...extra,
});

const BY_KIND: Record<RecentKind, ReadonlyArray<MenuAction>> = {
  theft: [
    a('theft-case', 'View recovery case', 'Open the linked recovery case.', 'specific', 'view'),
    a('theft-location', 'View device location timeline', 'Where the device was last seen.', 'specific', 'view'),
    a('theft-lock', 'View lock and Lost Mode status', 'Current lock state.', 'specific', 'view'),
    a('theft-evidence', 'View evidence and incident report', 'Evidence kept for this incident.', 'specific', 'view'),
    a('theft-notify', 'Notify recovery contacts', 'Alert your trusted contacts.', 'specific', 'request'),
  ],
  sim: [
    a('sim-event', 'View SIM-change event', 'The event that started this run.', 'specific', 'view'),
    a('sim-ownership', 'Verify device ownership', 'Ownership is always verified, never skipped.', 'specific', 'request'),
    a('sim-activity', 'Review device and account activity', 'Recent sign-ins and device changes.', 'specific', 'view'),
    a('sim-auth', 'Require additional authentication', 'Ask for step-up authentication.', 'specific', 'request', {approval: true}),
    a('sim-history', 'View investigation history', 'Earlier reviews of this device.', 'specific', 'view'),
  ],
  backup: [
    a('backup-error', 'View backup error details', 'Why the backup did not finish.', 'specific', 'view'),
    a('backup-retry', 'Retry backup', 'Start the backup again now.', 'specific', 'request'),
    a('backup-schedule', 'Schedule retry', 'Try again at a later time.', 'specific', 'request'),
    a('backup-storage', 'View storage availability', 'Free space for the backup.', 'specific', 'view'),
    a('backup-diagnostic', 'Download diagnostic report', 'A report you can share with support.', 'specific', 'view'),
  ],
  login: [
    a('login-details', 'View login details and risk score', 'What was unusual about this sign-in.', 'specific', 'view'),
    a('login-ip', 'Review IP and device information', 'Where the sign-in came from.', 'specific', 'view'),
    a('login-revoke', 'Revoke suspicious sessions', 'Sign out sessions you do not recognise.', 'specific', 'request', {approval: true}),
    a('login-mfa', 'Require MFA', 'Ask for a second factor on the next sign-in.', 'specific', 'request', {approval: true}),
    a('login-history', 'Review account security history', 'Earlier security events on this account.', 'specific', 'view'),
  ],
  recovery: [
    a('recovery-report', 'View recovery report', 'What was recovered.', 'specific', 'view'),
    a('recovery-evidence', 'Download recovery evidence', 'Evidence kept for this case.', 'specific', 'view'),
    a('recovery-timeline', 'View recovery timeline', 'Each step in order.', 'specific', 'view'),
    a('recovery-notify', 'Notify device owner', 'Tell the owner the device is back.', 'specific', 'request'),
    a('recovery-close', 'Close recovery case', 'Mark the case as finished.', 'specific', 'request', {approval: true}),
  ],
};

/** The menu for one automation: it depends on its status and on what kind of automation it is. Delete never removes records. */
export function buildMenu(kind: RecentKind, status: AutomationStatus): MenuAction[] {
  const items: MenuAction[] = [];
  const detail = status === 'Failed' ? a('view-error', 'View error', 'What went wrong in the last run.', 'inspect', 'view')
    : status === 'Pending' ? a('view-pending', 'View pending task', 'What this run is waiting for.', 'inspect', 'view')
    : status === 'Running' ? a('view-progress', 'View progress', 'How far the run has got.', 'inspect', 'view')
    : a('view-details', 'View details', 'Open the execution details.', 'inspect', 'view');
  items.push(detail,
    a('history', 'Execution history', 'Earlier runs, times and outcomes.', 'inspect', 'view'),
    a('audit', 'View audit trail', 'Who started it and what happened.', 'inspect', 'view'),
    a('report', 'Download report', 'A summary you can keep.', 'inspect', 'view'));

  if (status === 'Pending') items.push(
    a('retry', 'Retry execution', 'Run it again now.', 'operations', 'request'),
    a('inspect-queue', 'Inspect queue', 'Where it sits in the queue.', 'operations', 'view'),
    a('cancel', 'Cancel execution', 'Stop this run before it starts.', 'operations', 'confirm', {danger: true}),
    a('escalate', 'Escalate to administrator', 'Ask an administrator to look.', 'operations', 'confirm'));
  else if (status === 'Failed') items.push(
    a('retry', 'Retry execution', 'Run it again now.', 'operations', 'request'),
    a('troubleshoot', 'Troubleshoot', 'Guided checks for this failure.', 'operations', 'view'),
    a('escalate', 'Escalate to administrator', 'Ask an administrator to look.', 'operations', 'confirm'));
  else if (status === 'Running') items.push(
    a('inspect-logs', 'Inspect logs', 'Live log of this run.', 'operations', 'view'),
    a('cancel', 'Cancel execution', 'Stop the run in progress.', 'operations', 'confirm', {danger: true}));
  else if (status === 'Cancelled') items.push(
    a('retry', 'Retry execution', 'Run it again now.', 'operations', 'request'),
    a('escalate', 'Escalate to administrator', 'Ask an administrator to look.', 'operations', 'confirm'));
  else if (status === 'Executed' || status === 'Active') items.push(a('escalate', 'Escalate to administrator', 'Ask an administrator to look.', 'operations', 'confirm'));

  items.push(
    a('edit', 'Edit workflow', 'Change triggers, conditions and actions.', 'configuration', 'request', {approval: true}),
    a('duplicate', 'Duplicate automation', 'Start a copy of this setup.', 'configuration', 'request'),
    a('notifications', 'Notification settings', 'Choose how you are alerted.', 'configuration', 'request'),
    status === 'Disabled'
      ? a('enable', 'Enable automation', 'Allow it to run again.', 'configuration', 'confirm')
      : a('pause', 'Pause automation', 'Stop future runs for now.', 'configuration', 'confirm'));

  items.push(...BY_KIND[kind]);

  items.push(
    a('archive', 'Archive automation', 'Hide it. Its records are kept.', 'management', 'confirm'),
    a('delete', 'Delete automation', 'Remove the automation. Run records and audit evidence are always kept.', 'management', 'confirm', {danger: true}));

  return GROUP_ORDER.flatMap(group => items.filter(item => item.group === group));
}
