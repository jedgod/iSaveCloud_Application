/**
 * Staff Management Center: types and pure logic.
 *
 * Everything here is derived from data the API already serves to administrators (GET /api/operations/directory and
 * GET /api/operations/audit-logs). Nothing is invented: when a figure cannot be computed from that data it is not shown.
 * Keep React out of this file so the logic can be tested without rendering.
 */

/**
 * Roles this page will draw for. The page lives in two workspaces: /admin/staff (administrators, enforced by middleware) and
 * /staff/staff-management (the Staff sidebar). STAFF is included so the staff-side page is not just an "access denied" card; the operations
 * API remains the real guard and decides what each role actually receives (apps/api/src/routes/operations.js).
 */
export const STAFF_MANAGER_ROLES: ReadonlyArray<string> = ['SUPER_ADMIN', 'ADMIN', 'STAFF'];

export function canManageStaff(role: string | null | undefined): boolean {
  return STAFF_MANAGER_ROLES.includes(String(role ?? '').toUpperCase());
}

export type StaffRole = 'SUPER_ADMIN' | 'ADMIN' | 'DATABASE_ADMIN' | 'STAFF';

export const ROLE_META: Record<StaffRole, {label: string; color: string}> = {
  SUPER_ADMIN: {label: 'Super Administrators', color: '#3b82f6'},
  ADMIN: {label: 'Administrators', color: '#8b5cf6'},
  DATABASE_ADMIN: {label: 'Database Administrators', color: '#f59e0b'},
  STAFF: {label: 'Support Staff', color: '#22c55e'},
};

export const ROLE_ORDER: ReadonlyArray<StaffRole> = ['SUPER_ADMIN', 'ADMIN', 'DATABASE_ADMIN', 'STAFF'];

export function isStaffRole(role: string | null | undefined): role is StaffRole {
  return ROLE_ORDER.includes(String(role ?? '').toUpperCase() as StaffRole);
}

export type DirectoryUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  suspended: boolean;
  verified: boolean;
  teamId: string | null;
  team: string | null;
  mfa: boolean;
  lastActive: string | null;
  permissions?: string[];
};
export type DirectoryTeam = {id: string; name: string; members: number};
export type DirectoryInvite = {id: string; email: string; role: string; expiresAt: string; acceptedAt: string | null};
export type DirectoryResponse = {users: DirectoryUser[]; teams: DirectoryTeam[]; invites: DirectoryInvite[]};

export type AuditEvent = {
  id: string;
  time: string;
  actor?: {name?: string | null; email?: string | null} | null;
  action: string;
  type?: string;
  target?: string | null;
  source?: string;
  result?: string;
  severity?: string;
};

/** Customers are in the same directory table; only staff and administrators belong on this page. */
export function staffOf(users: ReadonlyArray<DirectoryUser>): DirectoryUser[] {
  return users.filter(user => isStaffRole(user.role)).map(user => ({...user, role: user.role.toUpperCase()}));
}

export type RoleCount = {role: StaffRole; label: string; color: string; count: number; percent: number};
export type StaffSummary = {
  total: number;
  active: number;
  suspended: number;
  assigned: number;
  pendingInvites: number;
  mfaEnabled: number;
  mfaPercent: number;
  roles: RoleCount[];
};

export function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/** An invitation is pending until it is accepted or expires. */
export function isPendingInvite(invite: DirectoryInvite, now: number): boolean {
  return !invite.acceptedAt && Date.parse(invite.expiresAt) > now;
}

export function summarizeStaff(users: ReadonlyArray<DirectoryUser>, invites: ReadonlyArray<DirectoryInvite>, now: number = Date.now()): StaffSummary {
  const staff = staffOf(users);
  const total = staff.length;
  const suspended = staff.filter(user => user.suspended).length;
  const mfaEnabled = staff.filter(user => user.mfa).length;
  return {
    total,
    active: total - suspended,
    suspended,
    assigned: staff.filter(user => Boolean(user.teamId)).length,
    pendingInvites: invites.filter(invite => isPendingInvite(invite, now)).length,
    mfaEnabled,
    mfaPercent: percentOf(mfaEnabled, total),
    roles: ROLE_ORDER.map(role => {
      const count = staff.filter(user => user.role === role).length;
      return {role, label: ROLE_META[role].label, color: ROLE_META[role].color, count, percent: percentOf(count, total)};
    }),
  };
}

export type Tone = 'green' | 'violet' | 'amber' | 'red' | 'blue' | 'teal';
export type StatKey = 'total' | 'active' | 'suspended' | 'assigned' | 'pending' | 'mfa';
export type StaffStat = {key: StatKey; value: string; label: string; badge: string; tone: Tone};

/** The badge words describe the state of the number itself. There is no history to compute trends from, so none are shown. */
export function buildStats(summary: StaffSummary): StaffStat[] {
  const {total, active, suspended, assigned, pendingInvites, mfaEnabled, mfaPercent} = summary;
  return [
    {key: 'total', value: String(total), label: 'Total Staff', badge: 'All staff roles', tone: 'blue'},
    {key: 'active', value: String(active), label: 'Active Staff', badge: `${percentOf(active, total)}% of staff`, tone: 'green'},
    {key: 'suspended', value: String(suspended), label: 'Suspended', badge: suspended === 0 ? 'None' : 'Review', tone: suspended === 0 ? 'green' : 'red'},
    {key: 'assigned', value: String(assigned), label: 'Assigned to Teams', badge: `${assigned} of ${total}`, tone: 'violet'},
    {key: 'pending', value: String(pendingInvites), label: 'Pending Invites', badge: pendingInvites === 0 ? 'None pending' : 'Requires Action', tone: pendingInvites === 0 ? 'green' : 'amber'},
    {
      key: 'mfa',
      value: `${mfaPercent}%`,
      label: 'MFA Enabled',
      badge: total === 0 ? 'No staff' : mfaEnabled === total ? 'Compliant' : `${total - mfaEnabled} without MFA`,
      tone: total > 0 && mfaEnabled === total ? 'green' : 'red',
    },
  ];
}

export function filterStaff(users: ReadonlyArray<DirectoryUser>, query: string): DirectoryUser[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...users];
  return users.filter(user => [user.name, user.email, user.role, ROLE_META[String(user.role).toUpperCase() as StaffRole]?.label, user.team].some(value => String(value ?? '').toLowerCase().includes(needle)));
}

export type TeamRow = {id: string; name: string; staffMembers: number};
/** Team sizes counted from STAFF accounts only (the directory's own member count also includes customers). */
export function teamRows(users: ReadonlyArray<DirectoryUser>, teams: ReadonlyArray<DirectoryTeam>): {rows: TeamRow[]; unassigned: number} {
  const staff = staffOf(users);
  return {
    rows: teams.map(team => ({id: team.id, name: team.name, staffMembers: staff.filter(user => user.teamId === team.id).length})),
    unassigned: staff.filter(user => !user.teamId).length,
  };
}

export type ActivityKind = 'invite' | 'role' | 'revoke' | 'team' | 'mfa' | 'other';
export type StaffActivity = {id: string; title: string; detail: string; time: string; kind: ActivityKind; status: 'Success' | 'Warning' | 'Failed'};

const STAFF_ACTION = /invit|permission|team|role|access|staff|suspend|reinstat|mfa|administrator|admin/i;
const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

export function activityKind(action: string): ActivityKind {
  if (/invit/i.test(action)) return 'invite';
  if (/suspend|revok|denied|reinstat/i.test(action)) return 'revoke';
  if (/mfa/i.test(action)) return 'mfa';
  if (/team/i.test(action)) return 'team';
  if (/role|permission|administrator|access/i.test(action)) return 'role';
  return 'other';
}

/** The newest admin-console events about people and access. The actor is shown; a raw id is never used as a label. */
export function staffActivities(events: ReadonlyArray<AuditEvent>, limit = 5): StaffActivity[] {
  return events
    .filter(event => (event.source ?? 'Admin console') === 'Admin console' && STAFF_ACTION.test(event.action))
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
    .slice(0, limit)
    .map(event => {
      const actor = event.actor?.name || event.actor?.email || 'System';
      const target = event.target && event.target.length <= 48 && !UUID_LIKE.test(event.target) ? ` · ${event.target}` : '';
      const failed = /fail|denied|error/i.test(`${event.result ?? ''} ${event.action}`);
      return {
        id: event.id,
        title: event.action,
        detail: `${actor}${target}`,
        time: event.time,
        kind: activityKind(event.action),
        status: failed ? 'Failed' : event.severity && event.severity !== 'Info' ? 'Warning' : 'Success',
      };
    });
}

const two = (value: number) => String(value).padStart(2, '0');

/** "Today, 04:20 PM" for today, otherwise "Dec 1, 04:20 PM". */
export function formatWhen(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const hours = date.getHours();
  const clock = `${two(hours % 12 || 12)}:${two(date.getMinutes())} ${hours >= 12 ? 'PM' : 'AM'}`;
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) return `Today, ${clock}`;
  return `${date.toLocaleString('en-US', {month: 'short'})} ${date.getDate()}, ${clock}`;
}

export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'Never';
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return 'Never';
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days}d ago` : new Date(at).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});
}

/** Arc lengths for an SVG donut drawn with stroke-dasharray. */
export function donutArcs(items: ReadonlyArray<{key: string; color: string; count: number}>, radius: number, gap = 2): Array<{key: string; color: string; length: number; offset: number}> {
  const circumference = 2 * Math.PI * radius;
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) return [];
  let offset = 0;
  return items.filter(item => item.count > 0).map(item => {
    const share = (item.count / total) * circumference;
    const arc = {key: item.key, color: item.color, length: Math.max(share - gap, 0.5), offset};
    offset += share;
    return arc;
  });
}

export type TabKey = 'overview' | 'directory' | 'roles' | 'assignments' | 'performance' | 'access' | 'idcards' | 'settings';
/** live: built from real data here. external: the real tool exists elsewhere in the app. unavailable: nothing exists to build it on yet. */
export type StaffTab = {key: TabKey; label: string; state: 'live' | 'external' | 'unavailable'; description: string; note?: string};

export const STAFF_TABS: ReadonlyArray<StaffTab> = [
  {key: 'overview', label: 'Overview', state: 'live', description: ''},
  {key: 'directory', label: 'Staff Directory', state: 'live', description: 'Every staff and administrator account, with role, team, MFA and status.'},
  {key: 'roles', label: 'Roles & Permissions', state: 'external', description: 'Roles and the department permissions granted to staff.', note: 'These are assigned in Users & Teams, where the change is checked and recorded.'},
  {key: 'assignments', label: 'Assignments', state: 'live', description: 'Teams and how many staff accounts are assigned to each.'},
  {key: 'performance', label: 'Performance', state: 'unavailable', description: 'How each staff member is doing across cases, response times and reviews.', note: 'No staff performance metrics are collected yet, so there is nothing to show.'},
  {key: 'access', label: 'Access Control', state: 'external', description: 'Suspend and reinstate staff access.', note: 'Suspending and reinstating accounts is done in Users & Teams.'},
  {key: 'idcards', label: 'ID Cards', state: 'unavailable', description: 'Generate a printable staff ID card.', note: 'There is no staff ID-card generator in iSaveCloud yet.'},
  {key: 'settings', label: 'Settings', state: 'unavailable', description: 'Defaults for onboarding, approval rules and MFA policy.', note: 'These settings are not configurable from this page yet.'},
];

// ---- live charts inside the summary tiles. Staff counts have no history in the directory, so each tile charts a live
// breakdown of the same accounts its number counts (every part comes from the directory response).
export type ChartPart = {key: string; label: string; value: number; color: string};
export type StatChart =
  | {kind: 'split' | 'bars'; parts: ChartPart[]; unit: [singular: string, plural: string]; caption: string}
  | {kind: 'people'; people: Array<{label: string; on: boolean}>; on: {label: string; color: string}; off: {label: string; color: string}; caption: string};

const DAY_MS = 86_400_000;

export function statCharts(
  users: ReadonlyArray<DirectoryUser>,
  invites: ReadonlyArray<DirectoryInvite>,
  teams: ReadonlyArray<DirectoryTeam>,
  now: number,
): Record<StatKey, StatChart> {
  const staff = staffOf(users);
  const who = (user: DirectoryUser) => user.name && user.name !== 'Customer' ? user.name : user.email;

  // Recency of each account's last activity, newest first.
  const age = (user: DirectoryUser) => (user.lastActive ? now - Date.parse(user.lastActive) : Infinity);
  const recency: ChartPart[] = [
    {key: 'today', label: 'Active in last 24 hours', value: staff.filter(user => age(user) <= DAY_MS).length, color: '#34d399'},
    {key: 'week', label: 'Active 1–7 days ago', value: staff.filter(user => age(user) > DAY_MS && age(user) <= 7 * DAY_MS).length, color: '#2dd4bf'},
    {key: 'month', label: 'Active 8–30 days ago', value: staff.filter(user => age(user) > 7 * DAY_MS && age(user) <= 30 * DAY_MS).length, color: '#38bdf8'},
    {key: 'older', label: 'Last active over 30 days ago', value: staff.filter(user => age(user) > 30 * DAY_MS && Number.isFinite(age(user))).length, color: '#64748b'},
    {key: 'never', label: 'Never signed in', value: staff.filter(user => !Number.isFinite(age(user))).length, color: '#334155'},
  ];

  const staffInvites = invites.filter(invite => isStaffRole(invite.role));
  const inviteSource = staffInvites.length > 0 ? staffInvites : invites;

  return {
    total: {
      kind: 'split', unit: ['account', 'accounts'], caption: 'By role',
      parts: ROLE_ORDER.map(role => ({key: role, label: ROLE_META[role].label, value: staff.filter(user => user.role === role).length, color: ROLE_META[role].color})),
    },
    active: {kind: 'bars', unit: ['account', 'accounts'], caption: 'Last activity', parts: recency},
    suspended: {
      kind: 'people', caption: 'One segment per account',
      on: {label: 'Suspended', color: '#fb7185'}, off: {label: 'Active', color: '#1f9d77'},
      people: staff.map(user => ({label: who(user), on: user.suspended})),
    },
    assigned: {
      kind: 'bars', unit: ['member', 'members'], caption: 'Members per team',
      parts: [
        ...teams.map(team => ({key: team.id, label: team.name, value: staff.filter(user => user.teamId === team.id).length, color: '#a78bfa'})),
        {key: 'unassigned', label: 'No team', value: staff.filter(user => !user.teamId).length, color: '#475569'},
      ],
    },
    pending: {
      kind: 'split', unit: ['invite', 'invites'], caption: 'Invites by status',
      parts: [
        {key: 'pending', label: 'Pending', value: inviteSource.filter(invite => isPendingInvite(invite, now)).length, color: '#fbbf24'},
        {key: 'accepted', label: 'Accepted', value: inviteSource.filter(invite => Boolean(invite.acceptedAt)).length, color: '#34d399'},
        {key: 'expired', label: 'Expired', value: inviteSource.filter(invite => !invite.acceptedAt && Date.parse(invite.expiresAt) <= now).length, color: '#64748b'},
      ],
    },
    mfa: {
      kind: 'people', caption: 'One segment per account',
      on: {label: 'MFA on', color: '#34d399'}, off: {label: 'No MFA', color: '#fb7185'},
      people: staff.map(user => ({label: who(user), on: user.mfa})),
    },
  };
}
