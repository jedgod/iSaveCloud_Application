'use client';

/**
 * Staff User Management: the directory (filter, search, select, edit, per-person actions, bulk changes), Approvals (pending
 * invitations and accounts that need a decision) and Activity & Audit. Every change goes through the operations API, which
 * enforces the role rules and writes the audit log; this file never decides who may do what on its own.
 */
import {useEffect, useMemo, useRef, useState} from 'react';
import type {FormEvent} from 'react';
import {
  ArrowDownAZ, ArrowUpAZ, Ban, Building2, Check, CircleCheck, Copy, EllipsisVertical, Fingerprint, IdCard, KeyRound, LogOut, Pencil, Plus, Search, ShieldCheck,
  TriangleAlert, Undo2, UserPlus, X,
} from 'lucide-react';
import {ROLE_META, formatWhen, isPendingInvite, relativeTime, staffActivities, staffOf} from './staff-data';
import type {AuditEvent, DirectoryUser, StaffRole, TabKey} from './staff-data';
import {
  Empty, FlashLine, Header, Pill, api, danger, displayName, field, ghost, panel, primary, useActions,
} from './StaffTabs';
import type {SettingsResponse, TabContext} from './StaffTabs';
import type {IdCardData} from './IdCard';

const th = 'px-3 py-2 font-semibold';
const td = 'px-3 py-1.5';
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Role pill colours follow the role (the same colours as everywhere else on the page). */
const ROLE_PILL: Record<StaffRole, string> = {
  SUPER_ADMIN: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
  ADMIN: 'border-violet-400/40 bg-violet-500/20 text-violet-100',
  DATABASE_ADMIN: 'border-amber-400/40 bg-amber-500/15 text-amber-200',
  STAFF: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200',
};
const roleName = (role: string) => ROLE_META[role as StaffRole]?.label.replace(/s$/, '') ?? role;

export function initials(name: string, email: string): string {
  const source = (name && name !== 'Customer' ? name : email).trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[1][0] : '')).toUpperCase();
}

function Avatar({user}: {user: {name: string; email: string}}): React.JSX.Element {
  return <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-violet-500/40 to-sky-500/30 text-xs font-bold text-white ring-1 ring-white/15">{initials(user.name, user.email)}</span>;
}

/** Who the signed-in person may change, following the API's rules (the API checks again). */
function canEdit(user: DirectoryUser, ctx: TabContext, adminGate: boolean): {ok: boolean; why?: string} {
  if (ctx.readOnly) return {ok: false, why: 'Staff accounts are managed by administrators.'};
  if (same(user.email, ctx.selfEmail)) return {ok: false, why: 'You cannot change your own account here.'};
  if (adminGate && ctx.role !== 'SUPER_ADMIN' && ['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'].includes(user.role)) return {ok: false, why: 'Only a Super Admin can change an administrator account.'};
  return {ok: true};
}

// ---------------------------------------------------------------- Staff Directory

type Filter = 'all' | 'active' | 'suspended';

export function StaffDirectoryPanel({ctx, cards, adminGate, onOpen}: {ctx: TabContext; cards: IdCardData[]; adminGate: boolean; onOpen: (tab: TabKey) => void}): React.JSX.Element {
  const {busy, flash, setFlash, run} = useActions();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<DirectoryUser | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const staff = useMemo(() => staffOf(ctx.directory?.users ?? []), [ctx.directory]);
  const teams = useMemo(() => ctx.directory?.teams ?? [], [ctx.directory]);
  const cardOf = useMemo(() => new Map(cards.filter(card => card.status === 'ACTIVE').map(card => [card.userId, card])), [cards]);
  const counts = {all: staff.length, active: staff.filter(user => !user.suspended).length, suspended: staff.filter(user => user.suspended).length};

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return staff
      .filter(user => filter === 'all' || (filter === 'suspended' ? user.suspended : !user.suspended))
      .filter(user => !needle || [user.name, user.email, user.team, roleName(user.role), cardOf.get(user.id)?.serial].some(value => String(value ?? '').toLowerCase().includes(needle)))
      .sort((a, b) => displayName(a).localeCompare(displayName(b)) * sortDir);
  }, [staff, filter, query, sortDir, cardOf]);

  // Drop selections that are no longer visible or editable.
  const editable = shown.filter(user => canEdit(user, ctx, adminGate).ok);
  const picked = editable.filter(user => selected.has(user.id));
  const allPicked = editable.length > 0 && picked.length === editable.length;
  const toggle = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  useEffect(() => {
    if (!menu) return undefined;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !(event.target as HTMLElement).closest('[data-row-menu]')) setMenu(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [menu]);

  const patch = (user: DirectoryUser, action: 'role' | 'team' | 'access', value: unknown) => api(`users/${encodeURIComponent(user.id)}`, {method: 'PATCH', body: {action, value}});

  const bulk = (label: string, action: 'team' | 'access', value: unknown) => {
    const people = picked;
    if (!people.length) return;
    if (action === 'access' && value === false && !window.confirm(`Suspend ${people.length} ${people.length === 1 ? 'person' : 'people'}? They are signed out everywhere.`)) return;
    void run('bulk', async () => {
      let done = 0;
      const failed: string[] = [];
      for (const user of people) {
        try { await patch(user, action, value); done += 1; } catch { failed.push(displayName(user)); }
      }
      setSelected(new Set());
      ctx.onChanged();
      if (failed.length) throw new Error(`${label}: ${done} done, failed for ${failed.join(', ')}.`);
      return `${label}: ${done} ${done === 1 ? 'person' : 'people'} updated.`;
    });
  };

  const signOut = (user: DirectoryUser) => {
    setMenu(null);
    if (!window.confirm(`Sign ${displayName(user)} out of every device?`)) return;
    void run(`signout:${user.id}`, async () => {
      const result = await api<{revoked: number}>(`staff-center/access/${encodeURIComponent(user.id)}/sign-out`, {method: 'POST'});
      ctx.onChanged();
      return `${displayName(user)} was signed out of ${result.revoked} ${result.revoked === 1 ? 'session' : 'sessions'}.`;
    });
  };
  const reset = (user: DirectoryUser) => {
    setMenu(null);
    if (!window.confirm(`Email ${user.email} a password-reset link?`)) return;
    void run(`reset:${user.id}`, async () => {
      await api(`staff-center/access/${encodeURIComponent(user.id)}/password-reset`, {method: 'POST'});
      return `A password-reset link was sent to ${user.email}.`;
    });
  };

  const chip = (key: Filter, label: string, dot: string) => (
    <button key={key} type="button" role="radio" aria-checked={filter === key} onClick={() => setFilter(key)}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs! font-semibold! ${filter === key ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${dot}`} />{label} ({counts[key]})
    </button>
  );

  return (
    <section className={`${panel} flex min-h-0 min-w-0 flex-col xl:h-full`}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        <h2 className="mr-2 text-base font-bold">Staff Directory <span className="font-semibold text-slate-300">({ctx.loading && !staff.length ? '…' : staff.length})</span></h2>
        <div role="radiogroup" aria-label="Status" className="inline-flex rounded-full border border-[#1b3b59] bg-[#05111f] p-0.5">
          {chip('all', 'All', 'bg-sky-300')}{chip('active', 'Active', 'bg-emerald-400')}{chip('suspended', 'Suspended', 'bg-amber-400')}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="relative block">
            <span className="sr-only">Search staff</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by name, staff ID, or email…" className={`${field} w-64 pl-8`} />
          </label>
          {ctx.readOnly ? null : (
            <button type="button" onClick={() => onOpen('approvals')} className={`${primary} px-3.5! py-2! text-sm!`}><Plus aria-hidden="true" className="h-4 w-4" /> Add Staff</button>
          )}
        </div>
      </div>
      <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
      {picked.length > 0 ? (
        <div role="region" aria-label="Bulk actions" className="mx-3 mb-1 flex flex-wrap items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 py-1.5 text-xs">
          <strong>{picked.length} selected</strong>
          <label className="inline-flex items-center gap-1.5">Move to
            <select defaultValue="" disabled={busy !== null} onChange={event => { const value = event.target.value; event.target.value = ''; if (value) bulk(value === 'none' ? 'Removed from department' : `Moved to ${teams.find(team => team.id === value)?.name}`, 'team', value === 'none' ? null : value); }} className={`${field} py-0.5 text-xs`}>
              <option value="" disabled>department…</option>
              {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
              <option value="none">No department</option>
            </select>
          </label>
          <button type="button" onClick={() => bulk('Restored', 'access', true)} disabled={busy !== null} className={ghost}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" /> Restore</button>
          <button type="button" onClick={() => bulk('Suspended', 'access', false)} disabled={busy !== null} className={danger}><Ban aria-hidden="true" className="h-3.5 w-3.5" /> Suspend</button>
          <button type="button" onClick={() => setSelected(new Set())} className={`${ghost} ml-auto`}>Clear</button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[980px] text-left text-sm">
          <caption className="sr-only">Staff accounts</caption>
          <thead className="sticky top-0 z-10 bg-[#0a1f36] text-xs text-slate-300">
            <tr>
              {ctx.readOnly ? null : (
                <th scope="col" className="w-10 px-3 py-2">
                  <input type="checkbox" aria-label="Select every editable account shown" checked={allPicked} disabled={!editable.length}
                    onChange={() => setSelected(allPicked ? new Set() : new Set(editable.map(user => user.id)))} className="h-4 w-4 accent-violet-500" />
                </th>
              )}
              <th scope="col" aria-sort={sortDir === 1 ? 'ascending' : 'descending'} className={th}>
                <button type="button" onClick={() => setSortDir(value => (value === 1 ? -1 : 1))} className="inline-flex items-center gap-1 hover:text-white">
                  Staff {sortDir === 1 ? <ArrowDownAZ aria-hidden="true" className="h-3.5 w-3.5" /> : <ArrowUpAZ aria-hidden="true" className="h-3.5 w-3.5" />}
                </button>
              </th>
              <th scope="col" className={th}>Staff ID</th>
              <th scope="col" className={th}>Department</th>
              <th scope="col" className={th}>Role</th>
              <th scope="col" className={th}>Status</th>
              <th scope="col" className={`${th} text-center`}>MFA</th>
              <th scope="col" className={th}>Last Activity</th>
              {ctx.readOnly ? null : <th scope="col" className={`${th} text-right`}>Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {shown.map(user => {
              const card = cardOf.get(user.id);
              const permission = canEdit(user, ctx, adminGate);
              return (
                <tr key={user.id} className={`hover:bg-white/[.03] ${selected.has(user.id) ? 'bg-violet-500/[.07]' : ''}`}>
                  {ctx.readOnly ? null : (
                    <td className="px-3 py-1.5">
                      <input type="checkbox" aria-label={`Select ${displayName(user)}`} checked={selected.has(user.id)} disabled={!permission.ok} title={permission.why} onChange={() => toggle(user.id)} className="h-4 w-4 accent-violet-500 disabled:opacity-30" />
                    </td>
                  )}
                  <td className={`${td} max-w-[16rem]`}>
                    <div className="flex items-center gap-2.5">
                      <Avatar user={user} />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{displayName(user)}</span>
                        <span className="block truncate text-xs text-slate-400">{user.email}</span>
                      </span>
                    </div>
                  </td>
                  <td className={td}>
                    {card ? (
                      <button type="button" onClick={() => onOpen('idcards')} title="Active staff ID card" className="rounded-md border border-[#1b3b59] bg-[#0a1f36] px-2 py-0.5 font-mono text-xs text-slate-100 hover:border-violet-400/60">{card.serial}</button>
                    ) : <span className="text-xs text-slate-500">No card</span>}
                  </td>
                  <td className={td}>
                    {user.team ? <span className="inline-flex items-center gap-1.5 text-slate-200"><Building2 aria-hidden="true" className="h-4 w-4 text-slate-400" />{user.team}</span> : <span className="text-xs text-slate-500">Unassigned</span>}
                  </td>
                  <td className={td}><span className={`inline-flex whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold ${ROLE_PILL[user.role as StaffRole] ?? 'border-slate-500/40 text-slate-300'}`}>{roleName(user.role)}</span></td>
                  <td className={td}>
                    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${user.suspended ? 'text-amber-300' : 'text-slate-200'}`}>
                      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${user.suspended ? 'bg-amber-400' : 'bg-emerald-400'}`} />{user.suspended ? 'Suspended' : 'Active'}
                    </span>
                  </td>
                  <td className={`${td} text-center`}>
                    {user.mfa
                      ? <span title="MFA on" className="inline-grid h-5 w-5 place-items-center rounded-full bg-emerald-500 text-[#052e16]"><Check aria-label="MFA on" className="h-3.5 w-3.5" strokeWidth={3} /></span>
                      : <span title="MFA off" className="inline-grid h-5 w-5 place-items-center rounded-full bg-rose-500/20 text-rose-300"><X aria-label="MFA off" className="h-3.5 w-3.5" strokeWidth={3} /></span>}
                  </td>
                  <td className={`${td} whitespace-nowrap text-xs text-slate-300`} title={user.lastActive ? relativeTime(user.lastActive, ctx.now || Date.now()) : undefined}>{user.lastActive ? formatWhen(user.lastActive) : 'Never'}</td>
                  {ctx.readOnly ? null : (
                    <td className={`${td} text-right`}>
                      <span className="relative inline-flex gap-1" data-row-menu>
                        <button type="button" onClick={() => setEditing(user)} disabled={!permission.ok} title={permission.why ?? 'Edit role, department and access'} aria-label={`Edit ${displayName(user)}`} className={`${ghost} px-2!`}><Pencil aria-hidden="true" className="h-3.5 w-3.5" /></button>
                        <button type="button" onClick={() => setMenu(current => (current === user.id ? null : user.id))} aria-haspopup="menu" aria-expanded={menu === user.id} aria-label={`More actions for ${displayName(user)}`} className={`${ghost} px-2!`}><EllipsisVertical aria-hidden="true" className="h-3.5 w-3.5" /></button>
                        {menu === user.id ? (
                          <span role="menu" className="absolute right-0 top-full z-20 mt-1 flex w-56 flex-col rounded-lg border border-[#1b3b59] bg-[#0a1f36] p-1 text-left shadow-xl">
                            {[
                              {label: card ? 'View ID card' : 'Issue ID card', icon: IdCard, onClick: () => { setMenu(null); onOpen('idcards'); }, disabled: false},
                              {label: 'Roles & permissions', icon: ShieldCheck, onClick: () => { setMenu(null); onOpen('roles'); }, disabled: false},
                              {label: 'Sign out everywhere', icon: LogOut, onClick: () => signOut(user), disabled: !permission.ok || busy !== null},
                              {label: 'Send password reset', icon: KeyRound, onClick: () => reset(user), disabled: !permission.ok || user.suspended || busy !== null},
                            ].map(item => (
                              <button key={item.label} type="button" role="menuitem" onClick={item.onClick} disabled={item.disabled} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs! text-slate-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40">
                                <item.icon aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />{item.label}
                              </button>
                            ))}
                          </span>
                        ) : null}
                      </span>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 ? <Empty>{ctx.loading ? 'Loading staff…' : query || filter !== 'all' ? 'No staff match this filter.' : 'There are no staff accounts yet.'}</Empty> : null}
      </div>
      {editing ? <EditStaff user={editing} ctx={ctx} adminGate={adminGate} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

/** Edit one person's role, department and access in a dialog; only the fields that changed are sent. */
function EditStaff({user, ctx, adminGate, onClose}: {user: DirectoryUser; ctx: TabContext; adminGate: boolean; onClose: () => void}): React.JSX.Element {
  const {busy, flash, setFlash, run} = useActions();
  const [role, setRole] = useState(user.role);
  const [team, setTeam] = useState(user.teamId ?? '');
  const [active, setActive] = useState(!user.suspended);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const fixedRole = user.role === 'SUPER_ADMIN' || user.role === 'DATABASE_ADMIN';
  const superAdmin = ctx.role === 'SUPER_ADMIN';
  const changed = role !== user.role || team !== (user.teamId ?? '') || active === user.suspended;

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!changed) { onClose(); return; }
    const warnings = [role !== user.role ? 'Changing the role signs them out everywhere.' : '', !active && !user.suspended ? 'Suspending signs them out and blocks sign-in.' : ''].filter(Boolean);
    if (warnings.length && !window.confirm(`Save changes for ${displayName(user)}?\n\n${warnings.join('\n')}`)) return;
    void run('save', async () => {
      const send = (action: string, value: unknown) => api(`users/${encodeURIComponent(user.id)}`, {method: 'PATCH', body: {action, value}});
      if (team !== (user.teamId ?? '')) await send('team', team || null);
      if (active === user.suspended) await send('access', active);
      if (role !== user.role) await send('role', role);
      ctx.onChanged();
      onClose();
    });
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="edit-staff-title" className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-[#1b3b59] bg-[#07192d] p-0 text-white backdrop:bg-black/60">
      <form onSubmit={save} className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <Avatar user={user} />
          <div className="min-w-0 flex-1"><h2 id="edit-staff-title" className="truncate font-bold">{displayName(user)}</h2><p className="truncate text-xs text-slate-400">{user.email}</p></div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"><X aria-hidden="true" className="h-4 w-4" /></button>
        </div>
        <FlashLine flash={flash} onClose={() => setFlash(null)} />
        <label className="grid gap-1 text-xs text-slate-300">Role
          {fixedRole ? <span className="text-sm text-white">{roleName(user.role)} <span className="text-xs text-slate-400">(assigned outside the staff console)</span></span> : (
            <select value={role} onChange={event => setRole(event.target.value)} className={field}>
              <option value="STAFF">Support Staff</option>
              <option value="ADMIN" disabled={adminGate && !superAdmin}>Administrator{adminGate && !superAdmin ? ' (Super Admin only)' : ''}</option>
              <option value="USER">Remove staff role (becomes a customer account)</option>
            </select>
          )}
        </label>
        <label className="grid gap-1 text-xs text-slate-300">Department
          <select value={team} onChange={event => setTeam(event.target.value)} className={field}>
            <option value="">No department</option>
            {(ctx.directory?.teams ?? []).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <div className="flex items-center justify-between rounded-lg border border-[#1b3b59] bg-[#05111f] px-3 py-2">
          <span className="text-sm">Account access<span className="block text-xs text-slate-400">{active ? 'Can sign in' : 'Suspended: cannot sign in'}</span></span>
          <button type="button" role="switch" aria-checked={active} aria-label="Account access" onClick={() => setActive(value => !value)} className={`relative h-6 w-11 rounded-full transition-colors ${active ? 'bg-emerald-600' : 'bg-amber-600'}`}>
            <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-[left] ${active ? 'left-[22px]' : 'left-0.5'}`} />
          </button>
        </div>
        {role === 'USER' && user.role !== 'USER' ? <p className="flex gap-2 text-xs text-amber-200"><TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" />They lose staff access and their staff ID card is revoked.</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={ghost}>Cancel</button>
          <button type="submit" disabled={!changed || busy !== null} className={primary}><Check aria-hidden="true" className="h-3.5 w-3.5" /> Save</button>
        </div>
      </form>
    </dialog>
  );
}

// ---------------------------------------------------------------- Approvals

export function ApprovalsTab({ctx, settings, onOpen}: {ctx: TabContext; settings: SettingsResponse | null; onOpen: (tab: TabKey) => void}): React.JSX.Element {
  const {busy, flash, setFlash, run} = useActions();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'STAFF' | 'ADMIN'>(settings?.settings.defaultInviteRole ?? 'STAFF');
  const [link, setLink] = useState<{email: string; url: string; hours: number} | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (settings) setRole(settings.settings.defaultInviteRole); }, [settings]);
  const now = ctx.now || Date.now();
  const invites = useMemo(() => [...(ctx.directory?.invites ?? [])].sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt)), [ctx.directory]);
  const pending = invites.filter(invite => isPendingInvite(invite, now));
  const staff = useMemo(() => staffOf(ctx.directory?.users ?? []), [ctx.directory]);
  const suspended = staff.filter(user => user.suspended);
  const enforced = settings?.settings.requireStaffMfa ?? false;
  const noMfa = staff.filter(user => user.role === 'STAFF' && !user.mfa && !user.suspended);
  const adminGate = settings?.policy.adminChangesNeedSuperAdmin ?? true;

  const invite = (event: FormEvent) => {
    event.preventDefault();
    const value = email.trim().toLowerCase();
    void run('invite', async () => {
      const result = await api<{token: string; expiresInHours: number}>('invitations', {method: 'POST', body: {email: value, role}});
      setLink({email: value, url: `${window.location.origin}/operations-invite?token=${result.token}`, hours: result.expiresInHours});
      setCopied(false);
      setEmail('');
      ctx.onChanged();
      return `Invitation created for ${value}. Send them the link below.`;
    });
  };
  const restore = (user: DirectoryUser) => {
    void run(`restore:${user.id}`, async () => {
      await api(`users/${encodeURIComponent(user.id)}`, {method: 'PATCH', body: {action: 'access', value: true}});
      ctx.onChanged();
      return `${displayName(user)} can sign in again.`;
    });
  };

  return (
    <div className="grid gap-2 xl:grid-cols-12 xl:gap-1.5">
      <section className={`${panel} flex min-w-0 flex-col xl:col-span-7`}>
        <Header title="Invitations" detail={`${pending.length} awaiting acceptance · links expire after ${settings?.settings.inviteExpiryHours ?? '…'} hours`} />
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        {ctx.readOnly ? null : (
          <form onSubmit={invite} className="mx-3 mt-1 flex flex-wrap gap-2 rounded-lg border border-[#1b3b59] bg-[#091f36] p-2">
            <label className="min-w-[14rem] flex-1"><span className="sr-only">Email</span><input type="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="new.staff@company.com" className={`${field} w-full`} /></label>
            <label><span className="sr-only">Role</span>
              <select value={role} onChange={event => setRole(event.target.value as 'STAFF' | 'ADMIN')} className={field}>
                <option value="STAFF">Support Staff</option>
                <option value="ADMIN" disabled={adminGate && ctx.role !== 'SUPER_ADMIN'}>Administrator{adminGate && ctx.role !== 'SUPER_ADMIN' ? ' (Super Admin only)' : ''}</option>
              </select>
            </label>
            <button type="submit" disabled={!email.trim() || busy === 'invite'} className={primary}><UserPlus aria-hidden="true" className="h-3.5 w-3.5" /> Invite</button>
          </form>
        )}
        {link ? (
          <div className="mx-3 mt-2 rounded-lg border border-emerald-400/40 bg-emerald-500/10 p-2 text-xs text-emerald-100">
            <p>Send this link to <strong>{link.email}</strong>. It works once and expires in {link.hours} hours. It is shown only now.</p>
            <div className="mt-1.5 flex gap-2">
              <input readOnly value={link.url} aria-label="Invitation link" onFocus={event => event.target.select()} className={`${field} w-full font-mono text-xs`} />
              <button type="button" onClick={() => { void navigator.clipboard.writeText(link.url).then(() => setCopied(true)); }} className={ghost}>{copied ? <CircleCheck aria-hidden="true" className="h-3.5 w-3.5" /> : <Copy aria-hidden="true" className="h-3.5 w-3.5" />}{copied ? 'Copied' : 'Copy'}</button>
            </div>
          </div>
        ) : null}
        <div className="mt-1 min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <caption className="sr-only">Staff invitations</caption>
            <thead className="sticky top-0 bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400"><tr><th scope="col" className={th}>Email</th><th scope="col" className={th}>Role</th><th scope="col" className={th}>Status</th><th scope="col" className={th}>Expires</th></tr></thead>
            <tbody className="divide-y divide-white/5">
              {invites.map(item => {
                const state = item.acceptedAt ? 'accepted' : isPendingInvite(item, now) ? 'pending' : 'expired';
                return (
                  <tr key={item.id}>
                    <td className={`${td} truncate`}>{item.email}</td>
                    <td className={td}>{roleName(String(item.role).toUpperCase())}</td>
                    <td className={td}><Pill tone={state === 'accepted' ? 'green' : state === 'pending' ? 'amber' : 'slate'}>{state}</Pill></td>
                    <td className={`${td} text-xs text-slate-300`}>{state === 'accepted' ? '—' : formatWhen(item.expiresAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {invites.length === 0 ? <Empty>No invitations yet.</Empty> : null}
        </div>
      </section>

      <section className={`${panel} flex min-w-0 flex-col xl:col-span-5`}>
        <Header title="Needs a decision" detail="Accounts waiting on an administrator." />
        <ul className="divide-y divide-white/5">
          {suspended.map(user => (
            <li key={user.id} className="flex items-center gap-2.5 px-3 py-2">
              <Avatar user={user} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{displayName(user)}</span><span className="block text-xs text-amber-300">Suspended: restore or remove their staff role</span></span>
              {ctx.readOnly ? null : <button type="button" onClick={() => restore(user)} disabled={busy !== null || !canEdit(user, ctx, adminGate).ok} title={canEdit(user, ctx, adminGate).why} className={ghost}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" /> Restore</button>}
            </li>
          ))}
          {noMfa.map(user => (
            <li key={`mfa-${user.id}`} className="flex items-center gap-2.5 px-3 py-2">
              <Avatar user={user} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{displayName(user)}</span><span className={`block text-xs ${enforced ? 'text-rose-300' : 'text-slate-400'}`}>{enforced ? 'No MFA: blocked from the staff console until they turn it on' : 'No MFA yet'}</span></span>
              <Fingerprint aria-hidden="true" className="h-4 w-4 text-slate-500" />
            </li>
          ))}
        </ul>
        {suspended.length + noMfa.length === 0 ? <Empty>Nothing is waiting. Everyone is active{staff.length ? ' and has MFA' : ''}.</Empty> : null}
        {ctx.readOnly ? null : <p className="mt-auto px-3 py-2 text-[11px] text-slate-400">Require MFA for every Support Staff account in <button type="button" onClick={() => onOpen('settings')} className="text-sky-300! underline hover:text-sky-200!">Settings</button>.</p>}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- Activity & Audit

const KINDS = [
  {key: 'all', label: 'All'},
  {key: 'access', label: 'Access', test: /suspend|reinstat|access|sign|session|password|mfa|denied/i},
  {key: 'roles', label: 'Roles & permissions', test: /role|permission|administrator/i},
  {key: 'people', label: 'Invitations & departments', test: /invit|team|department/i},
  {key: 'cards', label: 'ID cards', test: /card/i},
] as const;

export function ActivityTab({ctx, events, available}: {ctx: TabContext; events: AuditEvent[]; available: boolean}): React.JSX.Element {
  const [kind, setKind] = useState<(typeof KINDS)[number]['key']>('all');
  const [query, setQuery] = useState('');
  const all = useMemo(() => staffActivities(events, 200), [events]);
  const test = KINDS.find(item => item.key === kind);
  const shown = all.filter(item => (!test || !('test' in test) || test.test.test(item.title)) && (!query.trim() || `${item.title} ${item.detail}`.toLowerCase().includes(query.trim().toLowerCase())));
  return (
    <section className={`${panel} flex min-h-0 min-w-0 flex-col xl:h-full`}>
      <Header title="Activity & Audit" detail="Staff changes and access events from the last 30 days, newest first. Every entry is in the tamper-evident audit log.">
        <div role="radiogroup" aria-label="Kind" className="inline-flex flex-wrap rounded-lg border border-[#1b3b59] p-0.5">
          {KINDS.map(item => <button key={item.key} type="button" role="radio" aria-checked={kind === item.key} onClick={() => setKind(item.key)} className={`rounded-md px-2 py-0.5 text-xs! font-semibold! ${kind === item.key ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{item.label}</button>)}
        </div>
        <label className="relative block"><span className="sr-only">Search activity</span><Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search activity" className={`${field} w-48 pl-8`} /></label>
        {ctx.readOnly ? null : <a href="/admin/audit" className={ghost}>Full audit log</a>}
      </Header>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <caption className="sr-only">Staff activity</caption>
          <thead className="sticky top-0 bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400"><tr><th scope="col" className={th}>Event</th><th scope="col" className={th}>By · target</th><th scope="col" className={th}>Result</th><th scope="col" className={th}>When</th></tr></thead>
          <tbody className="divide-y divide-white/5">
            {shown.map(item => (
              <tr key={item.id} className="hover:bg-white/[.03]">
                <td className={`${td} font-semibold`}>{item.title}</td>
                <td className={`${td} max-w-[22rem] truncate text-xs text-slate-300`} title={item.detail}>{item.detail}</td>
                <td className={td}><Pill tone={item.status === 'Success' ? 'green' : item.status === 'Warning' ? 'amber' : 'red'}>{item.status}</Pill></td>
                <td className={`${td} whitespace-nowrap text-xs text-slate-300`}>{formatWhen(item.time)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 ? <Empty>{ctx.loading ? 'Loading activity…' : !available ? 'The activity feed is unavailable to your account.' : 'No matching staff activity in the last 30 days.'}</Empty> : null}
      </div>
    </section>
  );
}
