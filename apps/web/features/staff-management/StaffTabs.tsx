'use client';

/**
 * The working tabs of the Staff Management Center. Each one reads and writes through the operations API, so every change
 * is checked there (role rules, Super Admin and MFA requirements) and recorded in the audit log:
 *  - Roles & Permissions  PATCH /operations/users/:id {action:'role'}, PATCH /operations/permissions/:userId
 *  - Assignments          POST/PATCH/DELETE /operations/teams, PATCH /operations/users/:id {action:'team'}
 *  - Performance          GET /operations/staff-center/performance
 *  - Access Control       GET /operations/staff-center/access, PATCH users/:id {action:'access'}, sign-out, password-reset
 *  - ID Cards             /operations/staff-center/id-cards (list, issue with photo, print front & back, revoke, verify by serial or QR)
 *  - Settings             GET/PUT /operations/staff-center/settings
 * A 403 asking for an MFA step-up is answered by the global StepUpGate, which re-prompts and retries the request once.
 */
import {useCallback, useEffect, useMemo, useState} from 'react';
import type {FormEvent, KeyboardEvent} from 'react';
import {
  Ban, Camera, Check, ChevronDown, CircleCheck, CircleX, IdCard, KeyRound, LogOut, Pencil, Plus, Printer, RefreshCw, Save, Search, ShieldCheck, Trash2, TriangleAlert, Undo2, Upload, X,
} from 'lucide-react';
import {ROLE_META, relativeTime, staffOf} from './staff-data';
import {IdCardBack, IdCardFront, PrintCard, photoFromFile} from './IdCard';
import type {IdCardData} from './IdCard';
import type {DirectoryResponse, DirectoryUser, StaffRole} from './staff-data';

export const panel = 'rounded-xl border border-[#1b3b59] bg-[#07192d] shadow-[0_12px_35px_rgba(0,0,0,.16)]';
export const ghost = 'inline-flex items-center gap-1.5 rounded-lg border border-[#1b3b59] bg-[#07192d] px-2.5 py-1 text-xs! font-medium! text-slate-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45';
export const primary = 'inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs! font-semibold! text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50';
export const danger = 'inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/10 px-2.5 py-1 text-xs! font-medium! text-rose-200 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-45';
export const field = 'rounded-lg border border-[#1b3b59] bg-[#05111f] px-2 py-1.5 text-sm text-white placeholder:text-slate-500 disabled:opacity-60';
const th = 'px-3 py-2 font-semibold';
const td = 'px-3 py-2';

export type TabContext = {
  directory: DirectoryResponse | null;
  loading: boolean;
  /** Upper-case role of the signed-in user. */
  role: string;
  /** Email of the signed-in user (the session carries no id), to keep people from acting on themselves. */
  selfEmail: string;
  /** True in the staff workspace: read-only views, no administrator actions. */
  readOnly: boolean;
  now: number;
  /** Reload the directory after a change. */
  onChanged: () => void;
};

// ---------------------------------------------------------------- shared plumbing

type ApiError = Error & {status?: number; code?: string};

export async function api<T>(path: string, init?: {method?: string; body?: unknown; signal?: AbortSignal}): Promise<T> {
  const response = await fetch(`/api/operations/${path}`, {
    method: init?.method ?? 'GET',
    cache: 'no-store',
    signal: init?.signal,
    headers: init?.body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (response.status === 401) {
    window.location.assign(`/login?redirectTo=${encodeURIComponent(window.location.pathname)}`);
    throw Object.assign(new Error('Sign in to continue.'), {status: 401});
  }
  const body = (await response.json().catch(() => ({}))) as {error?: string; code?: string};
  if (!response.ok) throw Object.assign(new Error(body?.error || `The request failed (${response.status}).`), {status: response.status, code: body?.code}) as ApiError;
  return body as T;
}

/** GET a resource for a tab; refetches on `key` change and keeps the previous result while it does. */
export function useResource<T>(path: string | null, key: unknown = 0): {data: T | null; error: string | null; loading: boolean; reload: () => void} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    setLoading(true);
    api<T>(path, {signal: controller.signal})
      .then(result => { if (!controller.signal.aborted) { setData(result); setError(null); setLoading(false); } })
      .catch((reason: ApiError) => {
        if (controller.signal.aborted) return;
        setError(reason.status === 403 ? reason.message || 'You do not have access to this section.' : reason.message);
        setLoading(false);
      });
    return () => controller.abort();
  }, [path, key, nonce]);
  return {data, error, loading, reload: useCallback(() => setNonce(value => value + 1), [])};
}

type Flash = {tone: 'ok' | 'error'; text: string} | null;

/** Runs one change at a time per key, and reports the outcome in a line the screen reader announces. */
export function useActions() {
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  useEffect(() => {
    if (!flash || flash.tone === 'error') return undefined;
    const timer = window.setTimeout(() => setFlash(null), 5000);
    return () => window.clearTimeout(timer);
  }, [flash]);
  const run = useCallback(async (key: string, work: () => Promise<string | void>): Promise<boolean> => {
    setBusy(key);
    setFlash(null);
    try {
      const message = await work();
      if (message) setFlash({tone: 'ok', text: message});
      return true;
    } catch (error) {
      setFlash({tone: 'error', text: error instanceof Error ? error.message : 'The change could not be saved.'});
      return false;
    } finally {
      setBusy(null);
    }
  }, []);
  return {busy, flash, setFlash, run};
}

export function FlashLine({flash, onClose}: {flash: Flash; onClose: () => void}): React.JSX.Element {
  return (
    <div aria-live="polite" className="empty:hidden">
      {flash ? (
        <p className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${flash.tone === 'ok' ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100' : 'border-rose-400/40 bg-rose-500/10 text-rose-100'}`}>
          {flash.tone === 'ok' ? <CircleCheck aria-hidden="true" className="h-4 w-4 shrink-0" /> : <TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" />}
          <span className="flex-1">{flash.text}</span>
          <button type="button" onClick={onClose} aria-label="Dismiss" className="rounded p-0.5 hover:bg-white/10"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </p>
      ) : null}
    </div>
  );
}

export function Header({title, detail, children}: {title: string; detail?: React.ReactNode; children?: React.ReactNode}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
      <div className="min-w-0">
        <h2 className="text-sm font-bold">{title}</h2>
        {detail ? <p className="text-xs text-slate-400">{detail}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

export function Empty({children}: {children: React.ReactNode}): React.JSX.Element {
  return <p className="px-4 py-8 text-center text-sm text-slate-400">{children}</p>;
}

export function ErrorLine({message, onRetry}: {message: string; onRetry?: () => void}): React.JSX.Element {
  return (
    <div role="alert" className="m-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
      <span className="flex items-center gap-2"><TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" /> {message}</span>
      {onRetry ? <button type="button" onClick={onRetry} className={ghost}><RefreshCw aria-hidden="true" className="h-3.5 w-3.5" /> Try again</button> : null}
    </div>
  );
}

export const displayName = (user: {name?: string | null; email: string}) => (user.name && user.name !== 'Customer' ? user.name : user.email);

export function Person({user}: {user: {name?: string | null; email: string}}): React.JSX.Element {
  return (
    <span className="block min-w-0">
      <span className="block truncate font-semibold">{displayName(user)}</span>
      <span className="block truncate text-xs text-slate-400">{user.email}</span>
    </span>
  );
}

export function RoleBadge({role}: {role: string}): React.JSX.Element {
  const meta = ROLE_META[role as StaffRole];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{backgroundColor: meta?.color ?? '#64748b'}} />
      {meta?.label.replace(/s$/, '') ?? role}
    </span>
  );
}

export function Pill({tone, children}: {tone: 'green' | 'red' | 'amber' | 'slate' | 'violet'; children: React.ReactNode}): React.JSX.Element {
  const classes = {
    green: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300',
    red: 'border-rose-400/40 bg-rose-500/10 text-rose-300',
    amber: 'border-amber-400/40 bg-amber-500/10 text-amber-300',
    slate: 'border-slate-500/40 bg-slate-500/10 text-slate-300',
    violet: 'border-violet-400/40 bg-violet-500/10 text-violet-200',
  }[tone];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${classes}`}>{children}</span>;
}

export type Settings = {
  inviteExpiryHours: number;
  defaultInviteRole: 'STAFF' | 'ADMIN';
  requireStaffMfa: boolean;
  firstResponseTargetHours: number;
  resolutionTargetHours: number;
  idCardValidityDays: number;
  autoAssign: 'off' | 'round_robin' | 'least_busy';
  accessReviewDays: number;
  accessReviewAutoRemove: boolean;
  lookupAlertPerHour: number;
  workHoursStart: number;
  workHoursEnd: number;
  workTimezone: string;
};
export type SettingsResponse = {
  settings: Settings;
  options: {inviteExpiryHours: number[]; idCardValidityDays: number[]; defaultInviteRole: Array<'STAFF' | 'ADMIN'>};
  policy: {adminChangesNeedSuperAdmin: boolean; departmentChangesNeedSuperAdminAndMfa: boolean};
};

const isSuper = (role: string) => role === 'SUPER_ADMIN';
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// ---------------------------------------------------------------- Roles & Permissions

const DEPARTMENTS: ReadonlyArray<{key: string; label: string; hint: string}> = [
  {key: 'storage', label: 'Storage', hint: 'Files, quotas and retention'},
  {key: 'sharing', label: 'Sharing', hint: 'Shared links and sharing actions'},
  {key: 'security', label: 'Security', hint: 'Alerts, devices and sessions'},
  {key: 'billing', label: 'Billing', hint: 'Invoices, plans and refunds'},
  {key: 'platform', label: 'Platform', hint: 'Incidents, integrations and system settings'},
  {key: 'communications', label: 'Comms', hint: 'Messages and the knowledge base'},
  {key: 'directory', label: 'Directory', hint: 'Users, teams, invitations and this page'},
  {key: 'audit', label: 'Audit', hint: 'Audit logs and reports'},
  {key: 'catalog', label: 'Catalog', hint: 'Product catalog'},
];

/** Administrators manage everyone's roles; in the staff workspace a person sees only their own role and permissions. */
export function RolesTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  return ctx.readOnly ? <MyRole /> : <ManageRoles ctx={ctx} />;
}

/** Administrators manage everyone's access; in the staff workspace a person sees only their own account. */
export function AccessTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  return ctx.readOnly ? <MyAccess /> : <ManageAccess ctx={ctx} />;
}

type MyAccessResponse = {
  account: {id: string; email: string; name: string; role: string; suspended: boolean; permissions: string[]; team: string | null; mfa: boolean};
  /** One entry per device (same browser and address); `sessions` is how many sign-ins are still open on it. */
  devices: Array<{userAgent: string | null; ip: string | null; sessions: number; firstSignIn: string; lastUsedAt: string; current: boolean}>;
  activeSessions: number;
  policy: {requireStaffMfa: boolean; adminChangesNeedSuperAdmin: boolean};
};

const ROLE_CAN: Record<string, string[]> = {
  STAFF: ['Work the support queue and customer cases', 'Work in the departments you have been granted below', 'View the staff roster and your own ID card and account'],
  ADMIN: ['Everything in every department', 'Invite staff, manage departments, suspend and restore staff', 'Issue and revoke staff ID cards'],
  SUPER_ADMIN: ['Everything administrators can do', 'Grant Administrator access and change administrators', 'Change department permissions (with MFA)'],
  DATABASE_ADMIN: ['The database console', 'Nothing in the staff console by default'],
};

/** The signed-in person's own role and department permissions. */
function MyRole(): React.JSX.Element {
  const {data, error, loading, reload} = useResource<MyAccessResponse>('my-staff-access');
  const account = data?.account;
  const everything = account ? account.role !== 'STAFF' : false;
  return (
    <div className="grid gap-2 xl:grid-cols-12 xl:gap-1.5">
      <section className={`${panel} min-w-0 p-3 xl:col-span-5`}>
        <h2 className="text-sm font-bold">My role</h2>
        <p className="text-xs text-slate-400">Your own role only. Roles are assigned by administrators.</p>
        {error ? <ErrorLine message={error} onRetry={reload} /> : null}
        {account ? (
          <>
            <div className="mt-3 flex items-center gap-3 rounded-lg border border-[#1b3b59] bg-[#091f36] p-3">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-violet-500/20 text-violet-200"><ShieldCheck aria-hidden="true" className="h-6 w-6" /></span>
              <div className="min-w-0">
                <p className="text-base font-bold"><RoleBadge role={account.role} /></p>
                <p className="truncate text-xs text-slate-400">{account.name} · {account.team ? `Department: ${account.team}` : 'No department'}</p>
              </div>
            </div>
            <h3 className="mt-3 text-[11px] font-bold uppercase tracking-wide text-violet-300">What your role can do</h3>
            <ul className="mt-1 space-y-1 text-sm">
              {(ROLE_CAN[account.role] ?? []).map(text => <li key={text} className="flex gap-2"><Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />{text}</li>)}
            </ul>
          </>
        ) : <Empty>{loading ? 'Loading your role…' : ''}</Empty>}
      </section>
      <section className={`${panel} min-w-0 p-3 xl:col-span-7`}>
        <h2 className="text-sm font-bold">My department access</h2>
        <p className="text-xs text-slate-400">{everything ? 'Your role covers every department.' : 'Departments you can work in. To get access to another, ask a Super Admin.'}</p>
        {account ? (
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {[{key: 'support', label: 'Support', hint: 'The support queue and customer cases'}, ...DEPARTMENTS].map(item => {
              const on = everything || item.key === 'support' || account.permissions.includes(item.key);
              return (
                <li key={item.key} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${on ? 'border-emerald-400/30 bg-emerald-500/10' : 'border-[#1b3b59] bg-[#091f36]'}`}>
                  {on ? <Check aria-label="Granted" className="h-4 w-4 shrink-0 text-emerald-300" /> : <X aria-label="Not granted" className="h-4 w-4 shrink-0 text-slate-500" />}
                  <span className="min-w-0"><span className={`block text-sm font-semibold ${on ? 'text-white' : 'text-slate-400'}`}>{item.label}</span><span className="block truncate text-[11px] text-slate-400">{item.hint}</span></span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

const deviceName = (agent: string | null) => {
  if (!agent) return 'Unknown device';
  const browser = /Edg\//.test(agent) ? 'Edge' : /Chrome\//.test(agent) ? 'Chrome' : /Firefox\//.test(agent) ? 'Firefox' : /Safari\//.test(agent) ? 'Safari' : /okhttp|Dart|Expo|ReactNative/i.test(agent) ? 'iSaveCloud app' : 'Browser';
  const os = /Windows/.test(agent) ? 'Windows' : /iPhone|iPad/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
};

/** The signed-in person's own account access: status, MFA, sessions; sign out other devices. */
function MyAccess(): React.JSX.Element {
  const {data, error, loading, reload} = useResource<MyAccessResponse>('my-staff-access');
  const {busy, flash, setFlash, run} = useActions();
  const account = data?.account;
  const devices = data?.devices ?? [];
  // Sessions that would end: everything except the one this browser is using.
  const others = (data?.activeSessions ?? 0) - (devices.some(device => device.current) ? 1 : 0);
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(window.localStorage.getItem('isc.staff.myDevices.open') === '1'); }, []);
  const toggle = () => setOpen(value => { window.localStorage.setItem('isc.staff.myDevices.open', value ? '0' : '1'); return !value; });
  const signOutOthers = () => {
    if (!window.confirm(`End your ${others} other ${others === 1 ? 'sign-in' : 'sign-ins'}? This browser stays signed in.`)) return;
    void run('others', async () => {
      const result = await api<{revoked: number}>('my-staff-access/sign-out-others', {method: 'POST'});
      reload();
      return `Signed out of ${result.revoked} other ${result.revoked === 1 ? 'session' : 'sessions'}.`;
    });
  };
  return (
    <div className="grid gap-2 xl:grid-cols-12 xl:gap-1.5">
      <section className={`${panel} min-w-0 p-3 xl:col-span-5`}>
        <h2 className="text-sm font-bold">My account access</h2>
        <p className="text-xs text-slate-400">Your own account only. Other staff accounts are managed by administrators.</p>
        {error ? <ErrorLine message={error} onRetry={reload} /> : null}
        {account ? (
          <dl className="mt-3 divide-y divide-white/5 rounded-lg border border-[#1b3b59] bg-[#091f36] text-sm">
            <div className="flex items-center justify-between gap-2 px-3 py-2"><dt className="text-slate-400">Account</dt><dd className="truncate text-right">{account.email}</dd></div>
            <div className="flex items-center justify-between gap-2 px-3 py-2"><dt className="text-slate-400">Status</dt><dd>{account.suspended ? <Pill tone="red">Suspended</Pill> : <Pill tone="green">Active</Pill>}</dd></div>
            <div className="flex items-center justify-between gap-2 px-3 py-2"><dt className="text-slate-400">Two-step verification (MFA)</dt>
              <dd>{account.mfa ? <Pill tone="green"><ShieldCheck aria-hidden="true" className="h-3 w-3" /> On</Pill> : <Pill tone={data?.policy.requireStaffMfa ? 'red' : 'amber'}>Off</Pill>}</dd></div>
            <div className="flex items-center justify-between gap-2 px-3 py-2"><dt className="text-slate-400">Signed-in devices</dt><dd className="tabular-nums">{devices.length} <span className="text-xs text-slate-400">({data?.activeSessions ?? 0} {data?.activeSessions === 1 ? 'session' : 'sessions'})</span></dd></div>
          </dl>
        ) : <Empty>{loading ? 'Loading your account…' : ''}</Empty>}
        {account && !account.mfa ? (
          <p className={`mt-2 rounded-lg border px-3 py-1.5 text-xs ${data?.policy.requireStaffMfa ? 'border-rose-400/40 bg-rose-500/10 text-rose-100' : 'border-amber-400/30 bg-amber-500/10 text-amber-100'}`}>
            {data?.policy.requireStaffMfa ? 'Your organization requires MFA for staff. ' : 'Protect your account with MFA. '}
            Turn it on in <a href="/staff/account" className="font-semibold underline">My Account</a>.
          </p>
        ) : null}
        <p className="mt-2 text-xs text-slate-400">Change your password or MFA in <a href="/staff/account" className="text-sky-300 underline hover:text-sky-200">My Account</a>. If you are locked out, ask an administrator.</p>
      </section>
      <section className={`${panel} flex min-w-0 flex-col xl:col-span-7`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <button type="button" onClick={toggle} aria-expanded={open} aria-controls="my-devices-list" className="flex min-w-0 items-center gap-2 text-left">
            <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? '' : '-rotate-90'}`} />
            <span className="min-w-0">
              <span className="block text-sm font-bold">My signed-in devices</span>
              <span className="block text-xs text-slate-400">{data ? `${devices.length} ${devices.length === 1 ? 'device' : 'devices'} · ${data.activeSessions} open ${data.activeSessions === 1 ? 'sign-in' : 'sign-ins'} · only your own account` : 'Loading…'}</span>
            </span>
          </button>
          <span className="flex items-center gap-2">
            <button type="button" onClick={toggle} aria-expanded={open} aria-controls="my-devices-list" className={ghost}>{open ? 'Hide' : 'Show'}</button>
            <button type="button" onClick={signOutOthers} disabled={others <= 0 || busy !== null} title="Ends every sign-in except this one" className={danger}><LogOut aria-hidden="true" className="h-3.5 w-3.5" /> Sign out other sessions</button>
          </span>
        </div>
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        <div id="my-devices-list" hidden={!open}>
          <ul className="divide-y divide-white/5 border-t border-white/5">
            {devices.map((device, index) => (
              <li key={index} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{deviceName(device.userAgent)} {device.current ? <span className="ml-1"><Pill tone="violet">This device</Pill></span> : null}</span>
                  <span className="block text-xs text-slate-400">
                    {device.ip ? `${device.ip === '::1' || device.ip === '127.0.0.1' ? 'This computer' : device.ip} · ` : ''}
                    {device.sessions} open {device.sessions === 1 ? 'sign-in' : 'sign-ins'} · first {relativeTime(device.firstSignIn)}
                  </span>
                </span>
                <span className="whitespace-nowrap text-xs text-slate-400">Last used {relativeTime(device.lastUsedAt)}</span>
              </li>
            ))}
          </ul>
          {data && devices.length === 0 ? <Empty>No active sign-ins.</Empty> : null}
          <p className="px-3 pb-2 pt-1 text-[11px] text-slate-500">Only sign-ins to your own account are listed. Customer and other staff sign-ins never appear here.</p>
        </div>
      </section>
    </div>
  );
}

function ManageRoles({ctx}: {ctx: TabContext}): React.JSX.Element {
  const settings = useResource<SettingsResponse>('staff-center/settings');
  const {busy, flash, setFlash, run} = useActions();
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [query, setQuery] = useState('');
  const staff = useMemo(() => staffOf(ctx.directory?.users ?? []), [ctx.directory]);
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? staff.filter(user => `${user.name} ${user.email} ${user.role}`.toLowerCase().includes(needle)) : staff;
  }, [staff, query]);
  const adminGate = settings.data?.policy.adminChangesNeedSuperAdmin ?? true;
  const superAdmin = isSuper(ctx.role);

  const changeRole = (user: DirectoryUser, value: string) => {
    const label = value === 'USER' ? 'remove their staff role (they become a customer account)' : `make them ${value === 'ADMIN' ? 'an Administrator' : 'Support Staff'}`;
    if (!window.confirm(`${displayName(user)}: ${label}?\n\nThey will be signed out of every device so the new role takes effect.`)) return;
    void run(`role:${user.id}`, async () => {
      await api(`users/${encodeURIComponent(user.id)}`, {method: 'PATCH', body: {action: 'role', value}});
      ctx.onChanged();
      return `${displayName(user)} is now ${value === 'USER' ? 'a customer account' : value === 'ADMIN' ? 'an Administrator' : 'Support Staff'}.`;
    });
  };

  const savePermissions = (user: DirectoryUser) => {
    const grants = drafts[user.id];
    if (!grants) return;
    void run(`perm:${user.id}`, async () => {
      await api(`permissions/${encodeURIComponent(user.id)}`, {method: 'PATCH', body: {permissions: grants}});
      setDrafts(current => { const next = {...current}; delete next[user.id]; return next; });
      ctx.onChanged();
      return `Department access saved for ${displayName(user)}.`;
    });
  };

  const toggle = (user: DirectoryUser, key: string) => {
    setDrafts(current => {
      const base = current[user.id] ?? user.permissions ?? [];
      const next = base.includes(key) ? base.filter(item => item !== key) : [...base, key];
      return {...current, [user.id]: DEPARTMENTS.map(item => item.key).filter(item => next.includes(item))};
    });
  };

  const matrix: Array<{label: string; cells: Record<StaffRole, string>}> = [
    {label: 'Support queue and cases', cells: {STAFF: 'yes', ADMIN: 'yes', SUPER_ADMIN: 'yes', DATABASE_ADMIN: 'no'}},
    {label: 'Other departments (storage, billing, security…)', cells: {STAFF: 'granted', ADMIN: 'yes', SUPER_ADMIN: 'yes', DATABASE_ADMIN: 'no'}},
    {label: 'Invite staff, manage teams, suspend staff', cells: {STAFF: 'no', ADMIN: 'yes', SUPER_ADMIN: 'yes', DATABASE_ADMIN: 'no'}},
    {label: 'Grant Administrator or change an Administrator', cells: {STAFF: 'no', ADMIN: adminGate ? 'no' : 'yes', SUPER_ADMIN: 'yes', DATABASE_ADMIN: 'no'}},
    {label: 'Change department permissions (MFA within 5 min)', cells: {STAFF: 'no', ADMIN: 'no', SUPER_ADMIN: 'yes', DATABASE_ADMIN: 'no'}},
    {label: 'Database console', cells: {STAFF: 'no', ADMIN: 'no', SUPER_ADMIN: 'yes', DATABASE_ADMIN: 'yes'}},
  ];
  const columns: StaffRole[] = ['STAFF', 'ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'];

  return (
    <div className="grid gap-2 xl:grid-cols-12 xl:gap-1.5">
      <section className={`${panel} flex min-w-0 flex-col xl:col-span-8`}>
        <Header
          title="Staff roles and department access"
          detail={ctx.readOnly ? 'Read-only: roles are assigned by administrators.' : superAdmin ? 'Tick departments, then Save. Saving asks you to confirm with MFA if you have not in the last 5 minutes.' : 'Only a Super Admin can change department access.'}>
          <label className="relative block">
            <span className="sr-only">Search staff</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search staff" className={`${field} w-52 pl-8`} />
          </label>
        </Header>
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <caption className="sr-only">Staff roles and department permissions</caption>
            <thead className="sticky top-0 z-10 bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400">
              <tr><th scope="col" className={th}>Staff</th><th scope="col" className={th}>Role</th><th scope="col" className={th}>Department access</th><th scope="col" className={`${th} text-right`}><span className="sr-only">Save</span></th></tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {shown.map(user => {
                const self = same(user.email, ctx.selfEmail);
                const fixedRole = user.role === 'SUPER_ADMIN' || user.role === 'DATABASE_ADMIN';
                const gated = adminGate && !superAdmin && user.role === 'ADMIN';
                const roleLocked = ctx.readOnly || self || fixedRole || gated;
                const roleWhy = self ? 'You cannot change your own role.' : fixedRole ? 'This role is assigned outside the staff console.' : gated ? 'Only a Super Admin can change an Administrator.' : undefined;
                const draft = drafts[user.id];
                const grants = draft ?? user.permissions ?? [];
                const dirty = Boolean(draft) && JSON.stringify(draft) !== JSON.stringify(DEPARTMENTS.map(item => item.key).filter(key => (user.permissions ?? []).includes(key)));
                return (
                  <tr key={user.id} className="align-middle hover:bg-white/[.03]">
                    <td className={`${td} max-w-[14rem]`}><Person user={user} /></td>
                    <td className={td}>
                      {roleLocked ? (
                        <span title={roleWhy}><RoleBadge role={user.role} /></span>
                      ) : (
                        <label className="block">
                          <span className="sr-only">Role for {displayName(user)}</span>
                          <select
                            value={user.role}
                            disabled={busy === `role:${user.id}`}
                            onChange={event => changeRole(user, event.target.value)}
                            className={`${field} py-1 text-xs`}>
                            <option value="STAFF">Support Staff</option>
                            <option value="ADMIN" disabled={adminGate && !superAdmin}>Administrator{adminGate && !superAdmin ? ' (Super Admin only)' : ''}</option>
                            <option value="USER">Remove staff role</option>
                          </select>
                        </label>
                      )}
                    </td>
                    <td className={td}>
                      {user.role !== 'STAFF' ? (
                        <span className="text-xs text-slate-400">All departments (by role)</span>
                      ) : (
                        <fieldset className="flex flex-wrap gap-1">
                          <legend className="sr-only">Department access for {displayName(user)}</legend>
                          <span title="Every staff account can work the support queue" className="inline-flex items-center gap-1 rounded-md border border-emerald-400/30 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] text-emerald-200">
                            <Check aria-hidden="true" className="h-3 w-3" /> Support
                          </span>
                          {DEPARTMENTS.map(item => {
                            const on = grants.includes(item.key);
                            const editable = superAdmin && !ctx.readOnly;
                            return (
                              <label key={item.key} title={item.hint} className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] ${on ? 'border-violet-400/50 bg-violet-500/15 text-violet-100' : 'border-[#1b3b59] text-slate-400'} ${editable ? 'cursor-pointer hover:border-violet-400/70' : ''}`}>
                                <input type="checkbox" checked={on} disabled={!editable || busy === `perm:${user.id}`} onChange={() => toggle(user, item.key)} className="h-3 w-3 accent-violet-500" />
                                {item.label}
                              </label>
                            );
                          })}
                        </fieldset>
                      )}
                    </td>
                    <td className={`${td} text-right`}>
                      {dirty ? (
                        <span className="inline-flex gap-1">
                          <button type="button" onClick={() => setDrafts(current => { const next = {...current}; delete next[user.id]; return next; })} className={ghost} aria-label={`Undo changes for ${displayName(user)}`}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => savePermissions(user)} disabled={busy === `perm:${user.id}`} className={primary}><Save aria-hidden="true" className="h-3.5 w-3.5" /> Save</button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {shown.length === 0 ? <Empty>{ctx.loading ? 'Loading staff…' : query ? 'No staff match your search.' : 'There are no staff accounts yet.'}</Empty> : null}
        </div>
      </section>

      <section className={`${panel} min-w-0 xl:col-span-4`}>
        <Header title="What each role can do" detail={settings.data ? (adminGate ? 'Administrator changes are limited to Super Admins.' : 'Administrators may manage other Administrators.') : undefined} />
        <div className="overflow-x-auto px-3 pb-3">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">Role capabilities</caption>
            <thead className="text-[10px] uppercase tracking-wide text-slate-400">
              <tr>
                <th scope="col" className="py-1.5 pr-2 font-semibold">Capability</th>
                {columns.map(column => <th key={column} scope="col" className="px-1 py-1.5 text-center font-semibold"><span className="inline-block max-w-[4.5rem] leading-tight">{ROLE_META[column].label.replace(/ ?Administrators?/, ' Admin').replace('Support Staff', 'Staff').trim()}</span></th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {matrix.map(row => (
                <tr key={row.label}>
                  <th scope="row" className="py-1.5 pr-2 font-normal text-slate-200">{row.label}</th>
                  {columns.map(column => (
                    <td key={column} className="px-1 py-1.5 text-center">
                      {row.cells[column] === 'yes' ? <Check aria-label="Yes" className="mx-auto h-4 w-4 text-emerald-300" />
                        : row.cells[column] === 'granted' ? <span className="text-[10px] font-semibold text-violet-200">If granted</span>
                        : <X aria-label="No" className="mx-auto h-3.5 w-3.5 text-slate-600" />}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-slate-400">Changing someone&apos;s role signs them out everywhere. Every change is written to the audit log.</p>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- Assignments

export function AssignmentsTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  const {busy, flash, setFlash, run} = useActions();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{id: string; name: string} | null>(null);
  const [filter, setFilter] = useState<'all' | 'none' | string>('all');
  const staff = useMemo(() => staffOf(ctx.directory?.users ?? []), [ctx.directory]);
  const teams = useMemo(() => ctx.directory?.teams ?? [], [ctx.directory]);
  const counts = useMemo(() => new Map(teams.map(team => [team.id, staff.filter(user => user.teamId === team.id).length])), [teams, staff]);
  const unassigned = staff.filter(user => !user.teamId).length;
  const shown = filter === 'all' ? staff : filter === 'none' ? staff.filter(user => !user.teamId) : staff.filter(user => user.teamId === filter);
  const max = Math.max(1, unassigned, ...counts.values());

  const create = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (!value) return;
    void run('create', async () => {
      await api('teams', {method: 'POST', body: {name: value}});
      setName('');
      ctx.onChanged();
      return `Team “${value}” created.`;
    });
  };
  const rename = (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const value = editing.name.trim();
    void run(`rename:${editing.id}`, async () => {
      await api(`teams/${encodeURIComponent(editing.id)}`, {method: 'PATCH', body: {name: value}});
      setEditing(null);
      ctx.onChanged();
      return `Team renamed to “${value}”.`;
    });
  };
  const remove = (team: {id: string; name: string}) => {
    const members = counts.get(team.id) ?? 0;
    if (!window.confirm(`Delete the team “${team.name}”?${members ? `\n\n${members} staff ${members === 1 ? 'member' : 'members'} will be left without a team.` : ''}`)) return;
    void run(`delete:${team.id}`, async () => {
      const result = await api<{membersUnassigned: number}>(`teams/${encodeURIComponent(team.id)}`, {method: 'DELETE'});
      if (filter === team.id) setFilter('all');
      ctx.onChanged();
      return `Team “${team.name}” deleted${result.membersUnassigned ? `; ${result.membersUnassigned} unassigned` : ''}.`;
    });
  };
  const assign = (user: DirectoryUser, teamId: string) => {
    void run(`assign:${user.id}`, async () => {
      await api(`users/${encodeURIComponent(user.id)}`, {method: 'PATCH', body: {action: 'team', value: teamId || null}});
      ctx.onChanged();
      const team = teams.find(item => item.id === teamId);
      return team ? `${displayName(user)} assigned to ${team.name}.` : `${displayName(user)} removed from their team.`;
    });
  };

  const TeamButton = ({id, label, count}: {id: string; label: string; count: number}) => (
    <button type="button" onClick={() => setFilter(id)} aria-pressed={filter === id} className={`group flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs ${filter === id ? 'bg-violet-500/15 text-white' : 'text-slate-300 hover:bg-white/5'}`}>
      <span className="w-28 shrink-0 truncate">{label}</span>
      <span aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-full bg-white/5"><span className="block h-full rounded-full bg-violet-400/80 motion-safe:transition-[width]" style={{width: `${(count / max) * 100}%`}} /></span>
      <span className="w-6 text-right tabular-nums text-slate-200">{count}</span>
    </button>
  );

  return (
    <div className="grid gap-2 xl:grid-cols-12 xl:gap-1.5">
      <section className={`${panel} flex min-w-0 flex-col xl:col-span-5`}>
        <Header title="Departments" detail={`${teams.length} ${teams.length === 1 ? 'department' : 'departments'} · ${unassigned} staff without one`} />
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        {ctx.readOnly ? null : (
          <form onSubmit={create} className="flex gap-2 px-3 pt-1">
            <label className="flex-1"><span className="sr-only">New department name</span><input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder="New department name" className={`${field} w-full`} /></label>
            <button type="submit" disabled={!name.trim() || busy === 'create'} className={primary}><Plus aria-hidden="true" className="h-3.5 w-3.5" /> Create</button>
          </form>
        )}
        <ul className="mt-2 divide-y divide-white/5">
          {teams.map(team => (
            <li key={team.id} className="flex items-center gap-2 px-3 py-1.5">
              {editing?.id === team.id ? (
                <form onSubmit={rename} className="flex flex-1 gap-2">
                  <label className="flex-1"><span className="sr-only">Team name</span><input autoFocus value={editing.name} maxLength={80} onChange={event => setEditing({id: team.id, name: event.target.value})} onKeyDown={(event: KeyboardEvent) => { if (event.key === 'Escape') setEditing(null); }} className={`${field} w-full py-1`} /></label>
                  <button type="submit" disabled={!editing.name.trim() || busy === `rename:${team.id}`} className={primary}>Save</button>
                  <button type="button" onClick={() => setEditing(null)} className={ghost}>Cancel</button>
                </form>
              ) : (
                <>
                  <div className="min-w-0 flex-1"><TeamButton id={team.id} label={team.name} count={counts.get(team.id) ?? 0} /></div>
                  {ctx.readOnly ? null : (
                    <>
                      <button type="button" onClick={() => setEditing({id: team.id, name: team.name})} aria-label={`Rename ${team.name}`} className={ghost}><Pencil aria-hidden="true" className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => remove(team)} disabled={busy === `delete:${team.id}`} aria-label={`Delete ${team.name}`} className={danger}><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
                    </>
                  )}
                </>
              )}
            </li>
          ))}
          <li className="px-3 py-1.5"><TeamButton id="none" label="No department" count={unassigned} /></li>
        </ul>
        {teams.length === 0 && !ctx.loading ? <Empty>No teams yet.{ctx.readOnly ? '' : ' Create the first one above.'}</Empty> : null}
      </section>

      <section className={`${panel} flex min-w-0 flex-col xl:col-span-7`}>
        <Header title={filter === 'all' ? 'All staff' : filter === 'none' ? 'Staff without a team' : `Team: ${teams.find(team => team.id === filter)?.name ?? ''}`} detail={`${shown.length} ${shown.length === 1 ? 'person' : 'people'}`}>
          {filter !== 'all' ? <button type="button" onClick={() => setFilter('all')} className={ghost}>Show everyone</button> : null}
        </Header>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <caption className="sr-only">Team assignment for each staff account</caption>
            <thead className="sticky top-0 bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400">
              <tr><th scope="col" className={th}>Staff</th><th scope="col" className={th}>Role</th><th scope="col" className={th}>Team</th></tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {shown.map(user => (
                <tr key={user.id} className="hover:bg-white/[.03]">
                  <td className={`${td} max-w-[16rem]`}><Person user={user} /></td>
                  <td className={td}><RoleBadge role={user.role} /></td>
                  <td className={td}>
                    {ctx.readOnly ? (user.team ?? <span className="text-slate-500">No team</span>) : (
                      <label className="block">
                        <span className="sr-only">Team for {displayName(user)}</span>
                        <select value={user.teamId ?? ''} disabled={busy === `assign:${user.id}`} onChange={event => assign(user, event.target.value)} className={`${field} w-full max-w-[14rem] py-1 text-xs`}>
                          <option value="">No team</option>
                          {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
                        </select>
                      </label>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 ? <Empty>{ctx.loading ? 'Loading staff…' : 'Nobody here.'}</Empty> : null}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- Performance

type PerformanceRow = {
  id: string; name: string; email: string; role: string; suspended: boolean;
  assigned: number; resolved: number; open: number;
  avgFirstResponseHours: number | null; avgResolutionHours: number | null;
  firstResponseOnTarget: number | null; resolutionOnTarget: number | null;
  actions: number; lastActive: string | null;
};
type PerformanceResponse = {
  days: number;
  targets: {firstResponseHours: number; resolutionHours: number};
  totals: {assigned: number; resolved: number; open: number; unassignedOpen: number};
  staff: PerformanceRow[];
  series: Array<{day: string; resolved: number; assigned: number}>;
};
type SortKey = 'name' | 'assigned' | 'resolved' | 'open' | 'avgFirstResponseHours' | 'avgResolutionHours' | 'actions';

const hours = (value: number | null) => (value === null ? '—' : value < 1 ? `${Math.round(value * 60)}m` : `${value < 10 ? value.toFixed(1) : Math.round(value)}h`);
const SERIES = [{key: 'assigned', label: 'Assigned', color: '#38bdf8'}, {key: 'resolved', label: 'Resolved', color: '#34d399'}] as const;

export function PerformanceTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  const [days, setDays] = useState(30);
  const {data, error, loading, reload} = useResource<PerformanceResponse>(`staff-center/performance?days=${days}`, ctx.now);
  const [sort, setSort] = useState<{key: SortKey; dir: 1 | -1}>({key: 'resolved', dir: -1});
  const rows = useMemo(() => {
    const list = [...(data?.staff ?? [])];
    list.sort((a, b) => {
      if (sort.key === 'name') return displayName(a).localeCompare(displayName(b)) * sort.dir;
      const x = a[sort.key] ?? -1;
      const y = b[sort.key] ?? -1;
      return (x === y ? displayName(a).localeCompare(displayName(b)) : (x < y ? -1 : 1) * sort.dir);
    });
    return list;
  }, [data, sort]);

  const setSortKey = (key: SortKey) => setSort(current => (current.key === key ? {key, dir: current.dir === 1 ? -1 : 1} : {key, dir: key === 'name' ? 1 : -1}));
  const Th = ({k, children, right}: {k: SortKey; children: React.ReactNode; right?: boolean}) => (
    <th scope="col" aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={`${th} ${right ? 'text-right' : ''}`}>
      <button type="button" onClick={() => setSortKey(k)} className="inline-flex items-center gap-1 uppercase hover:text-white">{children}{sort.key === k ? <span aria-hidden="true">{sort.dir === 1 ? '▲' : '▼'}</span> : null}</button>
    </th>
  );
  const resolutionRate = data && data.totals.assigned > 0 ? Math.round((data.totals.resolved / data.totals.assigned) * 100) : null;
  const target = (value: number | null) => (value === null ? 'slate' : value >= 90 ? 'green' : value >= 70 ? 'amber' : 'red');

  return (
    <div className="flex flex-col gap-2 xl:gap-1.5">
      <section className={`${panel}`}>
        <Header title="Support performance" detail={data ? `Tickets created in the last ${data.days} days · targets: first response ${data.targets.firstResponseHours}h, resolution ${data.targets.resolutionHours}h` : 'Figures come from support tickets assigned to each person.'}>
          <div role="radiogroup" aria-label="Period" className="inline-flex rounded-lg border border-[#1b3b59] p-0.5">
            {[7, 30, 90].map(value => (
              <button key={value} type="button" role="radio" aria-checked={days === value} onClick={() => setDays(value)} className={`rounded-md px-2.5 py-0.5 text-xs! font-semibold! ${days === value ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{value} days</button>
            ))}
          </div>
          <button type="button" onClick={reload} disabled={loading} aria-label="Refresh performance" className={ghost}><RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
        </Header>
        {error ? <ErrorLine message={error} onRetry={reload} /> : null}
        <div className={`grid gap-2 px-3 pb-3 lg:grid-cols-12 ${loading && data ? 'opacity-70' : ''}`}>
          <dl className="grid grid-cols-2 gap-2 lg:col-span-4">
            {[
              {label: 'Assigned', value: data?.totals.assigned, color: SERIES[0].color},
              {label: 'Resolved', value: data?.totals.resolved, color: SERIES[1].color},
              {label: 'Still open', value: data?.totals.open, color: '#fbbf24'},
              {label: 'Open, nobody assigned', value: data?.totals.unassignedOpen, color: '#fb7185'},
            ].map(item => (
              <div key={item.label} className="rounded-lg border border-[#1b3b59] bg-[#091f36] px-2.5 py-1.5">
                <dt className="flex items-center gap-1.5 text-[11px] text-slate-400"><span aria-hidden="true" className="h-2 w-2 rounded-full" style={{backgroundColor: item.color}} />{item.label}</dt>
                <dd className="text-xl font-bold tabular-nums">{item.value ?? '—'}</dd>
              </div>
            ))}
            <p className="col-span-2 text-[11px] text-slate-400">{resolutionRate === null ? 'No assigned tickets in this period.' : `${resolutionRate}% of assigned tickets are resolved.`}</p>
          </dl>
          <div className="min-w-0 lg:col-span-8">
            {data ? <DailyChart series={data.series} /> : <div className="grid h-40 place-items-center text-xs text-slate-400">{loading ? 'Loading…' : ''}</div>}
          </div>
        </div>
      </section>

      <section className={`${panel} flex min-w-0 flex-col`}>
        <Header title="By person" detail="On target = share of that person's tickets answered or resolved within the target time." />
        <div className="min-h-0 overflow-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <caption className="sr-only">Support performance by staff member</caption>
            <thead className="sticky top-0 bg-[#0a1f36] text-[11px] tracking-wide text-slate-400">
              <tr>
                <Th k="name">Staff</Th>
                <Th k="assigned" right>Assigned</Th>
                <Th k="resolved" right>Resolved</Th>
                <Th k="open" right>Open</Th>
                <Th k="avgFirstResponseHours" right>First response</Th>
                <Th k="avgResolutionHours" right>Resolution</Th>
                <Th k="actions" right>Console actions</Th>
                <th scope="col" className={`${th} uppercase`}>Last active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map(row => (
                <tr key={row.id} className="hover:bg-white/[.03]">
                  <td className={`${td} max-w-[15rem]`}>
                    <div className="flex items-center gap-2"><Person user={row} />{row.suspended ? <Pill tone="red">Suspended</Pill> : null}</div>
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{row.assigned}</td>
                  <td className={`${td} text-right tabular-nums`}>{row.resolved}</td>
                  <td className={`${td} text-right tabular-nums`}>{row.open}</td>
                  <td className={`${td} text-right`}><span className="tabular-nums">{hours(row.avgFirstResponseHours)}</span>{row.firstResponseOnTarget !== null ? <span className="ml-2"><Pill tone={target(row.firstResponseOnTarget)}>{row.firstResponseOnTarget}% on target</Pill></span> : null}</td>
                  <td className={`${td} text-right`}><span className="tabular-nums">{hours(row.avgResolutionHours)}</span>{row.resolutionOnTarget !== null ? <span className="ml-2"><Pill tone={target(row.resolutionOnTarget)}>{row.resolutionOnTarget}% on target</Pill></span> : null}</td>
                  <td className={`${td} text-right tabular-nums`}>{row.actions}</td>
                  <td className={`${td} text-slate-300`}>{relativeTime(row.lastActive, ctx.now || Date.now())}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <Empty>{loading ? 'Loading performance…' : 'No staff accounts to report on.'}</Empty> : null}
        </div>
      </section>
    </div>
  );
}

/** Assigned and resolved tickets per day: paired columns on one count axis, hover or arrow keys to read a day, or switch to the table. */
export function DailyChart({series}: {series: PerformanceResponse['series']}): React.JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...series.flatMap(day => [day.assigned, day.resolved]));
  const ticks = max <= 4 ? Array.from({length: max + 1}, (_, index) => index) : [0, Math.round(max / 2), max];
  const label = (day: string, long = false) => new Date(`${day}T00:00:00`).toLocaleDateString('en-US', long ? {weekday: 'short', month: 'short', day: 'numeric'} : {month: 'short', day: 'numeric'});
  const every = Math.ceil(series.length / 8);
  const focus = active !== null ? series[active] : null;
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight') { event.preventDefault(); setActive(value => (value === null ? 0 : Math.min(series.length - 1, value + 1))); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); setActive(value => (value === null ? series.length - 1 : Math.max(0, value - 1))); }
    else if (event.key === 'Escape') setActive(null);
  };

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-300">
        <span className="flex items-center gap-3">
          {SERIES.map(item => <span key={item.key} className="inline-flex items-center gap-1"><span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{backgroundColor: item.color}} />{item.label}</span>)}
        </span>
        <span className="flex items-center gap-2">
          <span aria-live="polite" className="tabular-nums">
            {focus ? <><strong className="text-white">{focus.assigned}</strong> assigned · <strong className="text-white">{focus.resolved}</strong> resolved · {label(focus.day, true)}</> : 'Tickets per day'}
          </span>
          <button type="button" onClick={() => setTable(value => !value)} aria-pressed={table} className={ghost}>{table ? 'Chart' : 'Table'}</button>
        </span>
      </div>
      {table ? (
        <div className="max-h-44 overflow-auto rounded-lg border border-[#1b3b59]">
          <table className="w-full text-xs">
            <caption className="sr-only">Tickets assigned and resolved per day</caption>
            <thead className="sticky top-0 bg-[#0a1f36] text-slate-400"><tr><th scope="col" className="px-2 py-1 text-left">Day</th><th scope="col" className="px-2 py-1 text-right">Assigned</th><th scope="col" className="px-2 py-1 text-right">Resolved</th></tr></thead>
            <tbody className="divide-y divide-white/5">{series.map(day => <tr key={day.day}><td className="px-2 py-0.5">{label(day.day, true)}</td><td className="px-2 py-0.5 text-right tabular-nums">{day.assigned}</td><td className="px-2 py-0.5 text-right tabular-nums">{day.resolved}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-1.5">
          <div aria-hidden="true" className="flex h-36 flex-col-reverse justify-between pb-4 text-right text-[10px] tabular-nums text-slate-500">
            {ticks.map(tick => <span key={tick} className="leading-none">{tick}</span>)}
          </div>
          <div
            role="img"
            tabIndex={0}
            aria-label={`Tickets assigned and resolved per day over ${series.length} days. Use the arrow keys to read each day, or switch to the table.`}
            onKeyDown={onKey}
            onPointerLeave={() => setActive(null)}
            onBlur={() => setActive(null)}
            className="relative min-w-0 flex-1 rounded outline-none focus-visible:ring-1 focus-visible:ring-violet-400">
            <div className="absolute inset-x-0 top-0 h-32">
              {ticks.map(tick => <span key={tick} aria-hidden="true" className="absolute inset-x-0 border-t border-white/5" style={{bottom: `${(tick / max) * 100}%`}} />)}
            </div>
            <div className="relative flex h-32 items-end">
              {series.map((day, index) => (
                <div key={day.day} onPointerEnter={() => setActive(index)} className={`flex h-full flex-1 items-end justify-center gap-px px-px ${active === index ? 'bg-white/5' : ''}`}>
                  {SERIES.map(item => {
                    const value = day[item.key];
                    return <span key={item.key} className={`w-full max-w-[10px] rounded-t-[3px] motion-safe:transition-[height,opacity] ${active !== null && active !== index ? 'opacity-40' : ''}`} style={{height: value > 0 ? `${Math.max((value / max) * 100, 3)}%` : '1px', backgroundColor: value > 0 ? item.color : '#334155'}} />;
                  })}
                </div>
              ))}
            </div>
            <div aria-hidden="true" className="flex h-4 items-end text-[10px] text-slate-500">
              {series.map((day, index) => <span key={day.day} className="flex-1 overflow-visible whitespace-nowrap text-center">{index % every === 0 ? label(day.day) : ''}</span>)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Access Control

type AccessRow = {id: string; name: string; email: string; role: string; suspended: boolean; activeSessions: number; lastActive: string | null; mfa: boolean};
export type AccessResponse = {staff: AccessRow[]; passwordResetAvailable: boolean; passwordResetMissing?: string[]};

function ManageAccess({ctx}: {ctx: TabContext}): React.JSX.Element {
  const settings = useResource<SettingsResponse>('staff-center/settings');
  const {data, error, loading, reload} = useResource<AccessResponse>(ctx.readOnly ? null : 'staff-center/access', ctx.now);
  const {busy, flash, setFlash, run} = useActions();
  const [filter, setFilter] = useState<'all' | 'suspended' | 'nomfa' | 'online'>('all');
  if (ctx.readOnly) {
    return <section className={`${panel} px-6 py-12 text-center`}><h2 className="text-lg font-bold">Access Control</h2><p className="mt-1.5 text-sm text-slate-300">Suspending staff, signing them out and password resets are done by administrators.</p></section>;
  }
  const adminGate = settings.data?.policy.adminChangesNeedSuperAdmin ?? true;
  const requireMfa = settings.data?.settings.requireStaffMfa ?? false;
  const all = data?.staff ?? [];
  const shown = all.filter(row => filter === 'all' || (filter === 'suspended' ? row.suspended : filter === 'nomfa' ? !row.mfa : row.activeSessions > 0));
  const counts = {suspended: all.filter(row => row.suspended).length, nomfa: all.filter(row => !row.mfa).length, online: all.filter(row => row.activeSessions > 0).length};

  const suspend = (row: AccessRow) => {
    const restoring = row.suspended;
    if (!restoring && !window.confirm(`Suspend ${displayName(row)}?\n\nThey are signed out everywhere and cannot sign in until restored.`)) return;
    void run(`access:${row.id}`, async () => {
      await api(`users/${encodeURIComponent(row.id)}`, {method: 'PATCH', body: {action: 'access', value: restoring}});
      reload();
      ctx.onChanged();
      return restoring ? `${displayName(row)} can sign in again.` : `${displayName(row)} is suspended and signed out.`;
    });
  };
  const signOut = (row: AccessRow) => {
    if (!window.confirm(`Sign ${displayName(row)} out of all ${row.activeSessions} active ${row.activeSessions === 1 ? 'session' : 'sessions'}?`)) return;
    void run(`signout:${row.id}`, async () => {
      const result = await api<{revoked: number}>(`staff-center/access/${encodeURIComponent(row.id)}/sign-out`, {method: 'POST'});
      reload();
      return `${displayName(row)} was signed out of ${result.revoked} ${result.revoked === 1 ? 'session' : 'sessions'}.`;
    });
  };
  const reset = (row: AccessRow) => {
    if (!window.confirm(`Email ${row.email} a password-reset link?`)) return;
    void run(`reset:${row.id}`, async () => {
      await api(`staff-center/access/${encodeURIComponent(row.id)}/password-reset`, {method: 'POST'});
      return `A password-reset link was sent to ${row.email}.`;
    });
  };

  const chips: Array<{key: typeof filter; label: string}> = [
    {key: 'all', label: `All ${all.length}`},
    {key: 'online', label: `Signed in ${counts.online}`},
    {key: 'nomfa', label: `Without MFA ${counts.nomfa}`},
    {key: 'suspended', label: `Suspended ${counts.suspended}`},
  ];

  return (
    <section className={`${panel} flex min-w-0 flex-col`}>
      <Header
        title="Access Control"
        detail={<>Suspend or restore staff, end their sessions, or send a password reset. {requireMfa ? <strong className="text-amber-200">Staff without MFA are currently blocked from the staff console.</strong> : null}</>}>
        <div role="radiogroup" aria-label="Filter" className="inline-flex flex-wrap rounded-lg border border-[#1b3b59] p-0.5">
          {chips.map(chip => <button key={chip.key} type="button" role="radio" aria-checked={filter === chip.key} onClick={() => setFilter(chip.key)} className={`rounded-md px-2 py-0.5 text-xs! font-semibold! ${filter === chip.key ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{chip.label}</button>)}
        </div>
        <button type="button" onClick={reload} disabled={loading} aria-label="Refresh access" className={ghost}><RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
      </Header>
      <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
      {data && !data.passwordResetAvailable ? (
        <p className="mx-3 mt-1 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-100">Password-reset email is not configured on this server, so reset links cannot be sent. Signing out and suspending still work.
          {data.passwordResetMissing?.length ? <> Still needed in <code className="font-mono">apps/api/.env</code>: {data.passwordResetMissing.map((name, index) => <span key={name}>{index ? ', ' : ''}<code className="font-mono font-semibold">{name}</code></span>)}, then restart the API.</> : ' Check the sender address and URL settings, then restart the API.'}</p>
      ) : null}
      {error ? <ErrorLine message={error} onRetry={reload} /> : null}
      <div className="mt-1 min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <caption className="sr-only">Staff access</caption>
          <thead className="sticky top-0 bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400">
            <tr>{['Staff', 'Role', 'Status', 'MFA', 'Active sessions', 'Last active'].map(heading => <th key={heading} scope="col" className={th}>{heading}</th>)}<th scope="col" className={`${th} text-right`}>Actions</th></tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {shown.map(row => {
              const self = same(row.email, ctx.selfEmail);
              const gated = adminGate && !isSuper(ctx.role) && (row.role === 'ADMIN' || row.role === 'SUPER_ADMIN');
              const why = self ? 'You cannot do this to your own account.' : gated ? 'Only a Super Admin can act on an Administrator.' : undefined;
              const blocked = self || gated;
              return (
                <tr key={row.id} className="hover:bg-white/[.03]">
                  <td className={`${td} max-w-[15rem]`}><Person user={row} /></td>
                  <td className={td}><RoleBadge role={row.role} /></td>
                  <td className={td}>{row.suspended ? <Pill tone="red">Suspended</Pill> : <Pill tone="green">Active</Pill>}</td>
                  <td className={td}>{row.mfa ? <Pill tone="green"><ShieldCheck aria-hidden="true" className="h-3 w-3" /> On</Pill> : <Pill tone={requireMfa && row.role === 'STAFF' ? 'red' : 'amber'}>Off</Pill>}</td>
                  <td className={`${td} tabular-nums`}>{row.activeSessions}</td>
                  <td className={`${td} text-slate-300`}>{relativeTime(row.lastActive, ctx.now || Date.now())}</td>
                  <td className={`${td}`}>
                    <span className="flex justify-end gap-1" title={why}>
                      <button type="button" onClick={() => signOut(row)} disabled={blocked || row.activeSessions === 0 || busy !== null} className={ghost}><LogOut aria-hidden="true" className="h-3.5 w-3.5" /> Sign out</button>
                      <button type="button" onClick={() => reset(row)} disabled={blocked || row.suspended || !data?.passwordResetAvailable || busy !== null} title={!data?.passwordResetAvailable ? 'Password-reset email is not configured' : row.suspended ? 'Restore the account first' : undefined} className={ghost}><KeyRound aria-hidden="true" className="h-3.5 w-3.5" /> Reset password</button>
                      {row.suspended ? (
                        <button type="button" onClick={() => suspend(row)} disabled={blocked || busy !== null} className={ghost}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" /> Restore</button>
                      ) : (
                        <button type="button" onClick={() => suspend(row)} disabled={blocked || busy !== null} className={danger}><Ban aria-hidden="true" className="h-3.5 w-3.5" /> Suspend</button>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 ? <Empty>{loading ? 'Loading access…' : 'Nobody matches this filter.'}</Empty> : null}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- ID Cards

type Card = IdCardData;
type Verify =
  | {found: false; serial?: string; forged?: boolean}
  | {found: true; valid: boolean; account: {active: boolean; reason: string | null}; card: Card & {photo?: string | null}};

const date = (iso: string) => new Date(iso).toLocaleDateString('en-US', {year: 'numeric', month: 'short', day: 'numeric'});
const STATUS_TONE: Record<Card['status'], 'green' | 'red' | 'slate' | 'amber'> = {ACTIVE: 'green', REVOKED: 'red', SUPERSEDED: 'slate', EXPIRED: 'amber'};
const SERIAL = /^ISC-[A-Z2-9]{5}-[A-Z2-9]{5}$/;

/** Administrators manage every card; in the staff workspace a person sees only their own card. */
export function IdCardsTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  return ctx.readOnly ? <MyIdCard /> : <ManageIdCards ctx={ctx} />;
}

/** The signed-in person's own staff ID card: view both sides and print it. Nothing else is reachable from here. */
function MyIdCard(): React.JSX.Element {
  const {data, error, loading, reload} = useResource<{card: Card | null; photo: string | null}>('my-staff-card');
  const [side, setSide] = useState<'both' | 'front' | 'back'>('both');
  const [printing, setPrinting] = useState(false);
  const card = data?.card ?? null;
  const why = card && card.status !== 'ACTIVE'
    ? card.status === 'REVOKED' ? 'Your card has been revoked and no longer verifies.'
      : card.status === 'SUPERSEDED' ? 'This card was replaced by a newer one.'
      : 'Your card has expired.'
    : null;
  return (
    <section className={`${panel} flex min-w-0 flex-col p-3`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold">My staff ID card</h2>
          <p className="text-xs text-slate-400">Your own credential only. Cards are issued, replaced and revoked by administrators.</p>
        </div>
        {card ? (
          <span className="flex items-center gap-2">
            <span role="radiogroup" aria-label="Side" className="inline-flex rounded-lg border border-[#1b3b59] p-0.5">
              {(['both', 'front', 'back'] as const).map(value => <button key={value} type="button" role="radio" aria-checked={side === value} onClick={() => setSide(value)} className={`rounded-md px-2 py-0.5 text-xs! font-semibold! capitalize ${side === value ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{value}</button>)}
            </span>
            <button type="button" onClick={() => setPrinting(true)} disabled={card.status !== 'ACTIVE'} title={card.status !== 'ACTIVE' ? 'Only an active card can be printed' : 'Print front and back, one card per page'} className={ghost}><Printer aria-hidden="true" className="h-3.5 w-3.5" /> Print</button>
          </span>
        ) : null}
      </div>
      {error ? <ErrorLine message={error} onRetry={reload} /> : null}
      {card ? (
        <>
          <div className={`grid gap-3 ${side === 'both' ? 'lg:grid-cols-2' : ''}`}>
            {side !== 'back' ? <div className="mx-auto w-full max-w-[30rem]"><IdCardFront card={card} photo={data?.photo ?? null} /></div> : null}
            {side !== 'front' ? <div className="mx-auto w-full max-w-[30rem]"><IdCardBack card={card} /></div> : null}
          </div>
          {why ? <p className="mt-2 text-center text-xs text-amber-200">{why} Ask an administrator for a new card.</p> : null}
          <ul className="mx-auto mt-3 max-w-2xl space-y-1 text-xs text-slate-300">
            <li className="flex gap-2"><ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />Display your card while on duty. It identifies you; it never signs you in or opens anything.</li>
            <li className="flex gap-2"><TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />Lost it, or think it is being misused? Tell an administrator at once so it can be revoked.</li>
          </ul>
        </>
      ) : (
        <Empty>{loading ? 'Loading your card…' : error ? '' : 'No staff ID card has been issued to you yet. Ask an administrator to issue one.'}</Empty>
      )}
      {printing && card ? <PrintCard card={card} photo={data?.photo ?? null} onDone={() => setPrinting(false)} /> : null}
    </section>
  );
}

function ManageIdCards({ctx}: {ctx: TabContext}): React.JSX.Element {
  const {data, error, loading, reload} = useResource<{cards: Card[]}>('staff-center/id-cards');
  const settings = useResource<SettingsResponse>('staff-center/settings');
  const {busy, flash, setFlash, run} = useActions();
  const [person, setPerson] = useState('');
  const [upload, setUpload] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState<'ACTIVE' | 'all'>('ACTIVE');
  const [side, setSide] = useState<'both' | 'front' | 'back'>('both');
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
  const [printing, setPrinting] = useState<Card | null>(null);
  const [serial, setSerial] = useState('');
  const [verify, setVerify] = useState<Verify | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const staff = useMemo(() => staffOf(ctx.directory?.users ?? []).filter(user => !user.suspended), [ctx.directory]);
  const cards = useMemo(() => data?.cards ?? [], [data]);
  const shown = status === 'all' ? cards : cards.filter(card => card.status === 'ACTIVE');
  const preview = cards.find(card => card.id === selected) ?? shown[0] ?? null;
  const activeFor = (userId: string) => cards.find(card => card.userId === userId && card.status === 'ACTIVE');
  const chosen = staff.find(user => user.id === person) ?? null;

  // Card photos are fetched one card at a time (lists leave them out) and kept for the session.
  const previewId = preview?.hasPhoto ? preview.id : null;
  useEffect(() => {
    if (!previewId || previewId in photos) return;
    let live = true;
    api<{photo: string | null}>(`staff-center/id-cards/${encodeURIComponent(previewId)}/photo`)
      .then(result => { if (live) setPhotos(current => ({...current, [previewId]: result.photo})); })
      .catch(() => { if (live) setPhotos(current => ({...current, [previewId]: null})); });
    return () => { live = false; };
  }, [previewId, photos]);

  const runVerify = useCallback((value: string) => {
    setVerify(null);
    setVerifyError(null);
    const query = SERIAL.test(value.trim().toUpperCase()) ? `serial=${encodeURIComponent(value.trim().toUpperCase())}` : `token=${encodeURIComponent(value.trim())}`;
    void api<Verify>(`staff-center/id-cards/verify?${query}`).then(setVerify).catch((reason: Error) => setVerifyError(reason.message));
  }, []);
  // Arriving from a scanned QR code (?verify=<signed token>, or a serial): check it straight away.
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('verify')?.trim();
    if (!value) return;
    if (SERIAL.test(value.toUpperCase())) setSerial(value.toUpperCase());
    runVerify(value);
  }, [runVerify]);

  const choosePhoto = async (file: File | undefined) => {
    if (!file) return;
    try { setUpload(await photoFromFile(file)); } catch (reason) { setFlash({tone: 'error', text: reason instanceof Error ? reason.message : 'The image could not be used.'}); }
  };

  const issue = (event: FormEvent) => {
    event.preventDefault();
    if (!person) return;
    const existing = activeFor(person);
    if (existing && !window.confirm(`${existing.name} already has an active card (${existing.serial}). Issue a new one? The old card stops being valid.`)) return;
    void run('issue', async () => {
      const result = await api<{card: Card}>('staff-center/id-cards', {method: 'POST', body: upload ? {userId: person, photo: upload} : {userId: person}});
      if (upload) setPhotos(current => ({...current, [result.card.id]: upload}));
      setSelected(result.card.id);
      setPerson('');
      setUpload(null);
      setStatus('ACTIVE');
      reload();
      return `Card ${result.card.serial} issued to ${result.card.name || result.card.email}${result.card.hasPhoto ? '' : ' (no photo: initials are printed instead)'}.`;
    });
  };
  const revoke = (card: Card) => {
    if (!window.confirm(`Revoke card ${card.serial} for ${card.name}? It will fail verification from now on.`)) return;
    void run(`revoke:${card.id}`, async () => {
      await api(`staff-center/id-cards/${encodeURIComponent(card.id)}/revoke`, {method: 'POST'});
      reload();
      return `Card ${card.serial} revoked.`;
    });
  };
  const check = (event: FormEvent) => { event.preventDefault(); runVerify(serial); };
  const photoFor = (card: Card) => (card.hasPhoto ? photos[card.id] ?? null : null);
  const photoPending = (card: Card) => Boolean(card.hasPhoto) && !(card.id in photos);

  return (
    <div className="grid gap-2 xl:grid-cols-12 xl:gap-1.5">
      <section className={`${panel} flex min-w-0 flex-col xl:col-span-6`}>
        <Header title="Issued cards" detail={`${cards.filter(card => card.status === 'ACTIVE').length} active · new cards are valid for ${settings.data?.settings.idCardValidityDays ?? '…'} days`}>
          <div role="radiogroup" aria-label="Status" className="inline-flex rounded-lg border border-[#1b3b59] p-0.5">
            {(['ACTIVE', 'all'] as const).map(value => <button key={value} type="button" role="radio" aria-checked={status === value} onClick={() => setStatus(value)} className={`rounded-md px-2 py-0.5 text-xs! font-semibold! ${status === value ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{value === 'all' ? 'All' : 'Active'}</button>)}
          </div>
        </Header>
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        {ctx.readOnly ? null : (
          <form onSubmit={issue} className="mx-3 mt-1 rounded-lg border border-[#1b3b59] bg-[#091f36] p-2">
            <div className="flex flex-wrap gap-2">
              <label className="min-w-[13rem] flex-1">
                <span className="sr-only">Staff member</span>
                <select value={person} onChange={event => setPerson(event.target.value)} className={`${field} w-full`}>
                  <option value="">Choose a staff member…</option>
                  {staff.map(user => <option key={user.id} value={user.id}>{displayName(user)}{activeFor(user.id) ? ' (has a card)' : ''}</option>)}
                </select>
              </label>
              <button type="submit" disabled={!person || busy === 'issue'} className={primary}><IdCard aria-hidden="true" className="h-3.5 w-3.5" /> Issue card</button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
              {upload ? (
                // eslint-disable-next-line @next/next/no-img-element -- local preview of the chosen photo
                <img src={upload} alt="Chosen card photo" className="h-12 w-10 rounded-md border border-violet-400/50 object-cover" />
              ) : (
                <span aria-hidden="true" className="grid h-12 w-10 place-items-center rounded-md border border-dashed border-[#1b3b59] text-slate-500"><Camera className="h-4 w-4" /></span>
              )}
              <span className="flex-1">{upload ? 'This photo will be printed on the card.' : chosen ? 'Uses their profile photo if they have one, otherwise their initials. Or upload a photo:' : 'Photo: their profile photo is used if they have one, or upload one.'}</span>
              <label className={`${ghost} cursor-pointer`}>
                <Upload aria-hidden="true" className="h-3.5 w-3.5" /> {upload ? 'Change' : 'Upload photo'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={event => { void choosePhoto(event.target.files?.[0]); event.target.value = ''; }} />
              </label>
              {upload ? <button type="button" onClick={() => setUpload(null)} className={ghost}><X aria-hidden="true" className="h-3.5 w-3.5" /> Remove</button> : null}
            </div>
          </form>
        )}
        {error ? <ErrorLine message={error} onRetry={reload} /> : null}
        <div className="mt-1 min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[600px] text-left text-sm">
            <caption className="sr-only">Staff ID cards</caption>
            <thead className="sticky top-0 bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400">
              <tr>{['Staff', 'Serial', 'Valid until', 'Status'].map(heading => <th key={heading} scope="col" className={th}>{heading}</th>)}<th scope="col" className={`${th} text-right`}>Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {shown.map(card => (
                <tr key={card.id} onClick={() => setSelected(card.id)} aria-selected={preview?.id === card.id} className={`cursor-pointer ${preview?.id === card.id ? 'bg-violet-500/10' : 'hover:bg-white/[.03]'}`}>
                  <td className={`${td} max-w-[13rem]`}><Person user={card} /></td>
                  <td className={`${td} whitespace-nowrap font-mono text-xs`}>{card.serial}</td>
                  <td className={`${td} whitespace-nowrap text-slate-300`}>{date(card.expiresAt)}</td>
                  <td className={td}><Pill tone={STATUS_TONE[card.status]}>{card.status === 'SUPERSEDED' ? 'replaced' : card.status.toLowerCase()}</Pill></td>
                  <td className={td}>
                    <span className="flex justify-end gap-1">
                      <button type="button" onClick={event => { event.stopPropagation(); setSelected(card.id); setPrinting(card); }} disabled={card.status !== 'ACTIVE' || photoPending(card)} aria-label={`Print card ${card.serial}`} title="Print front and back" className={ghost}><Printer aria-hidden="true" className="h-3.5 w-3.5" /></button>
                      {ctx.readOnly ? null : <button type="button" onClick={event => { event.stopPropagation(); revoke(card); }} disabled={card.status !== 'ACTIVE' || busy !== null} className={danger}>Revoke</button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 ? <Empty>{loading ? 'Loading cards…' : status === 'ACTIVE' ? 'No active cards. Issue one above.' : 'No cards have been issued yet.'}</Empty> : null}
        </div>
      </section>

      <div className="flex min-w-0 flex-col gap-2 xl:col-span-6 xl:gap-1.5">
        <section className={`${panel} p-3`}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold">Card preview {preview ? <span className="font-normal text-slate-400">· {preview.name}</span> : null}</h2>
            <span className="flex items-center gap-2">
              <span role="radiogroup" aria-label="Side" className="inline-flex rounded-lg border border-[#1b3b59] p-0.5">
                {(['both', 'front', 'back'] as const).map(value => <button key={value} type="button" role="radio" aria-checked={side === value} onClick={() => setSide(value)} className={`rounded-md px-2 py-0.5 text-xs! font-semibold! capitalize ${side === value ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{value}</button>)}
              </span>
              {preview ? <button type="button" onClick={() => setPrinting(preview)} disabled={preview.status !== 'ACTIVE' || photoPending(preview)} title={preview.status !== 'ACTIVE' ? 'Only active cards can be printed' : 'Print front and back, one card per page'} className={ghost}><Printer aria-hidden="true" className="h-3.5 w-3.5" /> Print</button> : null}
            </span>
          </div>
          {preview ? (
            <div className={`grid gap-3 ${side === 'both' ? '2xl:grid-cols-2' : ''}`}>
              {side !== 'back' ? <div className="mx-auto w-full max-w-[26rem]"><IdCardFront card={preview} photo={photoFor(preview)} /></div> : null}
              {side !== 'front' ? <div className="mx-auto w-full max-w-[26rem]"><IdCardBack card={preview} /></div> : null}
            </div>
          ) : <Empty>Issue or select a card to preview it.</Empty>}
          {preview && preview.status !== 'ACTIVE' ? <p className="mt-2 text-center text-xs text-amber-200">This card is {preview.status === 'SUPERSEDED' ? 'replaced by a newer card' : preview.status.toLowerCase()} and fails verification.</p> : null}
        </section>
        <section className={`${panel} p-3`}>
          <h2 className="text-sm font-bold">Verify a card</h2>
          <p className="text-xs text-slate-400">Scan the QR code on the back of a card, or type or scan its barcode serial. The answer is live: the card&apos;s status and whether its holder is still active staff.</p>
          <form onSubmit={check} className="mt-2 flex gap-2">
            <label className="flex-1"><span className="sr-only">Card serial</span><input value={serial} onChange={event => setSerial(event.target.value.toUpperCase())} placeholder="ISC-XXXXX-XXXXX" maxLength={15} className={`${field} w-full font-mono uppercase`} /></label>
            <button type="submit" disabled={serial.trim().length < 15} className={primary}><Search aria-hidden="true" className="h-3.5 w-3.5" /> Verify</button>
          </form>
          <div aria-live="polite" className="mt-2 text-sm">
            {verifyError ? <p className="text-rose-200">{verifyError}</p> : null}
            {verify ? (
              verify.found === false ? (
                <p className="flex items-center gap-2 text-rose-200"><CircleX aria-hidden="true" className="h-4 w-4" /> {verify.forged ? 'This QR code was not signed by iSaveCloud, or has been altered. Treat the card as fake.' : `No card with serial ${verify.serial} was ever issued. Treat it as fake.`}</p>
              ) : (
                <div className={`flex items-center gap-3 rounded-lg border p-2 ${verify.valid ? 'border-emerald-400/40 bg-emerald-500/10' : 'border-amber-400/40 bg-amber-500/10'}`}>
                  {verify.card.photo
                    // eslint-disable-next-line @next/next/no-img-element -- photo stored with the card, for comparing faces
                    ? <img src={verify.card.photo} alt={`Card photo of ${verify.card.name}`} className="h-16 w-14 shrink-0 rounded-md object-cover" />
                    : <span aria-hidden="true" className="grid h-16 w-14 shrink-0 place-items-center rounded-md bg-violet-900 text-sm font-bold">{(verify.card.name || '?').split(/\s+/).map(part => part[0]).slice(0, 2).join('')}</span>}
                  <div className="min-w-0">
                    <p className={`flex items-center gap-1.5 font-semibold ${verify.valid ? 'text-emerald-200' : 'text-amber-200'}`}>
                      {verify.valid ? <CircleCheck aria-hidden="true" className="h-4 w-4" /> : <TriangleAlert aria-hidden="true" className="h-4 w-4" />}
                      {verify.valid ? 'Valid credential' : verify.card.status !== 'ACTIVE' ? `Not valid: ${verify.card.status === 'SUPERSEDED' ? 'replaced by a newer card' : verify.card.status.toLowerCase()}` : `Not valid: ${verify.account.reason ?? 'the holder is not active staff.'}`}
                    </p>
                    <p className="truncate text-xs text-slate-200">{verify.card.name} · {ROLE_META[verify.card.role as StaffRole]?.label.replace(/s$/, '') ?? verify.card.role}{verify.card.team ? ` · ${verify.card.team}` : ''}</p>
                    <p className="text-xs text-slate-400">Issued {date(verify.card.issuedAt)} by {verify.card.issuedBy} · valid until {date(verify.card.expiresAt)}</p>
                  </div>
                </div>
              )
            ) : null}
          </div>
        </section>
        <section className={`${panel} p-3`}>
          <h2 className="text-sm font-bold">How these credentials are protected</h2>
          <ul className="mt-1.5 space-y-1 text-xs text-slate-300">
            {[
              'Each QR code carries a token signed by the iSaveCloud server. An altered or home-made code fails the check.',
              'Every check reads live status: a card fails as soon as it is revoked or replaced, or its holder is suspended or leaves staff.',
              'Removing someone’s staff role revokes their card automatically. Revoke a lost card here at any time.',
              'The barcode is a real Code 128 encoding of the serial, readable by any scanner and checked the same way.',
              'Neither code signs anyone in or opens anything. Checking needs a signed-in staff account, and every check is audited.',
            ].map(text => <li key={text} className="flex gap-2"><ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />{text}</li>)}
            <li className="flex gap-2 text-slate-400"><CircleX aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />NFC digital credentials are not supported yet.</li>
          </ul>
        </section>
      </div>
      {printing ? <PrintCard card={printing} photo={photoFor(printing)} onDone={() => setPrinting(null)} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------- Settings

export function SettingsTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  const {data, error, loading, reload} = useResource<SettingsResponse>('staff-center/settings');
  const {busy, flash, setFlash, run} = useActions();
  const [draft, setDraft] = useState<Settings | null>(null);
  useEffect(() => { if (data) setDraft(data.settings); }, [data]);
  const changes = useMemo(() => {
    if (!data || !draft) return {};
    return Object.fromEntries(Object.entries(draft).filter(([key, value]) => data.settings[key as keyof Settings] !== value));
  }, [data, draft]);
  const dirty = Object.keys(changes).length > 0;
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setDraft(current => (current ? {...current, [key]: value} : current));
  const disabled = ctx.readOnly || busy !== null;
  const badHours = (value: number, min: number, max: number) => !Number.isInteger(value) || value < min || value > max;
  const invalid = draft ? (badHours(draft.firstResponseTargetHours, 1, 72) || badHours(draft.resolutionTargetHours, 1, 720)
    || badHours(draft.lookupAlertPerHour ?? 10, 2, 200) || badHours(draft.workHoursStart ?? 7, 0, 24) || badHours(draft.workHoursEnd ?? 20, 0, 24)
    || (draft.workHoursStart ?? 7) >= (draft.workHoursEnd ?? 20)) : true;
  const zones = useMemo(() => {
    const supported = (Intl as unknown as {supportedValuesOf?: (key: string) => string[]}).supportedValuesOf?.('timeZone') ?? [];
    return ['UTC', ...supported.filter(zone => zone !== 'UTC')];
  }, []);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || invalid) return;
    if ((changes as Partial<Settings>).requireStaffMfa === true && !window.confirm('Require MFA for staff?\n\nStaff accounts without MFA will be refused by the staff console until they turn MFA on.')) return;
    void run('save', async () => {
      await api('staff-center/settings', {method: 'PUT', body: {changes}});
      reload();
      return 'Staff settings saved.';
    });
  };

  const Row = ({title, detail, children}: {title: string; detail: string; children: React.ReactNode}) => (
    <div className="grid gap-2 border-b border-white/5 px-3 py-2.5 last:border-0 sm:grid-cols-[1fr_auto] sm:items-center">
      <div><p className="text-sm font-semibold">{title}</p><p className="text-xs text-slate-400">{detail}</p></div>
      <div className="sm:justify-self-end">{children}</div>
    </div>
  );

  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data || !draft) return <section className={`${panel} grid h-40 place-items-center text-sm text-slate-400`}>{loading ? 'Loading settings…' : ''}</section>;

  return (
    <form onSubmit={save} className="grid gap-2 xl:grid-cols-12 xl:gap-1.5">
      <section className={`${panel} min-w-0 xl:col-span-8`}>
        <Header title="Staff settings" detail={ctx.readOnly ? 'Read-only: settings are changed by administrators.' : 'Changes apply immediately after saving and are written to the audit log.'}>
          {ctx.readOnly ? null : (
            <>
              <button type="button" onClick={() => setDraft(data.settings)} disabled={!dirty || busy !== null} className={ghost}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" /> Discard</button>
              <button type="submit" disabled={!dirty || invalid || busy !== null} className={primary}><Save aria-hidden="true" className="h-3.5 w-3.5" /> Save changes</button>
            </>
          )}
        </Header>
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        <h3 className="px-3 pt-2 text-[11px] font-bold uppercase tracking-wide text-violet-300">Onboarding</h3>
        <Row title="Invitation link expiry" detail="How long a new staff invitation can be accepted.">
          <select value={draft.inviteExpiryHours} disabled={disabled} onChange={event => set('inviteExpiryHours', Number(event.target.value))} className={field} aria-label="Invitation link expiry">
            {data.options.inviteExpiryHours.map(value => <option key={value} value={value}>{value < 168 ? `${value} hours` : '7 days'}</option>)}
          </select>
        </Row>
        <Row title="Default role for invitations" detail="Pre-selected when inviting someone. Administrator invitations still need a Super Admin when that rule is on.">
          <select value={draft.defaultInviteRole} disabled={disabled} onChange={event => set('defaultInviteRole', event.target.value as Settings['defaultInviteRole'])} className={field} aria-label="Default role for invitations">
            {data.options.defaultInviteRole.map(value => <option key={value} value={value}>{value === 'ADMIN' ? 'Administrator' : 'Support Staff'}</option>)}
          </select>
        </Row>
        <h3 className="px-3 pt-2 text-[11px] font-bold uppercase tracking-wide text-violet-300">Security</h3>
        <Row title="Require MFA for staff" detail="When on, Support Staff without MFA are refused by the staff console until they enable it. Administrators are not affected.">
          <button type="button" role="switch" aria-checked={draft.requireStaffMfa} aria-label="Require MFA for staff" disabled={disabled} onClick={() => set('requireStaffMfa', !draft.requireStaffMfa)} className={`relative h-6 w-11 rounded-full transition-colors disabled:opacity-60 ${draft.requireStaffMfa ? 'bg-violet-600' : 'bg-slate-600'}`}>
            <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-[left] ${draft.requireStaffMfa ? 'left-[22px]' : 'left-0.5'}`} />
          </button>
        </Row>
        <h3 className="px-3 pt-2 text-[11px] font-bold uppercase tracking-wide text-violet-300">Performance targets</h3>
        <Row title="First-response target" detail="Hours from a ticket being opened to the first staff reply (1–72). Used by the Performance tab.">
          <label className="inline-flex items-center gap-1.5 text-sm"><input type="number" min={1} max={72} step={1} value={draft.firstResponseTargetHours} disabled={disabled} onChange={event => set('firstResponseTargetHours', Number(event.target.value))} className={`${field} w-20 text-right`} aria-label="First-response target in hours" /> hours</label>
        </Row>
        <Row title="Resolution target" detail="Hours from a ticket being opened to it being resolved (1–720).">
          <label className="inline-flex items-center gap-1.5 text-sm"><input type="number" min={1} max={720} step={1} value={draft.resolutionTargetHours} disabled={disabled} onChange={event => set('resolutionTargetHours', Number(event.target.value))} className={`${field} w-20 text-right`} aria-label="Resolution target in hours" /> hours</label>
        </Row>
        <h3 className="px-3 pt-2 text-[11px] font-bold uppercase tracking-wide text-violet-300">ID cards</h3>
        <Row title="Card validity" detail="How long a newly issued staff ID card stays valid. Cards already issued keep their date.">
          <select value={draft.idCardValidityDays} disabled={disabled} onChange={event => set('idCardValidityDays', Number(event.target.value))} className={field} aria-label="Card validity">
            {data.options.idCardValidityDays.map(value => <option key={value} value={value}>{value % 365 === 0 ? `${value / 365} year${value === 365 ? '' : 's'}` : `${value} days`}</option>)}
          </select>
        </Row>
        <h3 className="px-3 pt-2 text-[11px] font-bold uppercase tracking-wide text-violet-300">Work distribution</h3>
        <Row title="Automatic ticket assignment" detail="Every minute, unassigned open tickets go to Support Staff who are Available and signed in. Off leaves assignment to people.">
          <select value={draft.autoAssign ?? 'off'} disabled={disabled} onChange={event => set('autoAssign', event.target.value as Settings['autoAssign'])} className={field} aria-label="Automatic ticket assignment">
            <option value="off">Off</option>
            <option value="round_robin">Round robin</option>
            <option value="least_busy">Least busy</option>
          </select>
        </Row>
        <h3 className="px-3 pt-2 text-[11px] font-bold uppercase tracking-wide text-violet-300">Access reviews</h3>
        <Row title="Review period" detail="How often a Super Admin must re-confirm each staff member's department permissions.">
          <select value={draft.accessReviewDays ?? 90} disabled={disabled} onChange={event => set('accessReviewDays', Number(event.target.value))} className={field} aria-label="Access review period">
            {[30, 60, 90, 180].map(value => <option key={value} value={value}>Every {value} days</option>)}
          </select>
        </Row>
        <Row title="Remove unconfirmed permissions" detail="When on, permissions not re-confirmed within 14 days after the review is due are removed automatically.">
          <button type="button" role="switch" aria-checked={draft.accessReviewAutoRemove ?? true} aria-label="Remove unconfirmed permissions" disabled={disabled} onClick={() => set('accessReviewAutoRemove', !(draft.accessReviewAutoRemove ?? true))} className={`relative h-6 w-11 rounded-full transition-colors disabled:opacity-60 ${draft.accessReviewAutoRemove ?? true ? 'bg-violet-600' : 'bg-slate-600'}`}>
            <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-[left] ${draft.accessReviewAutoRemove ?? true ? 'left-[22px]' : 'left-0.5'}`} />
          </button>
        </Row>
        <h3 className="px-3 pt-2 text-[11px] font-bold uppercase tracking-wide text-violet-300">Activity alerts</h3>
        <Row title="Customer lookups per hour" detail="One person verifying this many customers within an hour raises an alert (2–200).">
          <input type="number" min={2} max={200} step={1} value={draft.lookupAlertPerHour ?? 10} disabled={disabled} onChange={event => set('lookupAlertPerHour', Number(event.target.value))} className={`${field} w-20 text-right`} aria-label="Customer lookups per hour before an alert" />
        </Row>
        <Row title="Working hours" detail="Staff activity outside these hours raises an alert.">
          <span className="flex flex-wrap items-center gap-1.5 text-sm">
            <input type="number" min={0} max={23} step={1} value={draft.workHoursStart ?? 7} disabled={disabled} onChange={event => set('workHoursStart', Number(event.target.value))} className={`${field} w-16 text-right`} aria-label="Working hours start" />
            to
            <input type="number" min={1} max={24} step={1} value={draft.workHoursEnd ?? 20} disabled={disabled} onChange={event => set('workHoursEnd', Number(event.target.value))} className={`${field} w-16 text-right`} aria-label="Working hours end" />
            <select value={draft.workTimezone ?? 'UTC'} disabled={disabled} onChange={event => set('workTimezone', event.target.value)} className={`${field} max-w-44`} aria-label="Working hours time zone">
              {(zones.includes(draft.workTimezone ?? 'UTC') ? zones : [draft.workTimezone, ...zones]).map(zone => <option key={zone} value={zone}>{zone}</option>)}
            </select>
          </span>
        </Row>
        {invalid ? <p role="alert" className="px-3 pb-2 text-xs text-rose-200">Enter whole numbers within the allowed ranges; working hours must start before they end.</p> : null}
      </section>
      <section className={`${panel} min-w-0 p-3 xl:col-span-4`}>
        <h2 className="text-sm font-bold">Fixed policy</h2>
        <p className="text-xs text-slate-400">Set for the whole server; shown here so the rules are clear.</p>
        <ul className="mt-2 space-y-2 text-sm">
          <li className="flex gap-2">{data.policy.adminChangesNeedSuperAdmin ? <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" /> : <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />}<span>{data.policy.adminChangesNeedSuperAdmin ? 'Only a Super Admin can grant Administrator access, invite Administrators, or change an Administrator account.' : 'Administrators can grant Administrator access and change other Administrators.'}</span></li>
          <li className="flex gap-2"><ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" /><span>Department permissions can only be changed by a Super Admin who has confirmed MFA in the last 5 minutes.</span></li>
          <li className="flex gap-2"><ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" /><span>Changing a role or suspending an account signs that person out everywhere.</span></li>
        </ul>
      </section>
    </form>
  );
}
