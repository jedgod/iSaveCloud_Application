/**
 * Admin Center: types and pure logic.
 *
 * Every figure on this page comes from an endpoint the admin area already uses:
 *   GET /api/admin/overview                      users, active users, storage, MFA, storage history
 *   GET /api/operations/directory                staff accounts (reused from Staff Management)
 *   GET /api/operations/security-overview?days=  open alerts, alert series by severity, recent alerts, MFA and file protection
 *   GET /api/operations/devices-overview?days=   registered devices, trust, high-risk live sessions
 *   GET /api/operations/settings-overview        database, storage and backup status
 *   GET /api/mdm/health                          device-management service health
 * When a figure cannot be computed from those, it is not shown. Keep React out of this file so the logic can be tested without rendering.
 */
import {staffOf, summarizeStaff} from '../staff-management/staff-data';
import type {DirectoryResponse} from '../staff-management/staff-data';

/** The operations endpoints behind this page treat exactly these roles as administrators; the API is the real guard. */
export const ADMIN_CENTER_ROLES: ReadonlyArray<string> = ['SUPER_ADMIN', 'ADMIN'];

export function canViewAdminCenter(role: string | null | undefined): boolean {
  return ADMIN_CENTER_ROLES.includes(String(role ?? '').toUpperCase());
}

export const RANGE_OPTIONS: ReadonlyArray<{days: 7 | 30 | 90; label: string}> = [
  {days: 7, label: 'Last 7 days'},
  {days: 30, label: 'Last 30 days'},
  {days: 90, label: 'Last 90 days'},
];
export const DEFAULT_RANGE = 7 as const;

// ---- response shapes (only the fields this page reads)
export type AdminOverview = {updatedAt?: string; users: number | null; activeUsers: number | null; storageBytes: string | null; alerts: number | null; mfaEnabled: number | null; storageSeries: Array<{date: string; bytes: string}> | null};
export type SeverityDay = {day: string; critical: number; high: number; medium: number; low: number; info: number};
export type SecurityAlert = {key: string; type: string; time: string; title: string; user: string | null; source: string; severity: string; status: string};
export type SecurityOverview = {
  available: boolean;
  days: number;
  kpis: {openAlerts: number; openAlertsChange: number | null; mfaPercent: number; mfaUsers: number; totalUsers: number; riskySignIns: number; protectedPercent: number | null; files: number};
  series: SeverityDay[];
  alerts: SecurityAlert[];
};
export type DeviceRow = {id: string; name: string; trust: string; status: string; location: string | null; createdAt?: string | null};
export type RiskSession = {id: string; email: string | null; client: string | null; ip: string | null; lastUsedAt: string; reason: string | null};
export type DevicesOverview = {
  available: boolean;
  days: number;
  kpis: {devices: number; devicesChange: number | null; devicesNew: number; activeSessions: number; untrusted: number; highRisk: number};
  devices: DeviceRow[];
  riskSessions: RiskSession[];
};
export type SettingsOverview = {status: {environment?: string; release?: string; database: {ok: boolean; responseMs?: number}; storage: {configured: boolean}; backup: {status: string; at: string} | null}};
export type MdmHealth = {ok: boolean; deadOutbox?: number; credentialsOk?: boolean; migrations?: number};

export type WorkspaceOverview = {users: {total: number; active: number}; staff: {total: number; active: number}; workflows: {total: number; enabled: number}; executions: {total: number; completed: number; failed: number}; pendingApprovals: number; eventsLast24Hours: number};
export type Remote<T> = {state: 'loading'} | {state: 'ready'; data: T} | {state: 'error'; message: string; status?: number};
/** One country on the Global User Map: where users registered from (their registration profile), not live IP geolocation. */
export type UserMapCountry = {code: string; name: string; region: string; lat: number; lng: number; users: number; share: number};
export type UserMap = {summary: {users: number; countries: number; unrecognized: number}; countries: UserMapCountry[]};
/** Registrations per UTC day (Global User Map trend). */
export type UserTrend = {trend: Array<{date: string; registrations: number}>};
export type SourceKey = 'overview' | 'directory' | 'security' | 'devices' | 'settings' | 'mdm' | 'workspace' | 'usermap' | 'usertrend';
export type Sources = {overview: Remote<AdminOverview>; directory: Remote<DirectoryResponse>; security: Remote<SecurityOverview>; devices: Remote<DevicesOverview>; settings: Remote<SettingsOverview>; mdm: Remote<MdmHealth>; workspace: Remote<WorkspaceOverview>; usermap: Remote<UserMap>; usertrend: Remote<UserTrend>};

export const LOADING_SOURCES: Sources = {overview: {state: 'loading'}, directory: {state: 'loading'}, security: {state: 'loading'}, devices: {state: 'loading'}, settings: {state: 'loading'}, mdm: {state: 'loading'}, workspace: {state: 'loading'}, usermap: {state: 'loading'}, usertrend: {state: 'loading'}};

export function dataOf<T>(remote: Remote<T>): T | null {
  return remote.state === 'ready' ? remote.data : null;
}

// ---- shape guards: a malformed response becomes a visible error, never a crash or a silent zero
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isAdminOverview = (value: unknown): value is AdminOverview => isObject(value) && 'users' in value && 'storageBytes' in value;
export const isDirectory = (value: unknown): value is DirectoryResponse => isObject(value) && Array.isArray(value.users);
export const isSecurityOverview = (value: unknown): value is SecurityOverview => isObject(value) && isObject(value.kpis) && Array.isArray(value.series) && Array.isArray(value.alerts);
export const isDevicesOverview = (value: unknown): value is DevicesOverview => isObject(value) && isObject(value.kpis) && Array.isArray(value.devices) && Array.isArray(value.riskSessions);
export const isSettingsOverview = (value: unknown): value is SettingsOverview => isObject(value) && isObject(value.status) && isObject((value.status as Record<string, unknown>).database);
export const isUserMap = (value: unknown): value is UserMap =>
  isObject(value) && isObject(value.summary) && Array.isArray(value.countries)
  && value.countries.every(item => isObject(item) && typeof item.code === 'string' && typeof item.lat === 'number' && typeof item.lng === 'number' && typeof item.users === 'number');
export const isUserTrend = (value: unknown): value is UserTrend => isObject(value) && Array.isArray(value.trend) && value.trend.every(item => isObject(item) && typeof item.date === 'string');
export const isMdmHealth = (value: unknown): value is MdmHealth => isObject(value) && typeof value.ok === 'boolean';
export const isWorkspaceOverview = (value: unknown): value is WorkspaceOverview => isObject(value) && isObject(value.users) && isObject(value.staff) && isObject(value.workflows) && isObject(value.executions) && typeof value.pendingApprovals === 'number' && typeof value.eventsLast24Hours === 'number';

// ---- formatting
export function formatBytes(value: number | string | null | undefined): string {
  const bytes = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${unit === 0 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
}

/** 'YYYY-MM-DD' -> 'Dec 1' (no time zone shifting: the day is already a calendar date). */
export function formatDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!match) return day;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[Number(match[2]) - 1] ?? match[2]} ${Number(match[3])}`;
}

export function formatCount(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
}

function percentText(value: number): string {
  return Math.abs(value) >= 100 ? String(Math.round(Math.abs(value))) : Math.abs(value).toFixed(1);
}

export type ChangeBadge = {text: string; direction: 'up' | 'down' | 'flat'; tone: 'green' | 'red' | 'blue'};
/** goodWhen says which direction is good news: more users is good, more alerts is not. */
export function changeBadge(change: number | null | undefined, goodWhen: 'up' | 'down'): ChangeBadge | null {
  if (typeof change !== 'number' || !Number.isFinite(change)) return null;
  if (Math.abs(change) < 0.05) return {text: '0%', direction: 'flat', tone: 'blue'};
  const direction = change > 0 ? 'up' : 'down';
  return {text: `${change > 0 ? '+' : '−'}${percentText(change)}%`, direction, tone: direction === goodWhen ? 'green' : 'red'};
}

/** Growth from the first non-zero day to the last, for the storage history. Null when there is nothing to compare. */
export function storageGrowth(series: ReadonlyArray<{bytes: string}> | null | undefined): number | null {
  if (!series || series.length < 2) return null;
  const values = series.map(item => Number(item.bytes));
  const first = values.find(value => Number.isFinite(value) && value > 0);
  const last = values[values.length - 1];
  if (first === undefined || !Number.isFinite(last)) return null;
  return ((last - first) / first) * 100;
}

// ---- KPI cards
export type Tone = 'green' | 'violet' | 'amber' | 'red' | 'blue' | 'teal';
export type KpiKey = 'users' | 'staff' | 'devices' | 'alerts' | 'storage';
export type Kpi = {key: KpiKey; label: string; value: string; badge: string | null; tone: Tone; direction?: 'up' | 'down' | 'flat'; hint?: string};

export function buildKpis(sources: Sources, days: number): Kpi[] {
  const overview = dataOf(sources.overview);
  const directory = dataOf(sources.directory);
  const security = dataOf(sources.security);
  const devices = dataOf(sources.devices);
  const staff = directory ? summarizeStaff(directory.users, directory.invites) : null;

  const deviceChange = changeBadge(devices?.kpis.devicesChange, 'up');
  const alertChange = changeBadge(security?.kpis.openAlertsChange, 'down');
  const growth = changeBadge(storageGrowth(overview?.storageSeries), 'up');

  return [
    {key: 'users', label: 'Total Users', value: formatCount(overview?.users), badge: overview?.activeUsers != null ? `${formatCount(overview.activeUsers)} active (30d)` : null, tone: 'blue'},
    {key: 'staff', label: 'Staff Accounts', value: staff ? formatCount(staff.total) : '—', badge: staff ? (staff.total === 0 ? 'No staff' : `${staff.mfaPercent}% MFA`) : null, tone: staff && staff.total > 0 && staff.mfaPercent === 100 ? 'green' : 'amber'},
    {
      key: 'devices', label: 'Registered Devices', value: formatCount(devices?.kpis.devices),
      badge: deviceChange ? deviceChange.text : devices ? `${formatCount(devices.kpis.devicesNew)} new` : null,
      tone: deviceChange?.tone ?? 'blue', direction: deviceChange?.direction, hint: `Change in new registrations compared with the previous ${days} days`,
    },
    {
      key: 'alerts', label: 'Security Alerts', value: formatCount(security?.kpis.openAlerts),
      badge: alertChange ? alertChange.text : security ? `Last ${days} days` : null,
      tone: alertChange?.tone ?? (security && security.kpis.openAlerts > 0 ? 'amber' : 'green'), direction: alertChange?.direction, hint: `Open alerts, compared with the previous ${days} days`,
    },
    {key: 'storage', label: 'Total Storage', value: formatBytes(overview?.storageBytes), badge: growth ? growth.text : null, tone: growth?.tone ?? 'violet', direction: growth?.direction, hint: 'Growth over the last 30 days'},
  ];
}

// ---- alert series, trend and severity distribution
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export const SEVERITIES: ReadonlyArray<{key: Severity; label: string; color: string}> = [
  {key: 'critical', label: 'Critical', color: '#ef4444'},
  {key: 'high', label: 'High', color: '#f97316'},
  {key: 'medium', label: 'Medium', color: '#f59e0b'},
  {key: 'low', label: 'Low', color: '#3b82f6'},
  {key: 'info', label: 'Info', color: '#22c55e'},
];

export function severityTotals(series: ReadonlyArray<SeverityDay> | null | undefined): {total: number; items: Array<{key: Severity; label: string; color: string; count: number; percent: number}>} {
  const days = series ?? [];
  const sums = Object.fromEntries(SEVERITIES.map(item => [item.key, days.reduce((sum, day) => sum + (Number(day[item.key]) || 0), 0)])) as Record<Severity, number>;
  const total = SEVERITIES.reduce((sum, item) => sum + sums[item.key], 0);
  return {total, items: SEVERITIES.map(item => ({...item, count: sums[item.key], percent: total > 0 ? Math.round((sums[item.key] / total) * 100) : 0}))};
}

/** Alerts per day: everything above Info. */
export function alertTrend(series: ReadonlyArray<SeverityDay> | null | undefined): Array<{day: string; value: number}> {
  return (series ?? []).map(day => ({day: day.day, value: (Number(day.critical) || 0) + (Number(day.high) || 0) + (Number(day.medium) || 0) + (Number(day.low) || 0)}));
}

/** The smallest "nice" axis maximum at or above the data. */
export function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= value) return step * magnitude;
  return 10 * magnitude;
}

export type ChartGeometry = {line: string; area: string; max: number; points: Array<{x: number; y: number}>};
/** SVG path data for a line and its filled area inside a width x height box. One point sits in the middle. */
export function chartGeometry(values: ReadonlyArray<number>, width: number, height: number, pad = 2): ChartGeometry {
  const max = niceMax(Math.max(0, ...values));
  if (values.length === 0) return {line: '', area: '', max, points: []};
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  const points = values.map((value, index) => ({x: values.length > 1 ? pad + index * step : width / 2, y: pad + (height - pad * 2) * (1 - value / max)}));
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  const area = `${line} L${points[points.length - 1].x.toFixed(1)} ${height - pad} L${points[0].x.toFixed(1)} ${height - pad} Z`;
  return {line, area, max, points};
}

// ---- security posture: a transparent "checks passing" figure, not an invented score
export type CheckKey = 'mfa' | 'alerts' | 'sessions' | 'files' | 'backup';
export type CheckState = 'pass' | 'fail' | 'unknown';
export type PostureCheck = {key: CheckKey; label: string; state: CheckState; detail: string};

export const CHECK_HINTS: Record<CheckKey, string> = {
  mfa: 'Every staff account has multi-factor authentication turned on',
  alerts: 'There are no open Critical or High security alerts',
  sessions: 'No live session is flagged as high risk',
  files: 'All stored files are protected',
  backup: 'The most recent backup completed successfully',
};

export function postureChecks(sources: Sources): PostureCheck[] {
  const directory = dataOf(sources.directory);
  const security = dataOf(sources.security);
  const devices = dataOf(sources.devices);
  const settings = dataOf(sources.settings);

  const staff = directory ? staffOf(directory.users) : null;
  const withoutMfa = staff ? staff.filter(user => !user.mfa).length : 0;
  const serious = security ? security.alerts.filter(alert => alert.status !== 'RESOLVED' && ['critical', 'high'].includes(String(alert.severity).toLowerCase())).length : 0;
  const protectedPercent = security?.kpis.protectedPercent;
  const backup = settings?.status.backup;

  return [
    {
      key: 'mfa', label: 'MFA Enforcement',
      state: !staff ? 'unknown' : staff.length === 0 ? 'unknown' : withoutMfa === 0 ? 'pass' : 'fail',
      detail: !staff ? 'Unavailable' : staff.length === 0 ? 'No staff' : withoutMfa === 0 ? 'All staff' : `${withoutMfa} without`,
    },
    {
      key: 'alerts', label: 'Serious Alerts',
      state: !security || !security.available ? 'unknown' : serious === 0 ? 'pass' : 'fail',
      detail: !security || !security.available ? 'Unavailable' : serious === 0 ? 'None open' : `${serious} open`,
    },
    {
      key: 'sessions', label: 'Session Risk',
      state: !devices || !devices.available ? 'unknown' : devices.kpis.highRisk === 0 ? 'pass' : 'fail',
      detail: !devices || !devices.available ? 'Unavailable' : devices.kpis.highRisk === 0 ? 'None' : `${devices.kpis.highRisk} risky`,
    },
    {
      key: 'files', label: 'File Protection',
      state: typeof protectedPercent !== 'number' ? 'unknown' : protectedPercent >= 100 ? 'pass' : 'fail',
      detail: typeof protectedPercent !== 'number' ? (security ? 'No files' : 'Unavailable') : `${Math.round(protectedPercent)}%`,
    },
    {
      key: 'backup', label: 'Backup Integrity',
      state: !settings ? 'unknown' : backup && /success|complete|ok|healthy/i.test(backup.status) ? 'pass' : 'fail',
      detail: !settings ? 'Unavailable' : !backup ? 'None recorded' : /success|complete|ok|healthy/i.test(backup.status) ? 'OK' : `Last: ${backup.status.toLowerCase()}`,
    },
  ];
}

export type PostureScore = {passing: number; evaluated: number; total: number; percent: number | null; label: 'Excellent' | 'Good' | 'Needs attention' | 'Unknown'};
/** Checks that could not be evaluated are left out of the percentage rather than counted as passed or failed. */
export function postureScore(checks: ReadonlyArray<PostureCheck>): PostureScore {
  const evaluated = checks.filter(check => check.state !== 'unknown');
  const passing = evaluated.filter(check => check.state === 'pass').length;
  if (evaluated.length === 0) return {passing: 0, evaluated: 0, total: checks.length, percent: null, label: 'Unknown'};
  const percent = Math.round((passing / evaluated.length) * 100);
  return {passing, evaluated: evaluated.length, total: checks.length, percent, label: percent === 100 ? 'Excellent' : percent >= 80 ? 'Good' : 'Needs attention'};
}

// ---- recent security events
export type EventTone = 'red' | 'amber' | 'green' | 'blue';
export type SecurityEvent = {id: string; title: string; detail: string; time: string; severity: string; tone: EventTone; kind: 'signin' | 'file' | 'other'};

export function severityTone(severity: string): EventTone {
  const level = String(severity).toLowerCase();
  if (level === 'critical' || level === 'high') return 'red';
  if (level === 'medium') return 'amber';
  if (level === 'low') return 'green';
  return 'blue';
}

export function recentSecurityEvents(alerts: ReadonlyArray<SecurityAlert> | null | undefined, limit = 5): SecurityEvent[] {
  return [...(alerts ?? [])]
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
    .slice(0, limit)
    .map(alert => ({
      id: alert.key,
      title: alert.title,
      detail: `${alert.user || 'System'} · ${alert.source}`,
      time: alert.time,
      severity: alert.severity,
      tone: severityTone(alert.severity),
      kind: alert.type === 'signin' ? 'signin' : alert.type === 'file' ? 'file' : 'other',
    }));
}

// ---- system health
export type HealthState = 'ok' | 'warn' | 'down' | 'unknown';
export type HealthTile = {key: 'api' | 'database' | 'storage' | 'mdm'; label: string; status: string; state: HealthState; detail?: string};

export function healthTiles(sources: Sources): HealthTile[] {
  const anyReady = Object.values(sources).some(source => source.state === 'ready');
  const settings = dataOf(sources.settings);
  const mdm = sources.mdm;
  const mdmData = dataOf(mdm);
  return [
    {key: 'api', label: 'API Services', status: anyReady ? 'Online' : sources.overview.state === 'loading' ? 'Checking…' : 'Unreachable', state: anyReady ? 'ok' : sources.overview.state === 'loading' ? 'unknown' : 'down'},
    {
      key: 'database', label: 'Database (PostgreSQL)',
      status: !settings ? (sources.settings.state === 'loading' ? 'Checking…' : 'Unknown') : settings.status.database.ok ? 'Healthy' : 'Down',
      state: !settings ? 'unknown' : settings.status.database.ok ? 'ok' : 'down',
      detail: settings?.status.database.ok && typeof settings.status.database.responseMs === 'number' ? `${Math.round(settings.status.database.responseMs)} ms` : undefined,
    },
    {
      key: 'storage', label: 'Storage',
      status: !settings ? (sources.settings.state === 'loading' ? 'Checking…' : 'Unknown') : settings.status.storage.configured ? 'Configured' : 'Not configured',
      state: !settings ? 'unknown' : settings.status.storage.configured ? 'ok' : 'warn',
    },
    {
      key: 'mdm', label: 'Device Management',
      status: mdm.state === 'loading' ? 'Checking…' : !mdmData ? 'Unreachable' : !mdmData.ok ? 'Unhealthy' : (mdmData.deadOutbox ?? 0) > 0 ? 'Needs attention' : 'Healthy',
      state: mdm.state === 'loading' ? 'unknown' : !mdmData ? 'down' : !mdmData.ok ? 'down' : (mdmData.deadOutbox ?? 0) > 0 ? 'warn' : 'ok',
      detail: mdmData && (mdmData.deadOutbox ?? 0) > 0 ? `${mdmData.deadOutbox} failed jobs` : undefined,
    },
  ];
}

export function overallHealth(tiles: ReadonlyArray<HealthTile>): {state: 'ok' | 'warn' | 'down' | 'unknown'; text: string} {
  const known = tiles.filter(tile => tile.state !== 'unknown');
  if (known.length === 0) return {state: 'unknown', text: 'Checking systems…'};
  const down = known.filter(tile => tile.state === 'down').length;
  const warn = known.filter(tile => tile.state === 'warn').length;
  if (down > 0) return {state: 'down', text: `${down} system${down === 1 ? '' : 's'} down`};
  if (warn > 0) return {state: 'warn', text: `${warn} need${warn === 1 ? 's' : ''} attention`};
  return {state: 'ok', text: known.length === tiles.length ? 'All Systems Operational' : 'No problems found'};
}

// ---- access and IP monitoring
export type AccessSummary = {trusted: number; untrusted: number; highRisk: number; countries: number; risky: RiskSession[]};

/** "City, Country" locations: count distinct countries. A location with no comma is a street address and says nothing about country. */
export function distinctCountries(devices: ReadonlyArray<DeviceRow>): number {
  const countries = new Set<string>();
  for (const device of devices) {
    const parts = String(device.location ?? '').split(',').map(part => part.trim()).filter(Boolean);
    if (parts.length >= 2) countries.add(parts[parts.length - 1].toLowerCase());
  }
  return countries.size;
}

export function accessSummary(devices: DevicesOverview | null): AccessSummary | null {
  if (!devices) return null;
  return {
    trusted: Math.max(devices.kpis.devices - devices.kpis.untrusted, 0),
    untrusted: devices.kpis.untrusted,
    highRisk: devices.kpis.highRisk,
    countries: distinctCountries(devices.devices ?? []),
    risky: (devices.riskSessions ?? []).slice(0, 3),
  };
}

// ---- navigation: every one of these is a real page in the app
export const ADMIN_SECTIONS: ReadonlyArray<{key: string; label: string; href: string}> = [
  {key: 'overview', label: 'Overview', href: '/admin/admin-center'},
  {key: 'users', label: 'User Management', href: '/admin/users'},
  {key: 'staff', label: 'Staff', href: '/admin/staff'},
  {key: 'automation', label: 'Workflow & Automation', href: '/admin/automation'},
  {key: 'security', label: 'Security', href: '/admin/security'},
  {key: 'compliance', label: 'Compliance', href: '/admin/audit'},
  // The admin and staff workspaces do not share pages, so these point at admin pages, not at /staff/*.
  {key: 'operations', label: 'Operations', href: '/admin/reviews'},
  {key: 'reports', label: 'Reports', href: '/admin/analytics'},
  {key: 'system', label: 'System', href: '/admin/integrations'},
  {key: 'settings', label: 'Settings', href: '/admin/settings'},
];

export const QUICK_ACTIONS: ReadonlyArray<{key: string; label: string; href: string}> = [
  {key: 'users', label: 'Manage Users', href: '/admin/users'},
  {key: 'staff', label: 'Manage Staff', href: '/admin/staff'},
  {key: 'roles', label: 'Assign Roles', href: '/admin/users'},
  {key: 'alerts', label: 'Review Alerts', href: '/admin/security'},
  {key: 'ip', label: 'IP Monitoring', href: '/admin/devices'},
  {key: 'reports', label: 'Generate Reports', href: '/admin/analytics'},
  {key: 'settings', label: 'System Settings', href: '/admin/settings'},
  {key: 'audit', label: 'Audit Logs', href: '/admin/audit'},
];

// ---- live charts inside the KPI tiles (every point comes from an API response; nothing is interpolated or invented)
export type SparkPoint = {label: string; value: number};
export type KpiChart =
  | {kind: 'line' | 'bars'; points: SparkPoint[]; unit: 'count' | 'bytes'; caption: string}
  | {kind: 'meter'; segments: Array<{label: string; on: boolean}>; onLabel: string; offLabel: string; caption: string};

/** The last `days` UTC calendar days, oldest first, as YYYY-MM-DD. */
export function lastDays(days: number, now: number = Date.now()): string[] {
  return Array.from({length: days}, (_, index) => new Date(now - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10));
}

export function kpiCharts(sources: Sources, days: number, now: number = Date.now()): Partial<Record<KpiKey, KpiChart>> {
  const charts: Partial<Record<KpiKey, KpiChart>> = {};
  const overview = dataOf(sources.overview);
  const directory = dataOf(sources.directory);
  const security = dataOf(sources.security);
  const devices = dataOf(sources.devices);
  const userTrend = dataOf(sources.usertrend);

  // Total users per day: today's total, walked back by each day's registrations (Global User Map trend, daily UTC buckets).
  if (overview?.users != null && userTrend && userTrend.trend.length > 0) {
    const trend = userTrend.trend.slice(-days);
    const totals: number[] = new Array(trend.length);
    let running = overview.users;
    for (let index = trend.length - 1; index >= 0; index -= 1) {
      totals[index] = Math.max(running, 0);
      running -= Number(trend[index].registrations) || 0;
    }
    charts.users = {kind: 'line', unit: 'count', caption: `Total users, last ${trend.length} days`, points: trend.map((point, index) => ({label: formatDay(point.date), value: totals[index]}))};
  }

  // Staff: there is no staff history, so this is a live meter, one segment per staff account, lit when it has MFA.
  if (directory) {
    const staff = staffOf(directory.users);
    if (staff.length > 0) {
      charts.staff = {
        kind: 'meter', onLabel: 'MFA on', offLabel: 'No MFA',
        caption: `${staff.filter(user => user.mfa).length} of ${staff.length} staff with MFA`,
        segments: staff.map(user => ({label: user.name || user.email, on: Boolean(user.mfa)})),
      };
    }
  }

  // Registered devices per day: devices created on or before each day (the overview returns each device's createdAt).
  if (devices && devices.devices.some(device => device.createdAt)) {
    const created = devices.devices.map(device => (device.createdAt ? new Date(device.createdAt).getTime() : 0));
    charts.devices = {
      kind: 'line', unit: 'count', caption: `Registered devices, last ${days} days`,
      points: lastDays(days, now).map(day => {
        const end = new Date(`${day}T00:00:00Z`).getTime() + 86_400_000;
        return {label: formatDay(day), value: created.filter(time => time < end).length};
      }),
    };
  }

  // Alerts per day above Info, the same figures as the Risk Trend.
  if (security && security.series.length > 0) {
    charts.alerts = {kind: 'bars', unit: 'count', caption: `Alerts per day (above Info), last ${security.series.length} days`, points: alertTrend(security.series).map(point => ({label: formatDay(point.day), value: point.value}))};
  }

  // Stored bytes at the end of each of the last 30 days (admin overview).
  if (overview?.storageSeries && overview.storageSeries.length > 1) {
    charts.storage = {kind: 'line', unit: 'bytes', caption: `Stored data, last ${overview.storageSeries.length} days`, points: overview.storageSeries.map(point => ({label: point.date, value: Number(point.bytes) || 0}))};
  }
  return charts;
}
