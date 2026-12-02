'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import Link from 'next/link';
import {
  Ban,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Download,
  Mail,
  MoreVertical,
  Search,
  UserPlus,
  Users,
  Workflow,
} from 'lucide-react';
import AdminShell, {initials} from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import GeoScopeBar from '@/components/admin/geo-scope-bar';
import {readGeoScope, withGeo, type GeoScope} from '@/lib/geo-scope';
import s from './users.module.css';

type DirUser = {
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

// Staff always have Support; every other department is granted by a Super Admin and enforced by the API.
const DEPARTMENTS: [string, string][] = [
  ['storage', 'Storage'],
  ['sharing', 'Sharing & Recovery'],
  ['security', 'Security & Ownership'],
  ['billing', 'Billing'],
  ['platform', 'Incidents & Platform'],
  ['communications', 'Communications'],
  ['directory', 'Directory'],
  ['audit', 'Audit & Reports'],
  ['catalog', 'Device Catalog'],
];
type Team = {id: string; name: string; members: number};
type Invite = {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  acceptedAt: string | null;
};
type Me = {id: string; name: string; role: string};
type Tab = 'all' | 'active' | 'invited' | 'suspended';
type RoleLabel = 'Admin' | 'Staff' | 'Member';

const PRIVILEGED = ['SUPER_ADMIN', 'DATABASE_ADMIN'];
const ROLE_VALUE: Record<RoleLabel, string> = {
  Admin: 'ADMIN',
  Staff: 'STAFF',
  Member: 'USER',
};

function roleLabel(role: string): RoleLabel {
  const value = role.toUpperCase();
  if (['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'].includes(value)) return 'Admin';
  return value === 'STAFF' ? 'Staff' : 'Member';
}
function maskEmail(email: string) {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}
function relative(value: string | null) {
  if (!value) return 'Never';
  const seconds = Math.max(
    0,
    Math.round((Date.now() - new Date(value).getTime()) / 1000),
  );
  const units: [number, string][] = [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ];
  for (const [size, name] of units) {
    if (seconds >= size) {
      const count = Math.floor(seconds / size);
      return `${count} ${name}${count === 1 ? '' : 's'} ago`;
    }
  }
  return 'Just now';
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fusers');
    throw new Error('Sign in to continue.');
  }
  const result = await response
    .json()
    .catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok)
    throw new Error(
      result.error ||
        (response.status === 403
          ? 'Administrator access is required.'
          : 'Unable to complete the operation.'),
    );
  return result;
}

type Dialog =
  | {kind: 'invite'}
  | {kind: 'team'}
  | {kind: 'details'; user: DirUser; grants: string[]}
  | {
      kind: 'confirm';
      title: string;
      body: string;
      action: string;
      run: () => Promise<void>;
    }
  | {kind: 'token'; email: string; link: string; hours: number}
  | null;

export default function UsersAndTeamsPage() {
  const [users, setUsers] = useState<DirUser[]>([]);
  const [geo, setGeo] = useState<GeoScope>({countryCode: '', regionCode: ''});
  const [teams, setTeams] = useState<Team[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [mfaFilter, setMfaFilter] = useState('');
  const [sortDesc, setSortDesc] = useState(true);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  // Fixed coordinates so the menu is never clipped by the scrolling table.
  const [menuPos, setMenuPos] = useState<{x: number; y: number; up: boolean}>({x: 0, y: 0, up: false});
  const [bulkMenu, setBulkMenu] = useState<'role' | 'team' | 'more' | null>(
    null,
  );
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 5000);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const [directory, summary] = await Promise.all([
        api(withGeo('directory', readGeoScope())),
        api('summary'),
      ]);
      setUsers(directory.users);
      setGeo(readGeoScope());
      setTeams(directory.teams);
      setInvites(directory.invites);
      setMe({
        id: summary.user?.id || '',
        name: summary.user?.name || 'Administrator',
        role: summary.user?.role || 'ADMIN',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // Close open menus on outside click or Escape.
  useEffect(() => {
    const close = (event?: Event) => {
      // Clicks inside a menu area are handled by that menu itself.
      if (event?.target instanceof Element && event.target.closest('[data-menu-root]')) return;
      setRowMenu(null);
      setBulkMenu(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRowMenu(null);
        setBulkMenu(null);
        setDialog(null);
      }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', key);
    };
  }, []);

  const pendingInvites = useMemo(
    () =>
      invites.filter(
        invite => !invite.acceptedAt && new Date(invite.expiresAt) > new Date(),
      ),
    [invites],
  );
  const counts = useMemo(
    () => ({
      active: users.filter(user => !user.suspended).length,
      suspended: users.filter(user => user.suspended).length,
    }),
    [users],
  );

  const locked = useCallback(
    (user: DirUser) =>
      user.id === me?.id || PRIVILEGED.includes(user.role.toUpperCase()),
    [me],
  );

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    const list = users.filter(user => {
      if (tab === 'active' && user.suspended) return false;
      if (tab === 'suspended' && !user.suspended) return false;
      if (teamFilter && (teamFilter === 'none' ? user.teamId : user.teamId !== teamFilter))
        return false;
      if (roleFilter && roleLabel(user.role) !== roleFilter) return false;
      if (statusFilter === 'Active' && user.suspended) return false;
      if (statusFilter === 'Suspended' && !user.suspended) return false;
      if (mfaFilter === 'enabled' && !user.mfa) return false;
      if (mfaFilter === 'disabled' && user.mfa) return false;
      return (
        !term ||
        user.name.toLowerCase().includes(term) ||
        user.email.toLowerCase().includes(term)
      );
    });
    list.sort((a, b) => {
      const x = a.lastActive ? new Date(a.lastActive).getTime() : 0;
      const y = b.lastActive ? new Date(b.lastActive).getTime() : 0;
      return sortDesc ? y - x : x - y;
    });
    return list;
  }, [users, tab, query, teamFilter, roleFilter, statusFilter, mfaFilter, sortDesc]);

  const inviteRows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return pendingInvites.filter(
      invite => !term || invite.email.toLowerCase().includes(term),
    );
  }, [pendingInvites, query]);

  const showingInvites = tab === 'invited';
  const total = showingInvites ? inviteRows.length : rows.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * pageSize;
  const pageUsers = rows.slice(start, start + pageSize);
  const pageInvites = inviteRows.slice(start, start + pageSize);
  const pageIds = pageUsers.map(user => user.id);
  const allOnPage = pageIds.length > 0 && pageIds.every(id => selected.has(id));
  const anyFilter = Boolean(
    query || teamFilter || roleFilter || statusFilter || mfaFilter,
  );

  useEffect(() => setPage(0), [tab, query, teamFilter, roleFilter, statusFilter, mfaFilter, pageSize]);

  function clearFilters() {
    setQuery('');
    setTeamFilter('');
    setRoleFilter('');
    setStatusFilter('');
    setMfaFilter('');
  }

  function toggle(id: string) {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Runs one account change per user; privileged and own accounts are skipped by design.
  async function applyAction(
    ids: string[],
    body: Record<string, unknown>,
    label: string,
  ) {
    const targets = ids
      .map(id => users.find(user => user.id === id))
      .filter((user): user is DirUser => Boolean(user));
    const allowed = targets.filter(user => !locked(user));
    let done = 0;
    let failure = '';
    for (const user of allowed) {
      try {
        await api(`users/${encodeURIComponent(user.id)}`, 'PATCH', body);
        done += 1;
      } catch (e) {
        failure = e instanceof Error ? e.message : 'Update failed.';
      }
    }
    await load();
    setSelected(new Set());
    const skipped = targets.length - allowed.length;
    notify(
      failure && !done
        ? failure
        : `${label}: ${done} updated${skipped ? `, ${skipped} skipped (own or privileged accounts)` : ''}${failure ? `. ${failure}` : ''}.`,
    );
  }

  function askSuspend(ids: string[], suspend: boolean) {
    const targets = ids.length;
    setDialog({
      kind: 'confirm',
      title: suspend ? 'Suspend accounts' : 'Activate accounts',
      body: suspend
        ? `Suspend ${targets} account${targets === 1 ? '' : 's'}? Their sessions will be signed out immediately.`
        : `Restore access for ${targets} account${targets === 1 ? '' : 's'}?`,
      action: suspend ? 'Suspend' : 'Activate',
      run: () =>
        applyAction(ids, {action: 'access', value: !suspend}, suspend ? 'Suspend' : 'Activate'),
    });
  }

  function askRole(ids: string[], label: RoleLabel) {
    setDialog({
      kind: 'confirm',
      title: `Change role to ${label}`,
      body: `Set ${ids.length} account${ids.length === 1 ? '' : 's'} to ${label}? Their sessions will be signed out so the new role applies.`,
      action: 'Change role',
      run: () => applyAction(ids, {action: 'role', value: ROLE_VALUE[label]}, 'Role change'),
    });
  }

  function setTeam(ids: string[], team: Team | null) {
    void applyAction(
      ids,
      {action: 'team', value: team ? team.id : null},
      team ? `Add to ${team.name}` : 'Remove from team',
    );
  }

  async function submitInvite(form: FormData) {
    setBusy(true);
    setFormError('');
    try {
      const email = String(form.get('email') || '').trim();
      const role = String(form.get('role') || 'STAFF');
      const result = await api('invitations', 'POST', {email, role});
      await load();
      setDialog({
        kind: 'token',
        email,
        link: `${window.location.origin}/operations-invite?token=${result.token}`,
        hours: result.expiresInHours,
      });
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to send invitation.');
    } finally {
      setBusy(false);
    }
  }

  async function submitTeam(form: FormData) {
    setBusy(true);
    setFormError('');
    try {
      const name = String(form.get('name') || '').trim();
      await api('teams', 'POST', {name});
      await load();
      setDialog(null);
      notify(`Team "${name}" created.`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to create team.');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const header = ['Name', 'Email (masked)', 'Team', 'Role', 'MFA', 'Last active', 'Status'];
    const lines = rows.map(user =>
      [
        user.name,
        maskEmail(user.email),
        user.team || '',
        roleLabel(user.role),
        user.mfa ? 'Enabled' : 'Disabled',
        user.lastActive || '',
        user.suspended ? 'Suspended' : 'Active',
      ]
        .map(cell => `"${String(cell).replace(/"/g, '""')}"`)
        .join(','),
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], {
      type: 'text/csv',
    });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'users.csv';
    link.click();
    URL.revokeObjectURL(link.href);
    notify(`Exported ${rows.length} users (emails masked).`);
  }

  const roleCounts = useMemo(() => {
    const result = {Admin: 0, Staff: 0, Member: 0};
    users.forEach(user => {
      result[roleLabel(user.role)] += 1;
    });
    return result;
  }, [users]);
  const donut = [
    {label: 'Admins', value: roleCounts.Admin, color: '#1a73e8'},
    {label: 'Staff', value: roleCounts.Staff, color: '#7c4dff'},
    {label: 'Members', value: roleCounts.Member, color: '#4fb6f5'},
  ];

  const selectedIds = Array.from(selected);
  const hasSelection = selectedIds.length > 0;

  return (
    <AdminShell
      active="users"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? roleLabel(me.role) === 'Admin' ? 'Admin' : me.role : 'Verifying access'}
      alerts={pendingInvites.length}
      search={query}
      onSearch={setQuery}
      searchLabel="Search users, teams, files, or settings…"
      onBell={() =>
        notify(
          pendingInvites.length
            ? `${pendingInvites.length} invitation${pendingInvites.length === 1 ? ' is' : 's are'} waiting to be accepted.`
            : 'No new notifications.',
        )
      }>
      <div className={s.page}>
        <GeoScopeBar scope={geo} label={geo.countryCode || geo.regionCode.replace(/_/g, ' ').toLowerCase()} page="accounts" />
        <div className={s.heading}>
          <div>
            <h1>Users &amp; Teams</h1>
            <p>Manage accounts, roles, teams, and access</p>
          </div>
          <div className={s.actions}>
            <Link href="/admin/automation" className={s.btn}><Workflow size={16} /> Workflow &amp; Automation</Link>
            <Link href="/admin/staff" className={s.btn}><Users size={16} /> Staff Management</Link>
            <Link href="/admin/analytics" className={s.btn}>System Analytics</Link>
            <button
              className={`${s.btn} ${s.primary}`}
              onClick={() => {
                setFormError('');
                setDialog({kind: 'invite'});
              }}>
              <UserPlus size={16} /> Invite User
            </button>
            <button
              className={s.btn}
              onClick={() => {
                setFormError('');
                setDialog({kind: 'team'});
              }}>
              <Users size={16} /> Create Team
            </button>
            <button className={s.btn} onClick={exportCsv} disabled={!rows.length}>
              <Download size={16} /> Export
            </button>
          </div>
        </div>

        {error ? (
          <div className={s.error} role="alert">
            {error}{' '}
            <button className={s.link} onClick={() => void load()}>
              Retry
            </button>
          </div>
        ) : null}

        <div className={s.layout}>
          <div>
            <div className={s.kpis}>
              {[
                {label: 'Active Users', value: counts.active, icon: Users, bg: '#e4eefc', fg: '#2a5db8'},
                {label: 'Pending Invites', value: pendingInvites.length, icon: Mail, bg: '#e4eefc', fg: '#2a5db8'},
                {label: 'Suspended', value: counts.suspended, icon: Ban, bg: '#fde4e5', fg: '#c63a3f'},
                {label: 'Teams', value: teams.length, icon: Users, bg: '#e4eefc', fg: '#2a5db8'},
              ].map(({label, value, icon: Icon, bg, fg}) => (
                <div key={label} className={`${s.card} ${s.kpi}`}>
                  <div className={s.kpiIcon} style={{background: bg, color: fg}}>
                    <Icon size={22} />
                  </div>
                  <div>
                    <span>{label}</span>
                    <strong>{loading ? '—' : value.toLocaleString()}</strong>
                    <small>{users.length.toLocaleString()} total accounts</small>
                  </div>
                </div>
              ))}
            </div>

            <section className={s.card} aria-label="User directory">
              <div className={s.tabs} role="tablist">
                {(
                  [
                    ['all', `All Users (${users.length.toLocaleString()})`],
                    ['active', `Active (${counts.active.toLocaleString()})`],
                    ['invited', `Invited (${pendingInvites.length.toLocaleString()})`],
                    ['suspended', `Suspended (${counts.suspended.toLocaleString()})`],
                  ] as [Tab, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={tab === key}
                    className={s.tab}
                    onClick={() => setTab(key)}>
                    {label}
                  </button>
                ))}
              </div>

              <div className={s.filters}>
                <label className={`${s.field} ${s.searchBox}`}>
                  <Search size={16} />
                  <input
                    aria-label="Search users by name or email"
                    placeholder="Search users by name or email…"
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                  />
                </label>
                <select
                  className={s.field}
                  aria-label="Filter by team"
                  value={teamFilter}
                  onChange={event => setTeamFilter(event.target.value)}>
                  <option value="">All Teams</option>
                  <option value="none">No team</option>
                  {teams.map(team => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </select>
                <select
                  className={s.field}
                  aria-label="Filter by role"
                  value={roleFilter}
                  onChange={event => setRoleFilter(event.target.value)}>
                  <option value="">All Roles</option>
                  <option>Admin</option>
                  <option>Staff</option>
                  <option>Member</option>
                </select>
                <select
                  className={s.field}
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={event => setStatusFilter(event.target.value)}>
                  <option value="">All Statuses</option>
                  <option>Active</option>
                  <option>Suspended</option>
                </select>
                <select
                  className={s.field}
                  aria-label="Filter by MFA status"
                  value={mfaFilter}
                  onChange={event => setMfaFilter(event.target.value)}>
                  <option value="">MFA Status</option>
                  <option value="enabled">Enabled</option>
                  <option value="disabled">Disabled</option>
                </select>
                {anyFilter ? (
                  <button className={s.link} onClick={clearFilters}>
                    Clear filters
                  </button>
                ) : null}
              </div>

              <div className={s.tableWrap}>
                {showingInvites ? (
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th>Invitee</th>
                        <th>Role</th>
                        <th>Expires</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageInvites.map(invite => (
                        <tr key={invite.id}>
                          <td>
                            <span className={s.person}>
                              <span className={s.avatar}>{initials(invite.email)}</span>
                              {maskEmail(invite.email)}
                            </span>
                          </td>
                          <td>
                            <span className={`${s.pill} ${invite.role === 'ADMIN' ? s.admin : s.staff}`}>
                              {roleLabel(invite.role)}
                            </span>
                          </td>
                          <td>{new Date(invite.expiresAt).toLocaleString()}</td>
                          <td>
                            <span className={`${s.pill} ${s.invited}`}>Invited</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th style={{width: 36}}>
                          <input
                            type="checkbox"
                            aria-label="Select all users on this page"
                            checked={allOnPage}
                            onChange={() =>
                              setSelected(current => {
                                const next = new Set(current);
                                pageIds.forEach(id =>
                                  allOnPage ? next.delete(id) : next.add(id),
                                );
                                return next;
                              })
                            }
                          />
                        </th>
                        <th>User</th>
                        <th>Email</th>
                        <th>Team</th>
                        <th>Role</th>
                        <th>MFA</th>
                        <th>
                          <button
                            className={s.sort}
                            onClick={() => setSortDesc(value => !value)}
                            aria-label="Sort by last active">
                            Last Active {sortDesc ? '↓' : '↑'}
                          </button>
                        </th>
                        <th>Status</th>
                        <th style={{width: 40}} />
                      </tr>
                    </thead>
                    <tbody>
                      {pageUsers.map(user => {
                        const label = roleLabel(user.role);
                        const rowLocked = locked(user);
                        return (
                          <tr key={user.id} data-selected={selected.has(user.id)}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={`Select ${user.name}`}
                                checked={selected.has(user.id)}
                                onChange={() => toggle(user.id)}
                              />
                            </td>
                            <td>
                              <span className={s.person}>
                                <span className={s.avatar}>{initials(user.name)}</span>
                                {user.name}
                              </span>
                            </td>
                            <td>{maskEmail(user.email)}</td>
                            <td>{user.team || '—'}</td>
                            <td>
                              <span
                                className={`${s.pill} ${
                                  label === 'Admin' ? s.admin : label === 'Staff' ? s.staff : s.member
                                }`}>
                                {label}
                              </span>
                            </td>
                            <td>
                              {user.mfa ? (
                                <span className={s.mfaOn}>
                                  <CircleCheck size={14} style={{verticalAlign: '-2px'}} /> Enabled
                                </span>
                              ) : (
                                <span className={s.mfaOff}>
                                  <CircleAlert size={14} style={{verticalAlign: '-2px'}} /> Disabled
                                </span>
                              )}
                            </td>
                            <td>{relative(user.lastActive)}</td>
                            <td>
                              <span className={`${s.pill} ${user.suspended ? s.suspended : s.active}`}>
                                {user.suspended ? 'Suspended' : 'Active'}
                              </span>
                            </td>
                            <td>
                              <span className={s.rowMenuWrap} data-menu-root>
                                <button
                                  className={s.iconBtn}
                                  aria-label={`Actions for ${user.name}`}
                                  aria-haspopup="menu"
                                  aria-expanded={rowMenu === user.id}
                                  onClick={event => {
                                    const rect = event.currentTarget.getBoundingClientRect();
                                    setMenuPos({
                                      x: Math.max(8, rect.right - 214),
                                      y: rect.bottom + 4,
                                      up: rect.bottom > window.innerHeight - 360,
                                    });
                                    setRowMenu(rowMenu === user.id ? null : user.id);
                                  }}>
                                  <MoreVertical size={17} />
                                </button>
                                {rowMenu === user.id ? (
                                  <div
                                    className={s.menu}
                                    role="menu"
                                    style={
                                      menuPos.up
                                        ? {position: 'fixed', left: menuPos.x, top: 'auto', right: 'auto', bottom: window.innerHeight - menuPos.y + 36, maxHeight: '70vh', overflowY: 'auto'}
                                        : {position: 'fixed', left: menuPos.x, top: menuPos.y, right: 'auto', maxHeight: '70vh', overflowY: 'auto'}
                                    }>
                                    <button
                                      role="menuitem"
                                      onClick={() => {
                                        setRowMenu(null);
                                        setDialog({kind: 'details', user, grants: user.permissions ?? []});
                                      }}>
                                      Account details
                                    </button>
                                    <h4>Change role</h4>
                                    {(['Admin', 'Staff', 'Member'] as RoleLabel[]).map(option => (
                                      <button
                                        key={option}
                                        role="menuitem"
                                        disabled={rowLocked || option === label}
                                        onClick={() => {
                                          setRowMenu(null);
                                          askRole([user.id], option);
                                        }}>
                                        {option}
                                      </button>
                                    ))}
                                    <h4>Team</h4>
                                    {teams.map(team => (
                                      <button
                                        key={team.id}
                                        role="menuitem"
                                        disabled={rowLocked || team.id === user.teamId}
                                        onClick={() => {
                                          setRowMenu(null);
                                          setTeam([user.id], team);
                                        }}>
                                        Move to {team.name}
                                      </button>
                                    ))}
                                    <button
                                      role="menuitem"
                                      disabled={rowLocked || !user.teamId}
                                      onClick={() => {
                                        setRowMenu(null);
                                        setTeam([user.id], null);
                                      }}>
                                      Remove from team
                                    </button>
                                    <h4>Access</h4>
                                    <button
                                      role="menuitem"
                                      disabled={rowLocked}
                                      onClick={() => {
                                        setRowMenu(null);
                                        askSuspend([user.id], !user.suspended);
                                      }}>
                                      {user.suspended ? 'Activate account' : 'Suspend account'}
                                    </button>
                                    {rowLocked ? (
                                      <h4>
                                        {user.id === me?.id
                                          ? 'You cannot change your own account here'
                                          : 'Privileged account'}
                                      </h4>
                                    ) : null}
                                  </div>
                                ) : null}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                {!loading && total === 0 ? (
                  <div className={s.empty}>
                    {showingInvites
                      ? 'No pending invitations.'
                      : anyFilter
                      ? 'No users match these filters.'
                      : 'No users found.'}
                  </div>
                ) : null}
                {loading ? <div className={s.empty}>Loading users…</div> : null}
              </div>

              <div className={s.bulk}>
                <input
                  type="checkbox"
                  aria-label="Select all users on this page"
                  checked={allOnPage}
                  disabled={showingInvites}
                  onChange={() =>
                    setSelected(current => {
                      const next = new Set(current);
                      pageIds.forEach(id => (allOnPage ? next.delete(id) : next.add(id)));
                      return next;
                    })
                  }
                />
                <span>{selectedIds.length} users selected</span>
                <button
                  className={s.bulkBtn}
                  disabled={!hasSelection}
                  onClick={() => askSuspend(selectedIds, false)}>
                  Activate
                </button>
                <button
                  className={s.bulkBtn}
                  disabled={!hasSelection}
                  onClick={() => askSuspend(selectedIds, true)}>
                  Suspend
                </button>
                {(
                  [
                    ['role', 'Change Role'],
                    ['team', 'Add to Team'],
                    ['more', 'More'],
                  ] as ['role' | 'team' | 'more', string][]
                ).map(([key, label]) => (
                  <span key={key} className={s.rowMenuWrap} data-menu-root>
                    <button
                      className={s.bulkBtn}
                      disabled={!hasSelection}
                      aria-haspopup="menu"
                      aria-expanded={bulkMenu === key}
                      onClick={() => setBulkMenu(bulkMenu === key ? null : key)}>
                      {label} <ChevronDown size={13} style={{verticalAlign: '-2px'}} />
                    </button>
                    {bulkMenu === key ? (
                      <div className={s.menu} style={{top: 'auto', bottom: 38, right: 'auto', left: 0}} role="menu">
                        {key === 'role'
                          ? (['Admin', 'Staff', 'Member'] as RoleLabel[]).map(option => (
                              <button
                                key={option}
                                role="menuitem"
                                onClick={() => {
                                  setBulkMenu(null);
                                  askRole(selectedIds, option);
                                }}>
                                {option}
                              </button>
                            ))
                          : null}
                        {key === 'team'
                          ? teams.length
                            ? teams.map(team => (
                                <button
                                  key={team.id}
                                  role="menuitem"
                                  onClick={() => {
                                    setBulkMenu(null);
                                    setTeam(selectedIds, team);
                                  }}>
                                  {team.name}
                                </button>
                              ))
                            : <h4>Create a team first</h4>
                          : null}
                        {key === 'more' ? (
                          <>
                            <button
                              role="menuitem"
                              onClick={() => {
                                setBulkMenu(null);
                                setTeam(selectedIds, null);
                              }}>
                              Remove from team
                            </button>
                            <button
                              role="menuitem"
                              onClick={() => {
                                setBulkMenu(null);
                                setSelected(new Set());
                              }}>
                              Clear selection
                            </button>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </span>
                ))}
                <span className={s.spacer} />
                <span className={s.pager}>
                  Rows per page:
                  <select
                    className={s.field}
                    style={{height: 32}}
                    aria-label="Rows per page"
                    value={pageSize}
                    onChange={event => setPageSize(Number(event.target.value))}>
                    {[10, 25, 50, 100].map(size => (
                      <option key={size}>{size}</option>
                    ))}
                  </select>
                  {total === 0 ? '0' : `${start + 1}–${Math.min(start + pageSize, total)}`} of{' '}
                  {total.toLocaleString()}
                  <button
                    className={s.iconBtn}
                    aria-label="Previous page"
                    disabled={safePage === 0}
                    onClick={() => setPage(safePage - 1)}>
                    <ChevronLeft size={17} />
                  </button>
                  <button
                    className={s.iconBtn}
                    aria-label="Next page"
                    disabled={safePage >= pageCount - 1}
                    onClick={() => setPage(safePage + 1)}>
                    <ChevronRight size={17} />
                  </button>
                </span>
              </div>
            </section>
          </div>

          <aside className={s.rail} aria-label="Invitations, roles, and teams">
            <section className={`${s.card} ${s.railCard}`}>
              <div className={s.railHead}>
                <h3>Recent Invites</h3>
                <button className={s.link} style={{margin: 0}} onClick={() => setTab('invited')}>
                  View all
                </button>
              </div>
              {invites.slice(0, 5).map(invite => {
                const expired = !invite.acceptedAt && new Date(invite.expiresAt) <= new Date();
                return (
                  <div key={invite.id} className={s.invite}>
                    <span className={s.avatar}>{initials(invite.email)}</span>
                    <div>
                      <b>{maskEmail(invite.email)}</b>
                      <small>{roleLabel(invite.role)}</small>
                    </div>
                    <span style={{textAlign: 'right'}}>
                      <time>{relative(new Date(new Date(invite.expiresAt).getTime() - 24 * 3600 * 1000).toISOString())}</time>
                      <br />
                      <span
                        className={`${s.pill} ${invite.acceptedAt ? s.active : expired ? s.suspended : s.invited}`}
                        style={{padding: '1px 8px', fontSize: 10.5}}>
                        {invite.acceptedAt ? 'Accepted' : expired ? 'Expired' : 'Invited'}
                      </span>
                    </span>
                  </div>
                );
              })}
              {!invites.length ? <div className={s.empty}>No invitations yet.</div> : null}
            </section>

            <section className={`${s.card} ${s.railCard}`}>
              <div className={s.railHead}>
                <h3>Role Distribution</h3>
              </div>
              <div className={s.donutWrap}>
                <div className={s.donut}>
                  <svg viewBox="0 0 42 42" width="124" height="124" role="img" aria-label="Role distribution chart">
                    <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#eef2f8" strokeWidth="6" />
                    {(() => {
                      const sum = donut.reduce((a, b) => a + b.value, 0) || 1;
                      let offset = 25;
                      return donut.map(part => {
                        const length = (part.value / sum) * 100;
                        const circle = (
                          <circle
                            key={part.label}
                            cx="21"
                            cy="21"
                            r="15.9155"
                            fill="none"
                            stroke={part.color}
                            strokeWidth="6"
                            strokeDasharray={`${length} ${100 - length}`}
                            strokeDashoffset={offset}
                          />
                        );
                        offset -= length;
                        return circle;
                      });
                    })()}
                  </svg>
                  <div className={s.donutCenter}>
                    <div>
                      <b>{users.length.toLocaleString()}</b>
                      <small>Total Users</small>
                    </div>
                  </div>
                </div>
                <div className={s.legend}>
                  {donut.map(part => (
                    <div key={part.label}>
                      <i style={{background: part.color}} />
                      {part.label}
                      <small>
                        {part.value.toLocaleString()} (
                        {users.length ? Math.round((part.value / users.length) * 100) : 0}%)
                      </small>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className={`${s.card} ${s.railCard}`}>
              <div className={s.railHead}>
                <h3>Teams</h3>
              </div>
              {teams.map(team => (
                <button
                  key={team.id}
                  className={s.teamRow}
                  onClick={() => {
                    setTeamFilter(team.id);
                    setTab('all');
                  }}>
                  <span className={s.teamIcon}>
                    <Users size={16} />
                  </span>
                  <span>
                    {team.name}
                    <small>{team.members.toLocaleString()} users</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
              {!teams.length ? <div className={s.empty}>No teams yet. Create one to group users.</div> : null}
            </section>
          </aside>
        </div>
      </div>

      {toast ? (
        <div className={s.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog ? (
        <div className={s.scrim} onClick={() => !busy && setDialog(null)}>
          <div
            className={s.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
            onKeyDown={containDialogFocus}
            onClick={event => event.stopPropagation()}>
            {dialog.kind === 'invite' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitInvite(new FormData(event.currentTarget));
                }}>
                <h2 id="dialog-title">Invite user</h2>
                <p>The recipient must sign in with this email and verify it to accept. The link expires in 24 hours.</p>
                <label>
                  Email address
                  <input className={s.field} name="email" type="email" required autoFocus maxLength={254} />
                </label>
                <label>
                  Role
                  <select className={s.field} name="role" defaultValue="STAFF">
                    <option value="STAFF">Staff</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </label>
                {formError ? <div className={s.error} role="alert">{formError}</div> : null}
                <div className={s.dialogActions}>
                  <button type="button" className={s.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${s.btn} ${s.primary}`} disabled={busy}>
                    {busy ? 'Creating…' : 'Create invitation'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'team' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitTeam(new FormData(event.currentTarget));
                }}>
                <h2 id="dialog-title">Create team</h2>
                <p>Teams group accounts so you can filter and manage them together.</p>
                <label>
                  Team name
                  <input className={s.field} name="name" required autoFocus maxLength={80} />
                </label>
                {formError ? <div className={s.error} role="alert">{formError}</div> : null}
                <div className={s.dialogActions}>
                  <button type="button" className={s.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${s.btn} ${s.primary}`} disabled={busy}>
                    {busy ? 'Creating…' : 'Create team'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'token' ? (
              <div>
                <h2 id="dialog-title">Invitation created</h2>
                <p>
                  No email was sent. Share this one-time link with {dialog.email}. It is shown only now and
                  expires in {dialog.hours} hours.
                </p>
                <div className={s.tokenBox}>{dialog.link}</div>
                <div className={s.dialogActions}>
                  <button
                    className={s.btn}
                    onClick={() => {
                      void navigator.clipboard?.writeText(dialog.link);
                      notify('Invitation link copied.');
                    }}>
                    Copy link
                  </button>
                  <button className={`${s.btn} ${s.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Done
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'details' ? (
              <div>
                <h2 id="dialog-title">{dialog.user.name}</h2>
                <p>Account details</p>
                <dl className={s.detail}>
                  <dt>Email</dt>
                  <dd>{dialog.user.email}</dd>
                  <dt>Account ID</dt>
                  <dd>{dialog.user.id}</dd>
                  <dt>Role</dt>
                  <dd>{roleLabel(dialog.user.role)}</dd>
                  <dt>Team</dt>
                  <dd>{dialog.user.team || 'No team'}</dd>
                  <dt>MFA</dt>
                  <dd>{dialog.user.mfa ? 'Enabled' : 'Disabled'}</dd>
                  <dt>Email verified</dt>
                  <dd>{dialog.user.verified ? 'Yes' : 'No'}</dd>
                  <dt>Last active</dt>
                  <dd>{relative(dialog.user.lastActive)}</dd>
                  <dt>Status</dt>
                  <dd>{dialog.user.suspended ? 'Suspended' : 'Active'}</dd>
                </dl>
                {roleLabel(dialog.user.role) === 'Staff' && dialog.user.role.toUpperCase() === 'STAFF' ? (
                  <fieldset style={{border: '1px solid var(--border, #e2e9f2)', borderRadius: 10, padding: '10px 14px', margin: '12px 0 0'}} disabled={busy || me?.role !== 'SUPER_ADMIN'}>
                    <legend style={{fontWeight: 700, fontSize: 13, padding: '0 6px'}}>Department access</legend>
                    <p style={{margin: '0 0 8px', fontSize: 12.5}}>
                      {me?.role === 'SUPER_ADMIN'
                        ? 'Staff always have Support. Tick the other departments this person may work in; MFA is required to save.'
                        : 'Staff always have Support. Only a Super Admin can grant other departments, so pages for them show “permission required” until granted.'}
                    </p>
                    <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 6}}>
                      {DEPARTMENTS.map(([key, label]) => (
                        <label key={key} style={{display: 'flex', gap: 8, alignItems: 'center', fontSize: 13}}>
                          <input
                            type="checkbox"
                            checked={dialog.grants.includes(key)}
                            onChange={event =>
                              setDialog({...dialog, grants: event.target.checked ? [...dialog.grants, key] : dialog.grants.filter(item => item !== key)})
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ) : null}
                <div className={s.dialogActions}>
                  {me?.role === 'SUPER_ADMIN' && dialog.user.role.toUpperCase() === 'STAFF' ? (
                    <button
                      className={s.btn}
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api(`permissions/${encodeURIComponent(dialog.user.id)}`, 'PATCH', {permissions: dialog.grants});
                          notify(`Department access saved for ${dialog.user.name}.`);
                          setDialog(null);
                          await load();
                        } catch (e) {
                          notify(e instanceof Error ? e.message : 'Unable to save department access.');
                        } finally {
                          setBusy(false);
                        }
                      }}>
                      {busy ? 'Saving…' : 'Save department access'}
                    </button>
                  ) : null}
                  <button className={`${s.btn} ${s.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'confirm' ? (
              <div>
                <h2 id="dialog-title">{dialog.title}</h2>
                <p>{dialog.body}</p>
                <div className={s.dialogActions}>
                  <button className={s.btn} onClick={() => setDialog(null)} disabled={busy} autoFocus>
                    Cancel
                  </button>
                  <button
                    className={`${s.btn} ${s.primary}`}
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await dialog.run();
                      } finally {
                        setBusy(false);
                        setDialog(null);
                      }
                    }}>
                    {busy ? 'Working…' : dialog.action}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
