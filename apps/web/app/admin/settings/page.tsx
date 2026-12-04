'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ChevronRight, Cloud, Database, HardDrive, Info, Rocket, TriangleAlert, Upload, Share2} from 'lucide-react';
import AdminShell, {initials} from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';
import s from './settings.module.css';

type Draft = {
  orgName: string;
  supportEmail: string;
  timezone: string;
  language: string;
  mfaRequirement: string;
  systemUpdates: boolean;
  securityAlerts: boolean;
  weeklyReports: boolean;
  backupDays: number;
  idleTimeoutMinutes: number;
  linkExpiryDays: number;
  deletedRetentionDays: number;
};
type Policies = {maintenance: boolean; uploadsEnabled: boolean; sharingEnabled: boolean; retentionDays: number};
type Pending = {
  id: string;
  ownerId: string;
  requestedBy: string;
  payload: {scope: 'session' | 'files' | 'storage'; changes: Record<string, unknown>; note: string};
  createdAt: string;
};
type Overview = {
  system: {
    general: {orgName: string; supportEmail: string; timezone: string; language: string};
    access: {mfaRequirement: string};
    notifications: {systemUpdates: boolean; securityAlerts: boolean; weeklyReports: boolean};
    retention: {backupDays: number};
  };
  policies: Policies;
  approved: {idleTimeoutMinutes: number; linkExpiryDays: number; deletedRetentionDays: number};
  status: {
    environment: string;
    release: string;
    database: {ok: boolean; responseMs: number};
    storage: {configured: boolean};
    backup: {status: string; at: string} | null;
  };
  changes: {id: string; actor: string; action: string; target: string; detail: {changes?: {setting: string; from: unknown; to: unknown}[]} | null; time: string}[];
  pending: Pending[];
  options: {timezones: {value: string; label: string}[]; languages: {value: string; label: string}[]};
};
type Tab = 'general' | 'access' | 'notifications' | 'retention' | 'maintenance' | 'flags';
type Dialog = {kind: 'review'; save: boolean} | {kind: 'switch'; key: keyof Pick<Policies, 'maintenance' | 'uploadsEnabled' | 'sharingEnabled'>; next: boolean} | null;

const TABS: [Tab, string][] = [
  ['general', 'General'],
  ['access', 'Access'],
  ['notifications', 'Notifications'],
  ['retention', 'Data & Retention'],
  ['maintenance', 'Maintenance'],
  ['flags', 'Feature Flags'],
];
// Each setting, where it is stored, and whether changing it needs a second administrator.
const LABELS: Record<keyof Draft, {label: string; approval?: 'session' | 'files' | 'storage'}> = {
  orgName: {label: 'Organization name'},
  supportEmail: {label: 'Support email'},
  timezone: {label: 'Time zone'},
  language: {label: 'Default language'},
  mfaRequirement: {label: 'Multi-factor authentication'},
  systemUpdates: {label: 'System updates and announcements'},
  securityAlerts: {label: 'Security alerts'},
  weeklyReports: {label: 'Weekly usage reports'},
  backupDays: {label: 'Backup retention'},
  idleTimeoutMinutes: {label: 'Session timeout', approval: 'session'},
  linkExpiryDays: {label: 'Share link expiry', approval: 'files'},
  deletedRetentionDays: {label: 'Deleted file retention', approval: 'storage'},
};
const IDLE = [5, 15, 30, 60, 120, 480];
const LINK_DAYS = [7, 14, 30, 60, 90];
const BACKUP_DAYS = [7, 14, 30, 60, 90, 365];
const DELETED_DAYS = [7, 14, 30, 60, 90];
const MFA_LABEL: Record<string, string> = {optional: 'Optional', admins: 'Required for administrators', all: 'Required for all users'};

const idleText = (minutes: number) => (minutes >= 60 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minutes`);
function valueText(key: keyof Draft, value: unknown, overview: Overview | null) {
  switch (key) {
    case 'idleTimeoutMinutes':
      return idleText(Number(value));
    case 'linkExpiryDays':
    case 'deletedRetentionDays':
    case 'backupDays':
      return `${value} days`;
    case 'mfaRequirement':
      return MFA_LABEL[String(value)] ?? String(value);
    case 'timezone':
      return overview?.options.timezones.find(zone => zone.value === value)?.label ?? String(value);
    case 'language':
      return overview?.options.languages.find(language => language.value === value)?.label ?? String(value);
    case 'systemUpdates':
    case 'securityAlerts':
    case 'weeklyReports':
      return value ? 'On' : 'Off';
    default:
      return String(value);
  }
}
function relative(value: string | null) {
  if (!value) return 'never';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  for (const [size, name] of [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ] as [number, string][]) {
    if (seconds >= size) {
      const n = Math.floor(seconds / size);
      return `${n} ${name}${n === 1 ? '' : 's'} ago`;
    }
  }
  return 'just now';
}
function toDraft(o: Overview): Draft {
  return {
    orgName: o.system.general.orgName,
    supportEmail: o.system.general.supportEmail,
    timezone: o.system.general.timezone,
    language: o.system.general.language,
    mfaRequirement: o.system.access.mfaRequirement,
    systemUpdates: o.system.notifications.systemUpdates,
    securityAlerts: o.system.notifications.securityAlerts,
    weeklyReports: o.system.notifications.weeklyReports,
    backupDays: o.system.retention.backupDays,
    idleTimeoutMinutes: o.approved.idleTimeoutMinutes,
    linkExpiryDays: o.approved.linkExpiryDays,
    deletedRetentionDays: o.approved.deletedRetentionDays,
  };
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fsettings');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || (response.status === 403 ? 'Administrator access is required.' : 'Unable to complete the operation.'));
  return result;
}
function changeSentence(item: Overview['changes'][number]) {
  if (item.action === 'System settings changed') {
    const names = (item.detail?.changes ?? []).map(change => change.setting.split('.')[1] ?? change.setting);
    const labelFor = (name: string) => LABELS[name as keyof Draft]?.label.toLowerCase() ?? name;
    return `updated ${names.length ? names.map(labelFor).join(', ') : 'system settings'}`;
  }
  if (item.action === 'Policies updated') return 'updated maintenance, uploads and sharing switches';
  if (item.action === 'Request approved') return 'approved a policy change';
  if (item.action === 'Request rejected') return 'rejected a policy change';
  return 'requested a policy change';
}

export default function SystemSettingsPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [me, setMe] = useState<{id: string; name: string} | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState<Tab>('general');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  const load = useCallback(
    async (resetDraft = true) => {
      setError('');
      try {
        const [overview, summary] = await Promise.all([api('settings-overview'), api('summary')]);
        setData(overview);
        if (resetDraft) setDraft(toDraft(overview));
        setMe({id: summary.user?.id || '', name: summary.user?.name || 'Administrator'});
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Unable to load settings.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDialog(null);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const saved = useMemo(() => (data ? toDraft(data) : null), [data]);
  const dirty = useMemo(() => {
    if (!draft || !saved) return [] as {key: keyof Draft; from: unknown; to: unknown}[];
    return (Object.keys(draft) as (keyof Draft)[])
      .filter(key => draft[key] !== saved[key])
      .map(key => ({key, from: saved[key], to: draft[key]}));
  }, [draft, saved]);
  const immediate = dirty.filter(item => !LABELS[item.key].approval);
  const approval = dirty.filter(item => LABELS[item.key].approval);
  const invalid = draft ? !draft.orgName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.supportEmail.trim()) : false;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => (current ? {...current, [key]: value} : current));
  const changedClass = (key: keyof Draft) => (draft && saved && draft[key] !== saved[key] ? s.changed : '');

  async function applyChanges(note: string) {
    if (!draft) return;
    setBusy(true);
    setFormError('');
    try {
      if (immediate.length) {
        const changes: Record<string, Record<string, unknown>> = {};
        const group = (key: keyof Draft) =>
          ['orgName', 'supportEmail', 'timezone', 'language'].includes(key)
            ? 'general'
            : key === 'mfaRequirement'
            ? 'access'
            : ['systemUpdates', 'securityAlerts', 'weeklyReports'].includes(key)
            ? 'notifications'
            : 'retention';
        immediate.forEach(item => {
          const g = group(item.key);
          changes[g] = {...(changes[g] ?? {}), [item.key]: item.key === 'orgName' || item.key === 'supportEmail' ? String(item.to).trim() : item.to};
        });
        await api('system-settings', 'PATCH', {changes});
      }
      for (const scope of ['session', 'files', 'storage'] as const) {
        const items = approval.filter(item => LABELS[item.key].approval === scope);
        if (!items.length) continue;
        await api('records', 'POST', {kind: 'policy_change', payload: {scope, changes: Object.fromEntries(items.map(item => [item.key, item.to])), note}});
      }
      setDialog(null);
      await load();
      notify(
        approval.length
          ? `${immediate.length ? `${immediate.length} setting${immediate.length === 1 ? '' : 's'} saved. ` : ''}${approval.length} change${approval.length === 1 ? '' : 's'} sent for approval by another administrator.`
          : `${immediate.length} setting${immediate.length === 1 ? '' : 's'} saved and recorded in the audit trail.`,
      );
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to save the changes.');
      await load(false);
    } finally {
      setBusy(false);
    }
  }

  async function applySwitch(key: keyof Pick<Policies, 'maintenance' | 'uploadsEnabled' | 'sharingEnabled'>, next: boolean) {
    if (!data) return;
    setBusy(true);
    try {
      await api('policies', 'PUT', {...data.policies, [key]: next});
      setDialog(null);
      await load(false);
      notify('Change applied and recorded in the audit trail.');
    } catch (e) {
      setDialog(null);
      notify(e instanceof Error ? e.message : 'Unable to apply the change.');
    } finally {
      setBusy(false);
    }
  }

  async function decide(record: Pending, decision: 'APPROVED' | 'REJECTED') {
    try {
      await api(`records/${encodeURIComponent(record.id)}/decision`, 'POST', {decision});
      await load();
      notify(decision === 'APPROVED' ? 'Change approved and applied. It appears in the audit trail.' : 'Change rejected.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to record the decision.');
    }
  }

  const SwitchControl = ({checked, label, onChange, danger}: {checked: boolean; label: string; onChange: () => void; danger?: boolean}) => (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`${s.switch} ${danger ? s.danger : ''}`} disabled={!data} onClick={onChange} />
  );

  const policies = data?.policies;
  const flags = [
    {key: 'uploadsEnabled' as const, name: 'New Uploads', text: 'Allow customers to upload files and backups.', icon: Upload, on: policies?.uploadsEnabled},
    {key: 'sharingEnabled' as const, name: 'New Sharing', text: 'Allow customers to create new share links.', icon: Share2, on: policies?.sharingEnabled},
  ];

  return (
    <AdminShell
      active="settings"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? 'Admin' : 'Verifying access'}
      alerts={data?.pending.length ?? 0}
      searchLabel="Search users, files, settings…"
      onBell={() => notify(data?.pending.length ? `${data.pending.length} settings change${data.pending.length === 1 ? ' is' : 's are'} awaiting approval.` : 'No new notifications.')}>
      <div className={u.page}>
        <div className={s.topbar}>
          <div className={u.heading} style={{marginBottom: 0}}>
            <div>
              <h1>System Settings</h1>
              <p>Configure organization-wide application behavior</p>
            </div>
          </div>
          <div style={{display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap'}}>
            {dirty.length ? (
              <div className={s.notice} role="status">
                <TriangleAlert size={20} />
                <span>
                  <b>You have unsaved changes</b>
                  <small>Review your changes before saving.</small>
                </span>
              </div>
            ) : null}
            <button className={u.btn} disabled={!dirty.length} onClick={() => { setFormError(''); setDialog({kind: 'review', save: false}); }}>
              Review Changes
            </button>
            <button className={`${u.btn} ${u.primary}`} disabled={!dirty.length || invalid} onClick={() => { setFormError(''); setDialog({kind: 'review', save: true}); }}>
              Save Changes
            </button>
          </div>
        </div>

        <div className={s.tabs} role="tablist">
          {TABS.map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} className={s.tab} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </div>

        {error ? (
          <div className={u.error} role="alert">
            {error}{' '}
            <button className={u.link} onClick={() => void load()}>
              Retry
            </button>
          </div>
        ) : null}

        <div className={s.layout}>
          <section className={`${u.card} ${s.panel}`} aria-label="Settings">
            {!draft ? <div className={u.empty}>{loading ? 'Loading settings…' : 'Settings are unavailable.'}</div> : null}

            {draft && tab === 'general' ? (
              <div className={s.group}>
                <h3>Organization</h3>
                <p>Basic information about your organization and global preferences.</p>
                <div className={s.fields}>
                  <label className={s.field}>
                    <span>Organization Name</span>
                    <input className={`${s.input} ${changedClass('orgName')}`} value={draft.orgName} maxLength={80} onChange={event => set('orgName', event.target.value)} />
                    <small>This name appears across the application.</small>
                  </label>
                  <label className={s.field}>
                    <span>Timezone</span>
                    <select className={`${s.input} ${changedClass('timezone')}`} value={draft.timezone} onChange={event => set('timezone', event.target.value)}>
                      {(data?.options.timezones ?? []).map(zone => (
                        <option key={zone.value} value={zone.value}>
                          {zone.label}
                        </option>
                      ))}
                    </select>
                    <small>Used for timestamps, reports, and scheduled tasks.</small>
                  </label>
                  <label className={s.field}>
                    <span>Support Email</span>
                    <input className={`${s.input} ${changedClass('supportEmail')}`} type="email" value={draft.supportEmail} maxLength={254} onChange={event => set('supportEmail', event.target.value)} />
                    <small>Users will contact this email for support. Shown in the mobile app.</small>
                  </label>
                  <label className={s.field}>
                    <span>Default Language</span>
                    <select className={`${s.input} ${changedClass('language')}`} value={draft.language} onChange={event => set('language', event.target.value)}>
                      {(data?.options.languages ?? []).map(language => (
                        <option key={language.value} value={language.value}>
                          {language.label}
                        </option>
                      ))}
                    </select>
                    <small>Default language for new users.</small>
                  </label>
                </div>
              </div>
            ) : null}

            {draft && (tab === 'general' || tab === 'access') ? (
              <div className={s.group}>
                <h3>Security &amp; Access</h3>
                <p>Configure session, password, and multi-factor authentication settings.</p>
                <div className={s.fields}>
                  <label className={s.field}>
                    <span>
                      Session Timeout <span className={`${s.tag} ${s.tagApproval}`}>Needs approval</span>
                    </span>
                    <select className={`${s.input} ${changedClass('idleTimeoutMinutes')}`} value={draft.idleTimeoutMinutes} onChange={event => set('idleTimeoutMinutes', Number(event.target.value))}>
                      {IDLE.map(minutes => (
                        <option key={minutes} value={minutes}>
                          {idleText(minutes)}
                        </option>
                      ))}
                    </select>
                    <small>Automatically sign out inactive users.</small>
                  </label>
                  <label className={s.field}>
                    <span>
                      Share Link Expiry <span className={`${s.tag} ${s.tagApproval}`}>Needs approval</span>
                    </span>
                    <select className={`${s.input} ${changedClass('linkExpiryDays')}`} value={draft.linkExpiryDays} onChange={event => set('linkExpiryDays', Number(event.target.value))}>
                      {LINK_DAYS.map(days => (
                        <option key={days} value={days}>
                          {days} days
                        </option>
                      ))}
                    </select>
                    <small>Default expiration for new shared links.</small>
                  </label>
                  <label className={s.field}>
                    <span>
                      Password Requirements <span className={s.tag}>Platform rule</span>
                    </span>
                    <input className={s.input} value="Strong (min 12 characters, mixed case, number, symbol)" readOnly />
                    <small>Enforced for every account by the platform. Not editable here.</small>
                  </label>
                  <label className={s.field}>
                    <span>Multi-Factor Authentication</span>
                    <select className={`${s.input} ${changedClass('mfaRequirement')}`} value={draft.mfaRequirement} onChange={event => set('mfaRequirement', event.target.value)}>
                      {Object.entries(MFA_LABEL).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <small>Recorded organization policy. Sign-in does not yet block accounts without MFA.</small>
                  </label>
                </div>
              </div>
            ) : null}

            {draft && (tab === 'general' || tab === 'retention') ? (
              <div className={s.group}>
                <h3>Data &amp; Retention</h3>
                <p>Configure data retention and backup settings.</p>
                <div className={s.fields}>
                  <label className={s.field}>
                    <span>Backup Retention</span>
                    <select className={`${s.input} ${changedClass('backupDays')}`} value={draft.backupDays} onChange={event => set('backupDays', Number(event.target.value))}>
                      {BACKUP_DAYS.map(days => (
                        <option key={days} value={days}>
                          {days} days
                        </option>
                      ))}
                    </select>
                    <small>How long to keep automated backups.</small>
                  </label>
                  <label className={s.field}>
                    <span>
                      Deleted File Retention <span className={`${s.tag} ${s.tagApproval}`}>Needs approval</span>
                    </span>
                    <select className={`${s.input} ${changedClass('deletedRetentionDays')}`} value={draft.deletedRetentionDays} onChange={event => set('deletedRetentionDays', Number(event.target.value))}>
                      {DELETED_DAYS.map(days => (
                        <option key={days} value={days}>
                          {days} days
                        </option>
                      ))}
                    </select>
                    <small>Files are permanently deleted after this period.</small>
                  </label>
                </div>
              </div>
            ) : null}

            {draft && (tab === 'general' || tab === 'notifications') ? (
              <div className={s.group}>
                <h3>Notifications</h3>
                <p>Choose which system notifications are sent to administrators.</p>
                <div className={s.checks}>
                  {(
                    [
                      ['systemUpdates', 'System updates and announcements', 'Receive notifications about new features and system updates.'],
                      ['securityAlerts', 'Security alerts', 'Get notified about suspicious activity and security events.'],
                      ['weeklyReports', 'Weekly usage reports', 'Receive a weekly summary of average usage and user activity.'],
                    ] as [keyof Draft, string, string][]
                  ).map(([key, title, text]) => (
                    <label key={key} className={s.check}>
                      <input type="checkbox" checked={Boolean(draft[key])} onChange={event => set(key, event.target.checked as never)} />
                      <span>
                        <b>{title}</b>
                        <small>{text}</small>
                      </span>
                    </label>
                  ))}
                </div>
                <p className={s.note}>Preferences are recorded now. Email delivery of these notifications is not connected yet.</p>
              </div>
            ) : null}

            {data && tab === 'maintenance' ? (
              <div className={s.group}>
                <h3>Maintenance</h3>
                <p>These switches take effect immediately for customers. Administrators and sign-in are never blocked.</p>
                {(
                  [
                    ['maintenance', 'Maintenance mode', 'Pauses every customer change. Customers can still view their data.', true],
                    ['uploadsEnabled', 'Allow new uploads', 'When off, new file uploads and backups are refused.', false],
                    ['sharingEnabled', 'Allow new sharing', 'When off, customers cannot create new share links.', false],
                  ] as [keyof Pick<Policies, 'maintenance' | 'uploadsEnabled' | 'sharingEnabled'>, string, string, boolean][]
                ).map(([key, title, text, danger]) => (
                  <div key={key} className={s.statusRow}>
                    <div className={s.switchRow}>
                      <SwitchControl checked={policies?.[key] ?? false} label={title} danger={danger} onChange={() => setDialog({kind: 'switch', key, next: !policies?.[key]})} />
                      <span>
                        <b>{title}</b>
                        <small>{text}</small>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {data && tab === 'flags' ? (
              <div className={s.group}>
                <h3>Feature Flags</h3>
                <p>Runtime switches the application checks on every request.</p>
                {flags.map(flag => {
                  const Icon = flag.icon;
                  return (
                    <div key={flag.key} className={s.statusRow}>
                      <div className={s.switchRow}>
                        <SwitchControl checked={flag.on ?? false} label={flag.name} onChange={() => setDialog({kind: 'switch', key: flag.key, next: !flag.on})} />
                        <span>
                          <b>
                            <Icon size={14} style={{verticalAlign: '-2px'}} /> {flag.name}
                          </b>
                          <small>{flag.text}</small>
                        </span>
                      </div>
                    </div>
                  );
                })}
                <p className={s.note}>Only flags the application actually enforces are listed.</p>
              </div>
            ) : null}

            {draft && tab === 'general' ? (
              <div className={s.callout}>
                <Info size={18} style={{flex: 'none', marginTop: 1}} />
                <span>
                  <b>What is enforced today.</b> Maintenance mode, the upload and sharing switches, and the support email shown in the mobile app take effect immediately. Other settings are recorded for the organization and apply as each feature adopts them. Settings marked “Needs approval” are sent to a second administrator.
                </span>
              </div>
            ) : null}
          </section>

          <aside className={s.rail} aria-label="Status, maintenance, flags and recent changes">
            <section id="system-status" className={`${u.card} ${s.panel}`} style={{scrollMarginTop: 16}} aria-label="System status">
              <div className={s.railHead}>
                <h3>System Status</h3>
                <span className={`${s.pill} ${data?.status.environment === 'Production' ? s.ok : s.warn}`}>{data?.status.environment ?? '—'}</span>
              </div>
              <div className={s.statusRow}>
                <b>
                  <Rocket size={15} style={{verticalAlign: '-3px'}} /> Application Release
                </b>
                <div>
                  v{data?.status.release ?? '—'}
                  <small>API version</small>
                </div>
              </div>
              <div className={s.statusRow}>
                <b>
                  <Database size={15} style={{verticalAlign: '-3px'}} /> Database
                </b>
                <div>
                  <span className={`${s.pill} ${data?.status.database.ok ? s.ok : s.bad}`}>{data ? (data.status.database.ok ? 'Healthy' : 'Unavailable') : '—'}</span>
                  <small>Response time: {data?.status.database.responseMs ?? '—'} ms</small>
                </div>
              </div>
              <div className={s.statusRow}>
                <b>
                  <HardDrive size={15} style={{verticalAlign: '-3px'}} /> Storage Services
                </b>
                <div>
                  <span className={`${s.pill} ${data?.status.storage.configured ? s.ok : s.neutral}`}>{data ? (data.status.storage.configured ? 'Configured' : 'Not configured') : '—'}</span>
                  <small>Object storage credentials {data?.status.storage.configured ? 'are set' : 'are missing'}</small>
                </div>
              </div>
              <div className={s.statusRow}>
                <b>
                  <Cloud size={15} style={{verticalAlign: '-3px'}} /> Last Backup
                </b>
                <div>
                  {data?.status.backup ? (
                    <>
                      <span className={`${s.pill} ${/complete/i.test(data.status.backup.status) ? s.ok : s.warn}`}>{data.status.backup.status.charAt(0) + data.status.backup.status.slice(1).toLowerCase()}</span>
                      <small>
                        {new Date(data.status.backup.at).toLocaleString()} ({relative(data.status.backup.at)})
                      </small>
                    </>
                  ) : (
                    <small>No backups recorded</small>
                  )}
                </div>
              </div>
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="Maintenance mode">
              <div className={s.railHead}>
                <h3>Maintenance Mode</h3>
              </div>
              <div className={s.switchRow}>
                <SwitchControl checked={policies?.maintenance ?? false} label="Enable maintenance mode" danger onChange={() => setDialog({kind: 'switch', key: 'maintenance', next: !policies?.maintenance})} />
                <span>
                  <b>Enable maintenance mode</b>
                  <small>Temporarily pause customer changes across the application.</small>
                </span>
              </div>
              <div className={s.callout} style={{marginTop: 12}}>
                <Info size={16} style={{flex: 'none', marginTop: 1}} />
                <span>When enabled, customers can still view their data but every change is refused with a maintenance message. Administrators and sign-in are not affected.</span>
              </div>
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="Feature flags">
              <div className={s.railHead}>
                <h3>Feature Flags</h3>
                <button className={u.btn} style={{height: 30}} onClick={() => setTab('flags')}>
                  Manage Flags
                </button>
              </div>
              {flags.map(flag => {
                const Icon = flag.icon;
                return (
                  <button key={flag.key} className={s.flagRow} onClick={() => setTab('flags')}>
                    <Icon size={18} color="#2a5db8" />
                    <span className={s.flagBody}>
                      <b>{flag.name}</b>
                      <small>{flag.text}</small>
                    </span>
                    <span className={`${s.pill} ${flag.on ? s.ok : s.bad}`}>{flag.on ? 'Enabled' : 'Disabled'}</span>
                    <ChevronRight size={15} />
                  </button>
                );
              })}
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="Recent changes">
              <div className={s.railHead}>
                <h3>Recent Changes</h3>
              </div>
              {(data?.pending ?? []).map(record => (
                <div key={record.id} className={s.pendingBox}>
                  <b>Awaiting approval</b>
                  <small>
                    {record.requestedBy} ·{' '}
                    {Object.entries(record.payload.changes)
                      .map(([key, value]) => `${LABELS[key as keyof Draft]?.label ?? key}: ${valueText(key as keyof Draft, value, data)}`)
                      .join(' · ')}
                  </small>
                  <button className={s.smallBtn} disabled={record.ownerId === me?.id} title={record.ownerId === me?.id ? 'Another administrator must review your request' : undefined} onClick={() => void decide(record, 'APPROVED')}>
                    Approve
                  </button>
                  <button className={s.smallBtn} disabled={record.ownerId === me?.id} onClick={() => void decide(record, 'REJECTED')}>
                    Reject
                  </button>
                </div>
              ))}
              {(data?.changes ?? []).map(item => (
                <div key={item.id} className={s.change}>
                  <span className={s.avatar}>{initials(item.actor)}</span>
                  <span>
                    {item.actor} {changeSentence(item)}
                  </span>
                  <time>{relative(item.time)}</time>
                </div>
              ))}
              {!loading && !(data?.changes ?? []).length && !(data?.pending ?? []).length ? <div className={u.empty}>No settings changes recorded yet.</div> : null}
            </section>
          </aside>
        </div>
      </div>

      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(540px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'review' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  if (!dialog.save) return;
                  void applyChanges(String(new FormData(event.currentTarget).get('note') || '').trim());
                }}>
                <h2 id="dialog-title">{dialog.save ? 'Save changes' : 'Review changes'}</h2>
                <p>{dialog.save ? 'Confirm these changes. They affect the whole organization.' : 'Everything you have changed and not yet saved.'}</p>
                {immediate.length ? (
                  <div className={s.reviewGroup}>
                    <h4>Applied immediately</h4>
                    <ul>
                      {immediate.map(item => (
                        <li key={item.key}>
                          {LABELS[item.key].label}: {valueText(item.key, item.from, data)} → <b>{valueText(item.key, item.to, data)}</b>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {approval.length ? (
                  <div className={s.reviewGroup}>
                    <h4>Needs approval from another administrator</h4>
                    <ul>
                      {approval.map(item => (
                        <li key={item.key}>
                          {LABELS[item.key].label}: {valueText(item.key, item.from, data)} → <b>{valueText(item.key, item.to, data)}</b>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {dialog.save && approval.length ? (
                  <label>
                    Reason for the approval request
                    <textarea className={`${u.field} ${s.textarea}`} name="note" required maxLength={2000} autoFocus />
                  </label>
                ) : null}
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy} autoFocus={!dialog.save}>
                    {dialog.save ? 'Cancel' : 'Close'}
                  </button>
                  {dialog.save ? (
                    <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                      {busy ? 'Saving…' : approval.length ? 'Save and request approval' : 'Save changes'}
                    </button>
                  ) : null}
                </div>
              </form>
            ) : null}

            {dialog.kind === 'switch' ? (
              <div>
                <h2 id="dialog-title">
                  {dialog.key === 'maintenance' ? (dialog.next ? 'Enable maintenance mode' : 'Disable maintenance mode') : dialog.key === 'uploadsEnabled' ? (dialog.next ? 'Allow new uploads' : 'Pause new uploads') : dialog.next ? 'Allow new sharing' : 'Pause new sharing'}
                </h2>
                <p>
                  {dialog.key === 'maintenance'
                    ? dialog.next
                      ? 'Every customer change will be refused immediately until you turn this off. Customers can still view their data. Administrators and sign-in are not affected.'
                      : 'Customers can make changes again immediately.'
                    : dialog.key === 'uploadsEnabled'
                    ? dialog.next
                      ? 'Customers can upload files and backups again.'
                      : 'New uploads and backups will be refused immediately. Existing files are not affected.'
                    : dialog.next
                    ? 'Customers can create new share links again.'
                    : 'Customers will be unable to create new share links immediately. Existing links keep working.'}
                </p>
                <div className={u.dialogActions}>
                  <button className={u.btn} onClick={() => setDialog(null)} disabled={busy} autoFocus>
                    Cancel
                  </button>
                  <button className={`${u.btn} ${u.primary}`} disabled={busy} onClick={() => void applySwitch(dialog.key, dialog.next)}>
                    {busy ? 'Applying…' : 'Apply now'}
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
