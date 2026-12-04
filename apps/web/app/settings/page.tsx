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
  RefreshCw,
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
import {NotificationBell} from '@/components/notification-bell';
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
type LiveState = 'live' | 'polling' | 'saving' | 'error';
// The six protections the Security Score is built from (same order as the checks below).
const PROTECTION_NAMES = ['Two-factor sign-in', 'Biometric / PIN gate', 'Lost-mode alerts', 'Location heartbeat', 'Trusted-contact alerts', 'Evidence auto-backup'];
const POLL_MS = 30000;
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
  const [streamConnected, setStreamConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const savingRef = useRef(false);
  const profileOpenRef = useRef(false);
  useEffect(() => {
    profileOpenRef.current = profileOpen;
  }, [profileOpen]);

  // `silent` = background refresh: the page stays on screen, an open edit form is not overwritten, and a failure is shown as
  // an OFFLINE indicator instead of a toast every time.
  async function load(silent = false) {
    if (silent) setRefreshing(true);
    else setLoading(true);
    const started = performance.now();
    const [profileResult, settingsResult, sessionsResult] =
      await Promise.allSettled([
        liveRequest<{profile: Profile}>('/account/profile'),
        liveRequest<{settings: SettingsState}>('/mobile/settings'),
        liveRequest<SessionInfo[]>('/auth/sessions'),
      ]);
    setLatencyMs(Math.round(performance.now() - started));
    if (profileResult.status === 'fulfilled') {
      setProfile(profileResult.value.profile);
      if (!silent || !profileOpenRef.current) setDraft(profileResult.value.profile);
      if (
        !silent &&
        new URLSearchParams(window.location.search).get('editProfile') === '1'
      ) {
        setProfileOpen(true);
      }
    } else if (!silent) toast.error(t('web.settings.unableToLoadAccountProfile'));
    if (settingsResult.status === 'fulfilled') {
      // Never overwrite a preference the user is in the middle of saving.
      if (!savingRef.current) setSettings(settingsResult.value.settings);
    } else if (!silent) toast.error(t('web.settings.unableToLoadSavedPreferences'));
    if (sessionsResult.status === 'fulfilled')
      setSessions(sessionsResult.value);
    const anyOk = [profileResult, settingsResult, sessionsResult].some(
      result => result.status === 'fulfilled',
    );
    setSyncError(!anyOk);
    if (anyOk) setUpdatedAt(Date.now());
    setLoading(false);
    setRefreshing(false);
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

  // Polling fallback, only while the tab is visible; catches up when it becomes visible again.
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void load(true);
    };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  // Real-time: the API pushes profile.updated (and a heartbeat); refresh shortly after one arrives.
  useEffect(() => {
    if (typeof EventSource === 'undefined') return undefined;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const source = new EventSource('/api/events', {withCredentials: true});
    const refresh = () => {
      if (debounce) return;
      debounce = setTimeout(() => {
        debounce = null;
        void load(true);
      }, 800);
    };
    source.onopen = () => setStreamConnected(true);
    source.onerror = () => setStreamConnected(false);
    source.addEventListener('connected', () => setStreamConnected(true));
    source.addEventListener('heartbeat', () => setStreamConnected(true));
    source.addEventListener('profile.updated', refresh);
    return () => {
      if (debounce) clearTimeout(debounce);
      source.close();
    };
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

  const protections = useMemo<Array<[string, boolean]>>(
    () => [
      [PROTECTION_NAMES[0], settings.twoFactor],
      [PROTECTION_NAMES[1], settings.biometric],
      [PROTECTION_NAMES[2], settings.lostModeAlerts],
      [PROTECTION_NAMES[3], settings.locationHeartbeat],
      [PROTECTION_NAMES[4], settings.trustedContactAlerts],
      [PROTECTION_NAMES[5], settings.evidenceAutoBackup],
    ],
    [settings],
  );
  const score = useMemo(
    () =>
      70 +
      Math.round(
        (protections.filter(item => item[1]).length / protections.length) * 26,
      ),
    [protections],
  );
  const liveState: LiveState = saving
    ? 'saving'
    : syncError
    ? 'error'
    : streamConnected
    ? 'live'
    : 'polling';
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
    savingRef.current = true;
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
      savingRef.current = false;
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
      contentClassName="mx-auto flex max-w-[1680px] flex-col gap-4 p-4 lg:p-6 xl:h-screen xl:max-w-none xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3">
      <header className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start xl:shrink-0 xl:items-center xl:gap-3">
        <div className="flex items-center gap-4 xl:gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-xl border border-blue-500/20 bg-blue-600/20 text-blue-400 xl:h-9 xl:w-9">
            <Settings size={25} />
          </div>
          <div>
            <h1 className="text-3xl font-black xl:text-xl">{t('nav.settings')}</h1>
            <p className="mt-1 text-sm text-slate-400 xl:mt-0 xl:hidden 2xl:block xl:text-xs">
              {t('web.settings.manageYourAccountSecurityPreferences')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 xl:gap-2">
          <LivePill
            state={liveState}
            updatedAt={updatedAt}
            refreshing={refreshing}
            onRefresh={() => void load(true)}
          />
          <ScoreGauge score={score} protections={protections} />
          <Link
            href="/activity"
            className="flex h-11 items-center gap-2 rounded-lg border border-[#294260] bg-[#091727] px-4 text-sm xl:h-9 xl:px-3 xl:text-xs">
            <Activity size={16} /> {t('web.files.activityLog')} <ChevronDown size={14} />
          </Link>
          <NotificationBell iconClassName="h-5 w-5" className="relative p-1 text-slate-300 hover:text-white" />
        </div>
      </header>

      <nav className={`${panel} flex gap-2 overflow-x-auto p-2 xl:shrink-0 xl:p-1.5`}>
        {tabs.map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`min-w-max rounded-lg border px-5 py-2.5 text-xs font-semibold xl:px-3 xl:py-1.5 ${
              activeTab === tab
                ? 'border-blue-500 bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                : 'border-[#203650] bg-[#071321] text-slate-300 hover:bg-[#10243d]'
            }`}>
            {tab}
          </button>
        ))}
      </nav>

      {activeTab === 'Account' ? (
        <div className="grid gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[1.08fr_.93fr_.72fr] xl:gap-2.5">
          <main className="flex min-h-0 flex-col gap-4 xl:gap-2.5 xl:overflow-y-auto">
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
          <main className="flex min-h-0 flex-col gap-4 xl:gap-2.5 xl:overflow-y-auto">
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
          <aside className="flex min-h-0 flex-col gap-4 xl:gap-2.5 xl:overflow-y-auto">
            <Compliance />
            <Sessions
              sessions={sessions}
              currentId={currentSessionId}
              busy={busy === 'sessions'}
              signOut={() => void signOutOthers()}
            />
            <SystemInfo
              profile={profile}
              state={liveState}
              latencyMs={latencyMs}
              updatedAt={updatedAt}
            />
          </aside>
        </div>
      ) : (
        <div className="xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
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
        </div>
      )}

      <footer
        className={`${panel} flex flex-col justify-between gap-3 px-5 py-4 text-xs text-slate-400 sm:flex-row xl:shrink-0 xl:px-4 xl:py-1.5 xl:text-[11px]`}>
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
    <section className={`${panel} p-5 xl:p-3`}>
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
      <div className="mt-5 grid gap-5 sm:grid-cols-[1fr_auto] xl:mt-2 xl:gap-3">
        <div className="grid grid-cols-2 gap-x-5 gap-y-4 text-xs xl:gap-y-2">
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
        <div className="flex flex-col items-center gap-3 xl:gap-1.5">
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
      className="h-24 w-24 rounded-full border border-[#294260] object-cover xl:h-16 xl:w-16"
    />
  ) : (
    <div className="grid h-24 w-24 place-items-center rounded-full border border-[#294260] bg-slate-700/60 text-2xl font-medium text-slate-200 xl:h-16 xl:w-16 xl:text-lg">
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
    <section className={`${panel} p-5 xl:p-3`}>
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
        className="mt-1 flex items-center gap-3 rounded-lg p-3 hover:bg-white/5 xl:p-2">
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
    <section className={`${panel} p-5 xl:p-3`}>
      <Title icon={<Bell />} text={t('web.settings.notificationPreferences')} />
      {rows.map(([key, title, desc, icon]) => (
        <div
          key={key}
          className="flex items-center gap-3 border-b border-[#17304f] py-3 last:border-0 xl:py-1.5">
          <span className="rounded-lg bg-blue-500/10 p-2 text-blue-400">
            {icon}
          </span>
          <span className="min-w-0 flex-1">
            <b className="block text-xs">{title}</b>
            <small className="block truncate text-[10px] text-slate-500 [@media(max-height:820px)]:xl:hidden">
              {desc}
            </small>
          </span>
          <select
            disabled={saving}
            value={String(settings[key])}
            onChange={event => update(key, event.target.value as Channel)}
            className="rounded-lg border border-[#294260] bg-[#071321] px-3 py-2 text-[10px] xl:py-1">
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
        className="mt-2 flex w-full items-center justify-between border-t border-[#17304f] pt-4 text-left xl:pt-2">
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
    <section className={`${panel} p-5 xl:p-3`}>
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
    <section className={`${panel} p-5 xl:p-3`}>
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
        <div key={title} className="flex gap-3 py-2.5 xl:py-1">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 xl:h-6 xl:w-6">
            <Check size={15} />
          </span>
          <span>
            <b className="block text-xs">{title}</b>
            <small className="text-[10px] text-slate-500 [@media(max-height:820px)]:xl:hidden">{desc}</small>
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
  const {t, tx} = useI18n();
  const now = useNow(15000); // keeps "x min ago" and the "active now" markers current without a reload
  const activeNow = sessions.filter(
    session => now - new Date(session.lastUsedAt).getTime() < 5 * 60000,
  ).length;
  return (
    <section id="active-sessions" className={`${panel} p-5 xl:p-3`}>
      <Title
        icon={<Monitor />}
        text={t('web.settings.activeSessions')}
        action={
          <span className="flex items-center gap-1.5 text-xs text-blue-400">
            {activeNow > 0 ? (
              <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400" />
            ) : null}
            {sessions.length} active
            {activeNow > 0 ? ` · ${activeNow} ${tx('now')}` : ''}
          </span>
        }
      />
      <div className="mt-2 space-y-1 xl:mt-1 xl:space-y-0">
        {sessions.slice(0, 3).map((session, index) => {
          const parsed = parseAgent(session.userAgent);
          const current =
            session.id === currentId || (!currentId && index === 0);
          const live = now - new Date(session.lastUsedAt).getTime() < 5 * 60000;
          return (
            <div key={session.id} className="flex gap-3 py-2 xl:py-1">
              <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#10243c] text-blue-300 xl:h-7 xl:w-7">
                {parsed.mobile ? (
                  <Smartphone size={17} />
                ) : (
                  <Laptop size={17} />
                )}
                {live ? (
                  <i className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full border border-[#07192d] bg-green-400" />
                ) : null}
              </span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-xs">{parsed.name}</b>
                <small className="block truncate text-[10px] text-slate-500">
                  {session.ipAddress || t('web.settings.protectedNetwork')} ·{' '}
                  {live ? tx('active now') : relative(session.lastUsedAt)}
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
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-rose-500/40 py-2.5 text-xs text-rose-400 disabled:opacity-40 xl:mt-1.5 xl:py-1.5">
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
function SystemInfo({
  profile,
  state,
  latencyMs,
  updatedAt,
}: {
  profile: Profile | null;
  state: LiveState;
  latencyMs: number | null;
  updatedAt: number | null;
}) {
  const {t, tx} = useI18n();
  const now = useNow(1000);
  const seconds = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
  const ok = state !== 'error';
  const connection =
    state === 'live'
      ? tx('Live stream')
      : state === 'polling'
      ? tx('Polling every 30s')
      : state === 'saving'
      ? tx('Saving…')
      : tx('Offline');
  return (
    <section className={`${panel} p-5 xl:p-3`}>
      <Title icon={<Monitor />} text={t('web.settings.systemInformation')} />
      <div className="mt-4 space-y-3 text-xs xl:mt-1.5 xl:space-y-1">
        <InfoLine label={t('web.settings.accountId')} value={shortId(profile?.id)} />
        <InfoLine label={t('web.settings.appVersion')} value="2.4.1" />
        <InfoLine
          label={t('web.caseOverview.lastUpdated')}
          value={seconds === null ? '—' : ago(seconds)}
        />
        <InfoLine label={tx('Connection')} value={connection} />
        <InfoLine
          label={tx('Server response')}
          value={latencyMs === null ? '—' : `${latencyMs} ms`}
        />
        <p className={`flex items-center gap-2 pt-1 xl:pt-0 ${ok ? 'text-emerald-400' : 'text-red-400'}`}>
          <i className={`h-2 w-2 rounded-full ${ok ? 'animate-pulse bg-emerald-400' : 'bg-red-400'}`} />
          {ok ? t('web.settings.allSystemsOperational') : tx('Cannot reach the server')}
        </p>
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
    <div className="flex items-center gap-3 border-b border-[#17304f] py-3 last:border-0 xl:py-1.5">
      <span className="rounded-lg bg-blue-500/10 p-2 text-blue-400">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block text-xs">{title}</b>
        <small className="block text-[10px] text-slate-500 [@media(max-height:820px)]:xl:hidden">{desc}</small>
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
    <div className="flex items-center gap-3 border-b border-[#17304f] py-4 last:border-0 xl:py-2">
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
        <small className="text-[10px] text-slate-500 [@media(max-height:820px)]:xl:hidden">{desc}</small>
      </span>
      {action}
    </div>
  );
}
function Info({label, value}: {label: string; value: ReactNode}) {
  return (
    <div className="col-span-2 sm:col-span-1">
      <p className="text-[10px] text-slate-500">{label}</p>
      <div className="mt-1 font-semibold text-slate-100 xl:mt-0">{value}</div>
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

// Re-renders the component on an interval so relative times and "active now" markers stay current.
function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
function ago(seconds: number) {
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)}m ago`;
}

/** Honest connection state: LIVE only while the server event stream is connected. */
function LivePill({
  state,
  updatedAt,
  refreshing,
  onRefresh,
}: {
  state: LiveState;
  updatedAt: number | null;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const {tx} = useI18n();
  const now = useNow(1000);
  const seconds = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
  const style = {
    live: {dot: 'bg-green-400', text: 'text-green-300', border: 'border-green-500/30', label: 'LIVE', title: 'Connected to the live event stream; changes made elsewhere appear within about a second.'},
    polling: {dot: 'bg-amber-400', text: 'text-amber-300', border: 'border-amber-500/30', label: 'SYNCING', title: 'The live stream is not connected; checking for changes every 30 seconds.'},
    saving: {dot: 'bg-blue-400', text: 'text-blue-300', border: 'border-blue-500/30', label: 'SAVING', title: 'Saving your change.'},
    error: {dot: 'bg-red-400', text: 'text-red-300', border: 'border-red-500/30', label: 'OFFLINE', title: 'The last refresh failed; retrying.'},
  }[state];
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border ${style.border} bg-[#071321] px-3 py-2 text-xs xl:py-1.5`}
      title={tx(style.title)}>
      <span className="relative flex h-2.5 w-2.5">
        {state !== 'error' ? (
          <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${style.dot}`} />
        ) : null}
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${style.dot}`} />
      </span>
      <b className={`tracking-wide ${style.text}`}>{style.label}</b>
      <span className="hidden text-slate-400 2xl:inline">
        {seconds === null ? tx('loading…') : `${tx('Updated')} ${ago(seconds)}`}
      </span>
      <button
        onClick={onRefresh}
        aria-label={tx('Refresh now')}
        title={tx('Refresh now')}
        className="rounded p-0.5 text-slate-300 hover:bg-white/10">
        <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
}

/** Security score with one segment per protection, so a change to any switch is visible immediately. */
function ScoreGauge({
  score,
  protections,
}: {
  score: number;
  protections: Array<[string, boolean]>;
}) {
  const {t} = useI18n();
  const on = protections.filter(item => item[1]).length;
  const off = protections.filter(item => !item[1]).map(item => item[0]);
  const label =
    score >= 90
      ? t('web.dashboard.excellent')
      : score >= 80
      ? t('web.backup.good')
      : t('web.backup.needsSetup');
  const badge =
    score >= 90
      ? 'bg-emerald-500/10 text-emerald-400'
      : score >= 80
      ? 'bg-sky-500/10 text-sky-300'
      : 'bg-amber-500/10 text-amber-300';
  return (
    <div
      className={`${panel} flex min-w-64 items-center gap-3 px-4 py-3 xl:min-w-56 xl:px-3 xl:py-1.5`}
      title={off.length ? `Off: ${off.join(', ')}` : 'All protections are on'}>
      <ShieldCheck className="h-7 w-7 shrink-0 text-emerald-400 xl:h-5 xl:w-5" />
      <div className="flex-1">
        <p className="text-[10px] text-slate-400">{t('web.settings.securityScore')}</p>
        <div className="flex items-center justify-between gap-2">
          <b>
            {score} <span className="font-normal text-slate-500">/ 100</span>
          </b>
          <span className={`rounded px-2 py-0.5 text-[9px] ${badge}`}>{label}</span>
        </div>
        <div className="mt-1 flex gap-0.5" role="img" aria-label={`${on} of ${protections.length} protections on`}>
          {protections.map(([name, enabled]) => (
            <span
              key={name}
              title={`${name}: ${enabled ? 'on' : 'off'}`}
              className={`h-1.5 flex-1 rounded-sm transition-colors duration-500 ${enabled ? 'bg-emerald-400' : 'bg-slate-700'}`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
