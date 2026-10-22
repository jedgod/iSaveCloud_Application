'use client';

import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import Link from 'next/link';
import {
  Activity,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  Cloud,
  Code2,
  Download,
  ExternalLink,
  FileDown,
  Fingerprint,
  Globe2,
  KeyRound,
  Laptop,
  Link2,
  Loader2,
  Lock,
  Mail,
  Monitor,
  MoreHorizontal,
  Save,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import {toast} from 'sonner';
import {AppShell} from '@/components/app-shell';
import {liveRequest} from '@/lib/live-api-client';
import {authSessionStore} from '@/lib/auth-client';
import {sessionStore} from '@/lib/auth';
import {useI18n} from '@/components/i18n-provider';

type Channel = 'EMAIL_PUSH' | 'EMAIL' | 'PUSH' | 'OFF';
type SettingsState = {
  twoFactor: boolean;
  biometric: boolean;
  lostModeAlerts: boolean;
  locationHeartbeat: boolean;
  trustedContactAlerts: boolean;
  evidenceAutoBackup: boolean;
  notificationAccount: Channel;
  notificationDevices: Channel;
  notificationRecovery: Channel;
  notificationBackup: Channel;
  notificationMarketing: Channel;
};
type Profile = {
  id: string;
  email: string;
  fullName: string;
  country: string;
  avatarUrl?: string | null;
  emailVerified: boolean;
  createdAt?: string;
  plan?: string;
};
type SessionInfo = {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  userAgent?: string;
  ipAddress?: string;
};

const defaultSettings: SettingsState = {
  twoFactor: true,
  biometric: true,
  lostModeAlerts: true,
  locationHeartbeat: true,
  trustedContactAlerts: true,
  evidenceAutoBackup: true,
  notificationAccount: 'EMAIL_PUSH',
  notificationDevices: 'EMAIL_PUSH',
  notificationRecovery: 'EMAIL_PUSH',
  notificationBackup: 'PUSH',
  notificationMarketing: 'EMAIL',
};
const panel =
  'rounded-xl border border-[#17304f] bg-gradient-to-br from-[#0b1a2d] to-[#071321] shadow-[0_12px_34px_rgba(0,0,0,.22)]';
const tabs = [
  'Account',
  'Security',
  'Notifications',
  'Privacy',
  'Integrations',
  'Developer',
  'Advanced',
];

export default function SettingsPage() {
  const {t} = useI18n();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [draft, setDraft] = useState<Profile | null>(null);
  const [settings, setSettings] = useState(defaultSettings);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [activeTab, setActiveTab] = useState('Account');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    // Links such as /settings?tab=Security open that tab directly.
    const wanted = new URLSearchParams(window.location.search).get('tab');
    if (wanted && tabs.includes(wanted)) setActiveTab(wanted);
  }, []);
  const [saving, setSaving] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [busy, setBusy] = useState('');
  const [currentSessionId, setCurrentSessionId] = useState('');
  const avatarInput = useRef<HTMLInputElement>(null);

  async function load() {
    setLoading(true);
    const [profileResult, settingsResult, sessionsResult] =
      await Promise.allSettled([
        liveRequest<{profile: Profile}>('/account/profile'),
        liveRequest<{settings: SettingsState}>('/mobile/settings'),
        liveRequest<SessionInfo[]>('/auth/sessions'),
      ]);
    if (profileResult.status === 'fulfilled') {
      setProfile(profileResult.value.profile);
      setDraft(profileResult.value.profile);
      if (
        new URLSearchParams(window.location.search).get('editProfile') === '1'
      ) {
        setProfileOpen(true);
      }
    } else toast.error(t('web.settings.unableToLoadAccountProfile'));
    if (settingsResult.status === 'fulfilled')
      setSettings(settingsResult.value.settings);
    else toast.error(t('web.settings.unableToLoadSavedPreferences'));
    if (sessionsResult.status === 'fulfilled')
      setSessions(sessionsResult.value);
    setLoading(false);
  }

  useEffect(() => {
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    const matchedTab = tabs.find(
      tab => tab.toLowerCase() === String(requestedTab || '').toLowerCase(),
    );
    if (matchedTab) setActiveTab(matchedTab);
    setCurrentSessionId((authSessionStore.read() as any)?.sessionId || '');
    void load();
  }, []);

  useEffect(() => {
    if (loading || !window.location.hash) return;
    const frame = requestAnimationFrame(() => {
      document
        .querySelector(window.location.hash)
        ?.scrollIntoView({behavior: 'smooth', block: 'start'});
    });
    return () => cancelAnimationFrame(frame);
  }, [activeTab, loading]);

  const score = useMemo(() => {
    const checks = [
      settings.twoFactor,
      settings.biometric,
      settings.lostModeAlerts,
      settings.locationHeartbeat,
      settings.trustedContactAlerts,
      settings.evidenceAutoBackup,
    ];
    return (
      70 + Math.round((checks.filter(Boolean).length / checks.length) * 26)
    );
  }, [settings]);
  const initials = (profile?.fullName || 'IS')
    .split(/\s+/)
    .slice(0, 2)
    .map(value => value[0])
    .join('')
    .toUpperCase();
  const planName = formatPlan(profile?.plan);

  async function persistSettings(next: SettingsState) {
    const previous = settings;
    setSettings(next);
    setSaving(true);
    try {
      const result = await liveRequest<{settings: SettingsState}>(
        '/mobile/settings',
        {
          method: 'PATCH',
          body: JSON.stringify(next),
        },
      );
      setSettings(result.settings);
      toast.success(t('web.settings.preferenceSaved'));
    } catch (error: any) {
      setSettings(previous);
      toast.error(readError(error, t('web.settings.unableToSavePreference')));
    } finally {
      setSaving(false);
    }
  }

  async function saveProfile() {
    if (!draft) return;
    setBusy('profile');
    try {
      const result = await liveRequest<{profile: Profile}>('/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: draft.fullName,
          country: draft.country,
          avatarUrl: draft.avatarUrl || null,
        }),
      });
      setProfile(result.profile);
      setDraft(result.profile);
      setProfileOpen(false);
      const modern = authSessionStore.read();
      if (modern)
        authSessionStore.save({
          ...modern,
          user: {
            ...modern.user,
            fullName: result.profile.fullName,
            email: result.profile.email,
          },
        });
      toast.success(t('web.settings.profileUpdated'));
    } catch (error: any) {
      toast.error(readError(error, t('web.settings.unableToUpdateProfile')));
    } finally {
      setBusy('');
    }
  }

  function chooseAvatar(file?: File) {
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > 500_000) {
      toast.error(t('web.settings.chooseAnImageSmallerThan'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      setDraft(current =>
        current ? {...current, avatarUrl: String(reader.result)} : current,
      );
    reader.readAsDataURL(file);
  }

  async function exportData() {
    setBusy('export');
    try {
      const data = await liveRequest<Record<string, unknown>>(
        '/account/export',
      );
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}),
      );
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `isavecloud-account-${profile?.id || 'export'}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success(t('web.settings.accountExportDownloaded'));
    } catch (error: any) {
      toast.error(readError(error, t('web.settings.unableToExportAccountData')));
    } finally {
      setBusy('');
    }
  }

  async function signOutOthers() {
    setBusy('sessions');
    try {
      const result = await liveRequest<{revoked: number}>('/account/sessions', {
        method: 'DELETE',
      });
      toast.success(
        `${result.revoked} other session${
          result.revoked === 1 ? '' : 's'
        } signed out`,
      );
      await load();
    } catch (error: any) {
      toast.error(readError(error, t('web.settings.unableToRevokeSessions')));
    } finally {
      setBusy('');
    }
  }

  async function deleteAccount() {
    setBusy('delete');
    try {
      await liveRequest('/account', {
        method: 'DELETE',
        body: JSON.stringify({confirmation: deleteText}),
      });
      authSessionStore.clear();
      sessionStore.clear();
      window.location.assign('/login?accountDeleted=1');
    } catch (error: any) {
      toast.error(readError(error, t('web.settings.unableToDeleteAccount')));
      setBusy('');
    }
  }

  if (loading)
    return (
      <AppShell contentClassName="grid min-h-screen place-items-center bg-[#030b16]">
        <Loader2 className="animate-spin text-blue-400" size={36} />
      </AppShell>
    );

  return (
    <AppShell
      backgroundClassName="bg-[#030b16] text-white"
      contentClassName="mx-auto max-w-[1680px] space-y-4 p-4 lg:p-6">
      <header className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
        <div className="flex items-center gap-4">
          <div className="grid h-12 w-12 place-items-center rounded-xl border border-blue-500/20 bg-blue-600/20 text-blue-400">
            <Settings size={25} />
          </div>
          <div>
            <h1 className="text-3xl font-black">{t('nav.settings')}</h1>
            <p className="mt-1 text-sm text-slate-400">
              {t('web.settings.manageYourAccountSecurityPreferences')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div
            className={`${panel} flex min-w-64 items-center gap-3 px-4 py-3`}>
            <ShieldCheck className="text-emerald-400" size={30} />
            <div className="flex-1">
              <p className="text-[10px] text-slate-400">{t('web.settings.securityScore')}</p>
              <div className="flex items-center justify-between">
                <b>
                  {score}{' '}
                  <span className="font-normal text-slate-500">/ 100</span>
                </b>
                <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-[9px] text-emerald-400">
                  {t('web.dashboard.excellent')}
                </span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded bg-slate-700">
                <div
                  className="h-full bg-emerald-400"
                  style={{width: `${score}%`}}
                />
              </div>
            </div>
            <ChevronRight size={15} />
          </div>
          <Link
            href="/activity"
            className="flex h-11 items-center gap-2 rounded-lg border border-[#294260] bg-[#091727] px-4 text-sm">
            <Activity size={16} /> {t('web.files.activityLog')} <ChevronDown size={14} />
          </Link>
          <Bell size={20} />
        </div>
      </header>

      <nav className={`${panel} flex gap-2 overflow-x-auto p-2`}>
        {tabs.map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`min-w-max rounded-lg border px-5 py-2.5 text-xs font-semibold ${
              activeTab === tab
                ? 'border-blue-500 bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                : 'border-[#203650] bg-[#071321] text-slate-300 hover:bg-[#10243d]'
            }`}>
            {tab}
          </button>
        ))}
      </nav>

      {activeTab === 'Account' ? (
        <div className="grid gap-4 xl:grid-cols-[1.08fr_.93fr_.72fr]">
          <main className="space-y-4">
            <AccountCard
              profile={profile}
              initials={initials}
              plan={planName}
              open={() => {
                setDraft(profile);
                setProfileOpen(true);
              }}
              avatar={() => avatarInput.current?.click()}
            />
            <SecurityPreferences
              settings={settings}
              saving={saving}
              update={(key, value) =>
                void persistSettings({...settings, [key]: value})
              }
            />
          </main>
          <main className="space-y-4">
            <NotificationPreferences
              settings={settings}
              saving={saving}
              update={(key, value) =>
                void persistSettings({...settings, [key]: value})
              }
            />
            <PrivacyControls
              exporting={busy === 'export'}
              exportData={() => void exportData()}
              deleteAccount={() => setDeleteOpen(true)}
            />
          </main>
          <aside className="space-y-4">
            <Compliance />
            <Sessions
              sessions={sessions}
              currentId={currentSessionId}
              busy={busy === 'sessions'}
              signOut={() => void signOutOthers()}
            />
            <SystemInfo profile={profile} />
          </aside>
        </div>
      ) : (
        <FocusedTab
          tab={activeTab}
          settings={settings}
          sessions={sessions}
          currentId={currentSessionId}
          saving={saving}
          busy={busy}
          update={(key, value) =>
            void persistSettings({...settings, [key]: value})
          }
          exportData={() => void exportData()}
          deleteAccount={() => setDeleteOpen(true)}
          signOut={() => void signOutOthers()}
        />
      )}

      <footer
        className={`${panel} flex flex-col justify-between gap-3 px-5 py-4 text-xs text-slate-400 sm:flex-row`}>
        <p className="flex items-center gap-2">
          <ShieldCheck size={16} /> {t('web.settings.yourSecurityIsOurPriority')}
        </p>
        <p>
          {t('web.settings.needHelp')}{' '}
          <Link href="/support" className="ml-3 font-semibold text-blue-400">
            {t('web.settings.visitSupportCenter')}
          </Link>
        </p>
      </footer>

      <input
        ref={avatarInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={event => {
          chooseAvatar(event.target.files?.[0]);
          setDraft(current => current || profile);
          setProfileOpen(true);
        }}
      />
      {profileOpen && draft ? (
        <Modal title={t('web.settings.editProfile')} close={() => setProfileOpen(false)}>
          <div className="flex items-center gap-4">
            <Avatar profile={draft} initials={initials} />
            <button
              onClick={() => avatarInput.current?.click()}
              className="rounded-lg border border-[#294260] px-3 py-2 text-xs">
              <Upload size={14} className="mr-2 inline" />
              {t('web.settings.chooseAvatar')}
            </button>
          </div>
          <Field
            label={t('web.registerDevice.fullName')}
            value={draft.fullName}
            onChange={value => setDraft({...draft, fullName: value})}
          />
          <Field label={t('login.email')} value={draft.email} disabled />
          <Field
            label={t('web.register.country')}
            value={draft.country}
            onChange={value => setDraft({...draft, country: value})}
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setProfileOpen(false)}
              className="rounded-lg border border-[#294260] px-4 py-2 text-sm">
              {t('web.advanced.cancel')}
            </button>
            <button
              disabled={busy === 'profile'}
              onClick={() => void saveProfile()}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold disabled:opacity-50">
              {busy === 'profile' ? (
                <Loader2 className="animate-spin" size={15} />
              ) : (
                <Save size={15} />
              )}{' '}
              {t('web.settings.saveProfile')}
            </button>
          </div>
        </Modal>
      ) : null}
      {deleteOpen ? (
        <Modal title={t('web.settings.deleteAccount')} close={() => setDeleteOpen(false)}>
          <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-4 text-sm leading-6 text-rose-200">
            {t('web.settings.thisPermanentlyDisablesSignIn')}
          </div>
          <Field
            label={t('web.settings.typeDeleteToConfirm')}
            value={deleteText}
            onChange={setDeleteText}
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setDeleteOpen(false)}
              className="rounded-lg border border-[#294260] px-4 py-2 text-sm">
              {t('web.advanced.cancel')}
            </button>
            <button
              disabled={deleteText !== 'DELETE' || busy === 'delete'}
              onClick={() => void deleteAccount()}
              className="flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-bold disabled:opacity-40">
              {busy === 'delete' ? (
                <Loader2 className="animate-spin" size={15} />
              ) : (
                <Trash2 size={15} />
              )}{' '}
              {t('web.settings.deleteAccount')}
            </button>
          </div>
        </Modal>
      ) : null}
    </AppShell>
  );
}

function AccountCard({
  profile,
  initials,
  plan,
  open,
  avatar,
}: {
  profile: Profile | null;
  initials: string;
  plan: string;
  open: () => void;
  avatar: () => void;
}) {
  const {t} = useI18n();
  return (
    <section className={`${panel} p-5`}>
      <Title
        icon={<UserRound />}
        text={t('web.settings.accountInformation')}
        action={
          <button
            onClick={open}
            className="rounded-lg border border-blue-500/40 px-3 py-2 text-xs text-blue-400">
            {t('web.settings.editProfile')}
          </button>
        }
      />
      <div className="mt-5 grid gap-5 sm:grid-cols-[1fr_auto]">
        <div className="grid grid-cols-2 gap-x-5 gap-y-4 text-xs">
          <Info label={t('web.registerDevice.fullName')} value={profile?.fullName || '—'} />
          <Info
            label={t('login.email')}
            value={
              <span>
                {profile?.email || '—'}{' '}
                {profile?.emailVerified && (
                  <em className="ml-2 rounded bg-emerald-500/10 px-2 py-1 not-italic text-emerald-400">
                    {t('web.advanced.verified')}
                  </em>
                )}
              </span>
            }
          />
          <Info label={t('web.register.country')} value={profile?.country || 'United States'} />
          <Info label={t('web.settings.memberSince')} value={date(profile?.createdAt)} />
          <Info label={t('web.settings.accountType')} value={plan} />
        </div>
        <div className="flex flex-col items-center gap-3">
          <Avatar profile={profile} initials={initials} />
          <button
            onClick={avatar}
            className="rounded-lg border border-[#294260] px-3 py-2 text-xs">
            <Upload size={14} className="mr-2 inline" />
            {t('web.settings.changeAvatar')}
          </button>
        </div>
      </div>
    </section>
  );
}
function Avatar({
  profile,
  initials,
}: {
  profile: Profile | null;
  initials: string;
}) {
  const {t} = useI18n();
  return profile?.avatarUrl ? (
    <img
      src={profile.avatarUrl}
      alt={t('web.settings.accountAvatar')}
      className="h-24 w-24 rounded-full border border-[#294260] object-cover"
    />
  ) : (
    <div className="grid h-24 w-24 place-items-center rounded-full border border-[#294260] bg-slate-700/60 text-2xl font-medium text-slate-200">
      {initials}
    </div>
  );
}
function SecurityPreferences({
  settings,
  update,
  saving,
}: {
  settings: SettingsState;
  update: (key: keyof SettingsState, value: boolean) => void;
  saving: boolean;
}) {
  const {t} = useI18n();
  const rows: [keyof SettingsState, string, string, ReactNode][] = [
    [
      'twoFactor',
      t('web.settings.require2faForSignIn'),
      t('web.settings.enhanceAccountSecurityWithTwo'),
      <KeyRound key="KeyRound" />,
    ],
    [
      'biometric',
      t('web.settings.useBiometricPinGateFor'),
      t('web.settings.addAnExtraLayerBefore'),
      <Fingerprint key="Fingerprint" />,
    ],
    [
      'lostModeAlerts',
      t('web.settings.sendLostModeAndSim'),
      t('web.settings.getInstantAlertsWhenCritical'),
      <Bell key="Bell" />,
    ],
    [
      'locationHeartbeat',
      t('web.settings.allowRecoveryLocationHeartbeatsFor'),
      t('web.settings.enablePeriodicLocationUpdatesTo'),
      <Globe2 key="Globe2" />,
    ],
    [
      'trustedContactAlerts',
      t('web.settings.notifyTrustedContactsDuringRecovery'),
      t('web.settings.allowTrustedContactsToBe'),
      <Users key="Users" />,
    ],
    [
      'evidenceAutoBackup',
      t('web.settings.automaticallyPreserveEncryptedRecoveryEvidence'),
      t('web.settings.securelyStoreRecoveryEvidenceIn'),
      <Lock key="Lock" />,
    ],
  ];
  return (
    <section className={`${panel} p-5`}>
      <Title icon={<Shield />} text={t('web.settings.securityPreferences')} />
      {rows.map(([key, title, desc, icon]) => (
        <ToggleRow
          key={key}
          icon={icon}
          title={title}
          desc={desc}
          checked={Boolean(settings[key])}
          disabled={saving}
          change={value => update(key, value)}
        />
      ))}
      <Link
        href="/recovery"
        className="mt-1 flex items-center gap-3 rounded-lg p-3 hover:bg-white/5">
        <span className="rounded-lg bg-blue-500/10 p-2 text-blue-400">
          <Users size={16} />
        </span>
        <span className="flex-1">
          <b className="block text-xs">{t('web.settings.manageTrustedContacts')}</b>
          <small className="text-[10px] text-slate-500">
            {t('web.settings.addOrRemoveTrustedContacts')}
          </small>
        </span>
        <ChevronRight size={16} />
      </Link>
    </section>
  );
}
function NotificationPreferences({
  settings,
  update,
  saving,
}: {
  settings: SettingsState;
  update: (key: keyof SettingsState, value: Channel) => void;
  saving: boolean;
}) {
  const {t} = useI18n();
  const rows: [keyof SettingsState, string, string, ReactNode][] = [
    [
      'notificationAccount',
      'Account Security',
      t('web.settings.signInsPasswordChanges2fa'),
      <Bell key="Bell" />,
    ],
    [
      'notificationDevices',
      'Device Alerts',
      t('web.settings.lostModeSimChangesLock'),
      <Smartphone key="Smartphone" />,
    ],
    [
      'notificationRecovery',
      'Recovery Updates',
      t('web.settings.caseUpdatesLocationHeartbeats'),
      <Shield key="Shield" />,
    ],
    [
      'notificationBackup',
      t('web.settings.backupSync'),
      t('web.settings.backupStatusSyncCompletion'),
      <Cloud key="Cloud" />,
    ],
    [
      'notificationMarketing',
      t('web.settings.marketingTips'),
      t('web.settings.productUpdatesSecurityTips'),
      <Mail key="Mail" />,
    ],
  ];
  return (
    <section className={`${panel} p-5`}>
      <Title icon={<Bell />} text={t('web.settings.notificationPreferences')} />
      {rows.map(([key, title, desc, icon]) => (
        <div
          key={key}
          className="flex items-center gap-3 border-b border-[#17304f] py-3 last:border-0">
          <span className="rounded-lg bg-blue-500/10 p-2 text-blue-400">
            {icon}
          </span>
          <span className="min-w-0 flex-1">
            <b className="block text-xs">{title}</b>
            <small className="block truncate text-[10px] text-slate-500">
              {desc}
            </small>
          </span>
          <select
            disabled={saving}
            value={String(settings[key])}
            onChange={event => update(key, event.target.value as Channel)}
            className="rounded-lg border border-[#294260] bg-[#071321] px-3 py-2 text-[10px]">
            <option value="EMAIL_PUSH">{t('web.settings.emailPush')}</option>
            <option value="EMAIL">{t('web.registerDevice.email')}</option>
            <option value="PUSH">{t('web.settings.push')}</option>
            <option value="OFF">{t('web.activity.off')}</option>
          </select>
        </div>
      ))}
      <button
        onClick={() =>
          toast.info(t('web.settings.useEachMenuAboveTo'))
        }
        className="mt-2 flex w-full items-center justify-between border-t border-[#17304f] pt-4 text-left">
        <span>
          <b className="block text-xs">{t('web.settings.manageNotificationChannels')}</b>
          <small className="text-[10px] text-slate-500">
            {t('web.settings.configureEmailSmsAndPush')}
          </small>
        </span>
        <ChevronRight size={16} />
      </button>
    </section>
  );
}
function PrivacyControls({
  exporting,
  exportData,
  deleteAccount,
}: {
  exporting: boolean;
  exportData: () => void;
  deleteAccount: () => void;
}) {
  const {t} = useI18n();
  return (
    <section className={`${panel} p-5`}>
      <Title icon={<Lock />} text={t('web.settings.privacyDataControls')} />
      <ActionRow
        icon={<FileDown />}
        title={t('web.settings.dataExport')}
        desc={t('web.settings.downloadYourDataAndVault')}
        action={
          <button
            disabled={exporting}
            onClick={exportData}
            className="rounded-lg border border-blue-500/40 px-3 py-2 text-xs text-blue-400">
            {exporting ? (
              <Loader2 className="animate-spin" size={14} />
            ) : (
              t('web.settings.exportData')
            )}
          </button>
        }
      />
      <ActionRow
        icon={<Trash2 />}
        title={t('web.settings.deleteAccount')}
        desc={t('web.settings.permanentlyDeleteYourAccountAnd')}
        danger
        action={
          <button
            onClick={deleteAccount}
            className="rounded-lg border border-rose-500/40 px-3 py-2 text-xs text-rose-400">
            {t('web.settings.deleteAccount')}
          </button>
        }
      />
      <ActionRow
        icon={<Shield />}
        title={t('web.dashboard.privacyPolicy')}
        desc={t('web.settings.readOurPrivacyPolicy')}
        action={
          <Link href="/privacy">
            <ExternalLink size={15} />
          </Link>
        }
      />
      <ActionRow
        icon={<Monitor />}
        title={t('web.dashboard.termsOfService')}
        desc={t('web.settings.readOurTermsOfService')}
        action={
          <Link href="/terms">
            <ExternalLink size={15} />
          </Link>
        }
      />
    </section>
  );
}
function Compliance() {
  const {t} = useI18n();
  return (
    <section className={`${panel} p-5`}>
      <Title icon={<ShieldCheck />} text={t('web.files.securityCompliance')} />
      {[
        ['End-to-End Encryption', 'AES-256-GCM'],
        [
          'Zero-Knowledge Architecture',
          t('web.settings.yourDataIsNeverStored'),
        ],
        ['Hardware Security', t('web.settings.keysProtectedWithIndustryStandards')],
        ['Audit Logging', t('web.settings.allActionsAreSecurelyLogged')],
        ['Compliance', t('web.settings.gdprCcpaSoc2Ready')],
      ].map(([title, desc]) => (
        <div key={title} className="flex gap-3 py-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Check size={15} />
          </span>
          <span>
            <b className="block text-xs">{title}</b>
            <small className="text-[10px] text-slate-500">{desc}</small>
          </span>
        </div>
      ))}
    </section>
  );
}
function Sessions({
  sessions,
  currentId,
  busy,
  signOut,
}: {
  sessions: SessionInfo[];
  currentId: string;
  busy: boolean;
  signOut: () => void;
}) {
  const {t} = useI18n();
  return (
    <section id="active-sessions" className={`${panel} p-5`}>
      <Title
        icon={<Monitor />}
        text={t('web.settings.activeSessions')}
        action={
          <span className="text-xs text-blue-400">
            {sessions.length} active
          </span>
        }
      />
      <div className="mt-2 space-y-1">
        {sessions.slice(0, 3).map((session, index) => {
          const parsed = parseAgent(session.userAgent);
          const current =
            session.id === currentId || (!currentId && index === 0);
          return (
            <div key={session.id} className="flex gap-3 py-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#10243c] text-blue-300">
                {parsed.mobile ? (
                  <Smartphone size={17} />
                ) : (
                  <Laptop size={17} />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-xs">{parsed.name}</b>
                <small className="block truncate text-[10px] text-slate-500">
                  {session.ipAddress || t('web.settings.protectedNetwork')} ·{' '}
                  {relative(session.lastUsedAt)}
                </small>
              </span>
              <em
                className={`h-fit rounded px-2 py-1 text-[9px] not-italic ${
                  current
                    ? 'bg-emerald-500/10 text-emerald-400'
                    : 'bg-blue-500/10 text-blue-400'
                }`}>
                {current ? t('web.dashboard.current') : t('web.dashboard.recent')}
              </em>
            </div>
          );
        })}
        {!sessions.length ? (
          <p className="py-4 text-center text-xs text-slate-500">
            {t('web.settings.noActiveSessionsReported')}
          </p>
        ) : null}
      </div>
      <button
        disabled={busy || sessions.length < 2}
        onClick={signOut}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-rose-500/40 py-2.5 text-xs text-rose-400 disabled:opacity-40">
        {busy ? (
          <Loader2 className="animate-spin" size={14} />
        ) : (
          <Lock size={14} />
        )}{' '}
        {t('web.settings.signOutAllOtherSessions')}
      </button>
    </section>
  );
}
function SystemInfo({profile}: {profile: Profile | null}) {
  const {t} = useI18n();
  return (
    <section className={`${panel} p-5`}>
      <Title icon={<Monitor />} text={t('web.settings.systemInformation')} />
      <div className="mt-4 space-y-3 text-xs">
        <InfoLine label={t('web.settings.accountId')} value={shortId(profile?.id)} />
        <InfoLine label={t('web.settings.appVersion')} value="2.4.1" />
        <InfoLine
          label={t('web.caseOverview.lastUpdated')}
          value={new Date().toLocaleDateString()}
        />
        <p className="pt-1 text-emerald-400">{t('web.settings.allSystemsOperational')}</p>
      </div>
    </section>
  );
}
function FocusedTab({
  tab,
  settings,
  sessions,
  currentId,
  saving,
  busy,
  update,
  exportData,
  deleteAccount,
  signOut,
}: {
  tab: string;
  settings: SettingsState;
  sessions: SessionInfo[];
  currentId: string;
  saving: boolean;
  busy: string;
  update: (key: keyof SettingsState, value: any) => void;
  exportData: () => void;
  deleteAccount: () => void;
  signOut: () => void;
}) {
  const {t} = useI18n();
  if (tab === 'Security')
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <SecurityPreferences
          settings={settings}
          saving={saving}
          update={update}
        />
        <div className="space-y-4">
          <Compliance />
          <Sessions
            sessions={sessions}
            currentId={currentId}
            busy={busy === 'sessions'}
            signOut={signOut}
          />
        </div>
      </div>
    );
  if (tab === 'Notifications')
    return (
      <div className="mx-auto max-w-3xl">
        <NotificationPreferences
          settings={settings}
          saving={saving}
          update={update}
        />
      </div>
    );
  if (tab === 'Privacy')
    return (
      <div className="mx-auto max-w-3xl">
        <PrivacyControls
          exporting={busy === 'export'}
          exportData={exportData}
          deleteAccount={deleteAccount}
        />
      </div>
    );
  const copy: Record<string, [ReactNode, string, string][]> = {
    Integrations: [
      [
        <Link2 key="Link2" />,
        'Connected Services',
        t('web.settings.secureCloudAndRecoveryIntegrations'),
      ],
      [<Cloud key="Cloud" />, 'Cloud Storage', t('web.settings.connectApprovedStorageProviders')],
    ],
    Developer: [
      [
        <Code2 key="Code2" />,
        'API Access',
        t('web.settings.manageApiKeysAccordingTo'),
      ],
      [
        <Activity key="Activity" />,
        t('web.settings.webhooksAudit'),
        t('web.settings.configureEventDeliveryAndInspect'),
      ],
    ],
    Advanced: [
      [
        <Settings key="Settings" />,
        'System Configuration',
        t('web.settings.reviewAdvancedApplicationBehavior'),
      ],
      [<Lock key="Lock" />, 'Security Defaults', t('web.settings.restoreRecommendedSecuritySettings')],
    ],
  };
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(copy[tab] || []).map(([icon, title, desc]) => (
        <section key={title} className={`${panel} p-6`}>
          <span className="text-blue-400">{icon}</span>
          <h2 className="mt-4 text-lg font-bold">{title}</h2>
          <p className="mt-2 text-sm text-slate-400">{desc}</p>
          <button
            onClick={() =>
              toast.info(
                `${title} controls are protected by your account plan.`,
              )
            }
            className="mt-5 rounded-lg border border-[#294260] px-4 py-2 text-xs">
            {t('web.protection.manage')}
          </button>
        </section>
      ))}
    </div>
  );
}
function Title({
  icon,
  text,
  action,
}: {
  icon: ReactNode;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-cyan-400">{icon}</span>
      <h2 className="flex-1 font-bold">{text}</h2>
      {action}
    </div>
  );
}
function ToggleRow({
  icon,
  title,
  desc,
  checked,
  change,
  disabled,
}: {
  icon: ReactNode;
  title: string;
  desc: string;
  checked: boolean;
  change: (value: boolean) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-[#17304f] py-3 last:border-0">
      <span className="rounded-lg bg-blue-500/10 p-2 text-blue-400">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block text-xs">{title}</b>
        <small className="block text-[10px] text-slate-500">{desc}</small>
      </span>
      <button
        disabled={disabled}
        role="switch"
        aria-checked={checked}
        onClick={() => change(!checked)}
        className={`relative h-6 w-11 rounded-full transition ${
          checked ? 'bg-blue-600' : 'bg-slate-700'
        } disabled:opacity-50`}>
        <span
          className={`absolute top-1 h-4 w-4 rounded-full bg-white transition ${
            checked ? 'left-6' : 'left-1'
          }`}
        />
      </button>
    </div>
  );
}
function ActionRow({
  icon,
  title,
  desc,
  action,
  danger,
}: {
  icon: ReactNode;
  title: string;
  desc: string;
  action: ReactNode;
  danger?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-[#17304f] py-4 last:border-0">
      <span
        className={`rounded-lg p-2 ${
          danger
            ? 'bg-rose-500/10 text-rose-400'
            : 'bg-slate-500/10 text-slate-300'
        }`}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block text-xs">{title}</b>
        <small className="text-[10px] text-slate-500">{desc}</small>
      </span>
      {action}
    </div>
  );
}
function Info({label, value}: {label: string; value: ReactNode}) {
  return (
    <div className="col-span-2 sm:col-span-1">
      <p className="text-[10px] text-slate-500">{label}</p>
      <div className="mt-1 font-semibold text-slate-100">{value}</div>
    </div>
  );
}
function InfoLine({label, value}: {label: string; value: string}) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-slate-500">{label}</span>
      <span className="truncate text-right">{value}</span>
    </div>
  );
}
function Field({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="block text-xs text-slate-400">
      {label}
      <input
        disabled={disabled}
        value={value}
        onChange={event => onChange?.(event.target.value)}
        className="mt-2 h-11 w-full rounded-lg border border-[#294260] bg-[#050e1a] px-3 text-sm text-white outline-none focus:border-blue-500 disabled:opacity-60"
      />
    </label>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4 backdrop-blur-sm">
      <section
        className={`${panel} max-h-[90vh] w-full max-w-lg overflow-y-auto p-6`}>
        <header className="mb-5 flex items-center">
          <h2 className="flex-1 text-xl font-black">{title}</h2>
          <button onClick={close}>
            <X size={19} />
          </button>
        </header>
        <div className="space-y-4">{children}</div>
      </section>
    </div>
  );
}
function formatPlan(value?: string) {
  const plan = String(value || 'free').toLowerCase();
  return plan === 'enterprise'
    ? 'Elite Plan'
    : plan === 'pro'
    ? 'Premium Plan'
    : plan === 'basic'
    ? 'Premium Plan'
    : 'Free Plan';
}
function shortId(value?: string) {
  if (!value) return '—';
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}
function date(value?: string) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? '—'
    : parsed.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
}
function relative(value?: string) {
  if (!value) return 'Unknown';
  const ms = Date.now() - new Date(value).getTime();
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 2) return '1 min ago';
  if (min < 60) return `${min} min ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return `${Math.floor(hrs / 24)} days ago`;
}
function parseAgent(value = '') {
  const mobile = /Mobile|Android|iPhone/i.test(value);
  let name = mobile ? 'Mobile Device' : 'Windows PC';
  if (/Macintosh|Mac OS/i.test(value)) name = 'MacBook';
  else if (/iPhone/i.test(value)) name = 'iPhone';
  else if (/Android/i.test(value)) name = 'Android Device';
  else if (/Linux/i.test(value)) name = 'Linux Computer';
  return {name, mobile};
}
function readError(error: any, fallback: string) {
  const raw = error instanceof Error ? error.message : '';
  try {
    return JSON.parse(raw)?.error || fallback;
  } catch {
    return raw || fallback;
  }
}
