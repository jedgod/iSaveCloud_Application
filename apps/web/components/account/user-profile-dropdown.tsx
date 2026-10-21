'use client';

import Link from 'next/link';
import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Languages,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
  UserRound,
  UsersRound,
  X,
} from 'lucide-react';
import {toast} from 'sonner';
import {authSessionStore} from '@/lib/auth-client';
import {sessionStore} from '@/lib/auth';
import {useI18n} from '@/components/i18n-provider';
import {getCurrentUser} from '@/lib/current-user';
import {liveRequest} from '@/lib/live-api-client';

type ProfileSummary = {
  id: string;
  userCode: string;
  fullName: string;
  email: string;
  initials: string;
  avatarUrl?: string | null;
  verified: boolean;
  planName: string;
  accountType: string;
  protectedDevices: number;
  storage: {usedBytes: number; totalBytes: number; reservedBytes: number};
  security: {
    score: number;
    mfaEnabled: boolean;
    passkeyEnabled: boolean;
    biometricEnabled: boolean;
  };
  currentSession: {
    id: string;
    deviceName: string;
    browser: string;
    operatingSystem: string;
    location?: string;
    verified: boolean;
    lastSeenAt: string;
  };
};

type AccountPreferences = {
  appearance: 'light' | 'dark' | 'system';
  language: 'en-US' | 'en-GB' | 'fr-FR' | 'es-ES' | 'de-DE' | 'pt-BR';
};

type MenuColor = 'blue' | 'purple' | 'cyan';

export function UserProfileDropdown() {
  const current = getCurrentUser();
  const initials =
    current.fullName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => part[0])
      .join('')
      .toUpperCase() || 'IS';
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [expanded, setExpanded] = useState<'appearance' | 'language' | null>(
    null,
  );
  const [appearance, setAppearance] = useState('system');
  const {t, languageTag: language, setLocale} = useI18n();
  const menuBodyRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const [profileResult, preferencesResult] = await Promise.allSettled([
      liveRequest<ProfileSummary>('/account/profile-summary'),
      liveRequest<{settings: AccountPreferences}>('/mobile/settings'),
    ]);
    if (profileResult.status === 'fulfilled') {
      setProfile(profileResult.value);
    } else {
      toast.error(
        readError(profileResult.reason, t('web.userProfileDropdown.unableToLoadAccountSummary')),
      );
    }
    if (preferencesResult.status === 'fulfilled') {
      const nextAppearance = preferencesResult.value.settings.appearance;
      const nextLanguage = preferencesResult.value.settings.language;
      if (nextAppearance) {
        setAppearance(nextAppearance);
        applyAppearanceToDocument(nextAppearance);
      }
      if (nextLanguage) {
        setLocale(nextLanguage);
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  useEffect(() => {
    setAppearance(localStorage.getItem('isavecloud.appearance') || 'system');
  }, []);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => menuBodyRef.current?.scrollTo({top: 0}));
    const close = (event: KeyboardEvent) =>
      event.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);

  async function persistPreferences(
    nextAppearance: string,
    nextLanguage: string,
  ) {
    try {
      await liveRequest('/account/preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          appearance: nextAppearance,
          language: nextLanguage,
        }),
      });
      return true;
    } catch {
      toast.info(t('web.userProfileDropdown.savedOnThisDeviceCloud'));
      return false;
    }
  }

  async function applyAppearance(mode: string) {
    setAppearance(mode);
    localStorage.setItem('isavecloud.appearance', mode);
    applyAppearanceToDocument(mode);
    if (await persistPreferences(mode, language)) {
      toast.success(`Appearance set to ${title(mode)}`);
    }
  }

  async function applyLanguage(value: string) {
    setLocale(value);
    if (await persistPreferences(appearance, value)) {
      toast.success(t('language.saved'));
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await liveRequest('/auth/logout', {method: 'POST', body: '{}'});
    } catch {
    } finally {
      authSessionStore.clear();
      sessionStore.clear();
      window.location.assign('/login?signedOut=1');
    }
  }

  async function switchAccount() {
    setSwitchingAccount(true);
    try {
      await liveRequest('/auth/logout', {method: 'POST', body: '{}'});
    } catch {
    } finally {
      authSessionStore.clear();
      sessionStore.clear();
      window.location.assign('/login?switchAccount=1');
    }
  }

  const user: ProfileSummary = profile || {
    id: '',
    userCode: '',
    fullName: current.fullName || 'Account',
    email: current.email || '',
    initials,
    verified: false,
    planName: 'free',
    accountType: 'PERSONAL',
    protectedDevices: 0,
    storage: {usedBytes: 0, totalBytes: 3 * 1024 ** 3, reservedBytes: 0},
    security: {
      score: 0,
      mfaEnabled: false,
      passkeyEnabled: false,
      biometricEnabled: false,
    },
    currentSession: {
      id: '',
      deviceName: 'Current Device',
      browser: 'Browser',
      operatingSystem: 'Unknown OS',
      location: 'Protected location',
      verified: false,
      lastSeenAt: new Date().toISOString(),
    },
  };
  const securityStatus =
    user.security.score >= 90
      ? 'Excellent'
      : user.security.score >= 70
        ? 'Good'
        : user.security.score > 0
          ? 'Needs Review'
          : 'Needs Setup';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-white/10">
        <Avatar user={user} small />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold">{user.fullName}</p>
          <p className="truncate text-[10px] text-slate-400">{user.email}</p>
        </div>
        <ChevronDown
          size={15}
          className={`transition ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-40 bg-black/20 sm:bg-transparent"
          onMouseDown={event =>
            event.target === event.currentTarget && setOpen(false)
          }>
          <section
            role="dialog"
            aria-label={t('web.userProfileDropdown.accountMenu')}
            className="fixed bottom-3 left-3 z-50 flex max-h-[78vh] w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-[#29445f] bg-[radial-gradient(circle_at_35%_0%,#10233b_0,#07182a_42%,#04111f_100%)] text-white shadow-[0_24px_70px_rgba(0,0,0,.58)] sm:bottom-4 sm:left-[120px] sm:w-[420px]">
            <header className="shrink-0 border-b border-white/10 p-4 pb-4">
              <div className="flex items-start gap-4 pr-16">
                <Avatar user={user} />
                <div className="min-w-0 flex-1 pt-0.5">
                  <h2 className="truncate text-xl font-bold leading-6">
                    {user.fullName}
                  </h2>
                  <p className="mt-1 truncate text-sm text-slate-300">
                    {user.email}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 ${
                        user.verified ? 'text-emerald-400' : 'text-amber-300'
                      }`}>
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {user.verified
                        ? t('web.advanced.verified')
                        : loading
                          ? t('web.userProfileDropdown.checking')
                          : t('web.userProfileDropdown.emailNotVerified')}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-semibold ${planBadgeClass(
                        user.planName,
                      )}`}>
                      {planLabel(user.planName)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="absolute right-3 top-3 flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void refresh()}
                  aria-label={t('web.userProfileDropdown.refreshAccountSummary')}
                  className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white">
                  <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={t('web.userProfileDropdown.closeAccountMenu')}
                  className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white">
                  <X size={17} />
                </button>
              </div>

              <div className="mt-3 grid grid-cols-3 divide-x divide-white/10 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
                <SummaryMetric label={t('web.files.security')} value={securityStatus} />
                <SummaryMetric
                  label={t('web.backup.storage')}
                  value={`${formatBytes(user.storage.usedBytes)} / ${formatBytes(
                    user.storage.totalBytes,
                  )}`}
                />
                <SummaryMetric
                  label={t('web.userProfileDropdown.devices')}
                  value={`${user.protectedDevices} Registered`}
                />
              </div>
            </header>

            <div
              ref={menuBodyRef}
              className="min-h-0 flex-1 overflow-y-auto px-3 py-2 [scrollbar-color:#29445f_transparent] [scrollbar-width:thin]">
              <MenuSection label={t('web.activity.account')}>
                <MenuLink
                  icon={<UserRound />}
                  color="blue"
                  title={t('web.userProfileDropdown.myProfile')}
                  href="/settings?tab=account&editProfile=1"
                  close={() => setOpen(false)}
                />
                <MenuLink
                  icon={<Settings />}
                  color="blue"
                  title={t('web.userProfileDropdown.accountSettings')}
                  href="/settings?tab=account"
                  close={() => setOpen(false)}
                />
                <MenuLink
                  icon={<Shield />}
                  color="blue"
                  title={t('web.userProfileDropdown.securityPrivacy')}
                  badge={user.security.score < 70 ? '!' : undefined}
                  href="/settings?tab=security"
                  close={() => setOpen(false)}
                />
                <MenuLink
                  icon={<CreditCard />}
                  color="blue"
                  title={t('web.userProfileDropdown.billingSubscription')}
                  href="/billing"
                  close={() => setOpen(false)}
                />
              </MenuSection>

              <MenuSection label={t('web.userProfileDropdown.preferences')}>
                <MenuLink
                  icon={<Bell />}
                  color="purple"
                  title={t('web.userProfileDropdown.notifications')}
                  href="/settings?tab=notifications"
                  close={() => setOpen(false)}
                />
                <MenuButton
                  icon={<Moon />}
                  color="purple"
                  title={t('web.userProfileDropdown.appearance')}
                  desc={`Current: ${title(appearance)}`}
                  click={() =>
                    setExpanded(value =>
                      value === 'appearance' ? null : 'appearance',
                    )
                  }
                />
                {expanded === 'appearance' ? (
                  <ChoiceRow>
                    {['light', 'dark', 'system'].map(mode => (
                      <button
                        type="button"
                        key={mode}
                        onClick={() => void applyAppearance(mode)}
                        className={`rounded-lg border px-2 py-1.5 text-xs ${
                          appearance === mode
                            ? 'border-purple-400 bg-purple-500/15 text-purple-200'
                            : 'border-white/10 text-slate-300 hover:bg-white/5'
                        }`}>
                        {mode === 'light' ? (
                          <Sun className="mr-1 inline h-3.5 w-3.5" />
                        ) : mode === 'dark' ? (
                          <Moon className="mr-1 inline h-3.5 w-3.5" />
                        ) : (
                          <Monitor className="mr-1 inline h-3.5 w-3.5" />
                        )}
                        {title(mode)}
                      </button>
                    ))}
                  </ChoiceRow>
                ) : null}
                <MenuButton
                  icon={<Languages />}
                  color="purple"
                  title={t('language.title')}
                  desc={t('language.description')}
                  click={() =>
                    setExpanded(value =>
                      value === 'language' ? null : 'language',
                    )
                  }
                />
                {expanded === 'language' ? (
                  <ChoiceRow>
                    <select
                      value={language}
                      onChange={event => void applyLanguage(event.target.value)}
                      className="h-9 w-full rounded-lg border border-white/10 bg-[#071321] px-2 text-xs text-white">
                      <option value="en-US">{t('web.userProfileDropdown.englishUnitedStates')}</option>
                      <option value="en-GB">{t('web.userProfileDropdown.englishUnitedKingdom')}</option>
                      <option value="fr-FR">{t('web.userProfileDropdown.franAisFrance')}</option>
                      <option value="es-ES">{t('web.userProfileDropdown.espaOlEspaA')}</option>
                      <option value="de-DE">{t('web.userProfileDropdown.deutschDeutschland')}</option>
                      <option value="pt-BR">{t('web.userProfileDropdown.portuguSBrasil')}</option>
                    </select>
                  </ChoiceRow>
                ) : null}
              </MenuSection>

              <MenuSection label={t('web.userProfileDropdown.session')}>
                <MenuLink
                  icon={<Monitor />}
                  color="cyan"
                  title={t('web.settings.activeSessions')}
                  href="/settings?tab=security#active-sessions"
                  close={() => setOpen(false)}
                />
                <MenuButton
                  icon={
                    switchingAccount ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <UsersRound />
                    )
                  }
                  color="purple"
                  title={switchingAccount ? t('web.userProfileDropdown.switchingAccount') : t('web.userProfileDropdown.switchAccount')}
                  click={() => void switchAccount()}
                />
              </MenuSection>
            </div>

            <div className="shrink-0 border-t border-white/10 p-2">
              <button
                type="button"
                disabled={signingOut}
                onClick={() => void signOut()}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-red-400 hover:bg-red-500/10 disabled:opacity-60">
                {signingOut ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LogOut className="h-4 w-4" />
                )}
                {signingOut ? t('web.userProfileDropdown.signingOut') : t('web.userProfileDropdown.signOut')}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}

function Avatar({user, small}: {user: ProfileSummary; small?: boolean}) {
  const {t} = useI18n();
  const size = small ? 'h-10 w-10 text-sm' : 'h-14 w-14 text-lg';
  return (
    <div className="relative shrink-0">
      {user.avatarUrl ? (
        <img
          src={user.avatarUrl}
          alt={t('web.settings.accountAvatar')}
          className={`${size} rounded-full border border-[#6d829a] object-cover`}
        />
      ) : (
        <div
          className={`grid ${size} place-items-center rounded-full border border-[#6d829a] bg-slate-300 font-black text-slate-800`}>
          {user.initials}
        </div>
      )}
      {!small && user.verified ? (
        <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full border-2 border-[#07182b] bg-emerald-400 text-[#052116]">
          <Check size={11} />
        </span>
      ) : null}
    </div>
  );
}

function SummaryMetric({label, value}: {label: string; value: string}) {
  return (
    <div className="min-w-0 px-2 py-2.5 text-center">
      <p className="text-[11px] text-slate-400">{label}</p>
      <p className="mt-0.5 truncate text-sm font-bold text-white" title={value}>
        {value}
      </p>
    </div>
  );
}

function MenuSection({label, children}: {label: string; children: ReactNode}) {
  return (
    <div className="border-b border-white/[0.07] py-2 last:border-b-0">
      <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
        {label}
      </p>
      <div>{children}</div>
    </div>
  );
}

function ChoiceRow({children}: {children: ReactNode}) {
  return (
    <div className="mx-2 mb-1 grid grid-cols-3 gap-1.5 rounded-lg bg-black/15 p-2">
      {children}
    </div>
  );
}

function MenuLink({
  href,
  close,
  ...props
}: {
  href: string;
  close: () => void;
  icon: ReactNode;
  color: MenuColor;
  title: string;
  desc?: string;
  badge?: string;
}) {
  return (
    <Link href={href} onClick={close} className="block">
      <MenuRow {...props} />
    </Link>
  );
}

function MenuButton({
  click,
  ...props
}: {
  click: () => void;
  icon: ReactNode;
  color: MenuColor;
  title: string;
  desc?: string;
  badge?: string;
}) {
  return (
    <button type="button" onClick={click} className="w-full text-left">
      <MenuRow {...props} />
    </button>
  );
}

function MenuRow({
  icon,
  color,
  title,
  desc,
  badge,
}: {
  icon: ReactNode;
  color: MenuColor;
  title: string;
  desc?: string;
  badge?: string;
}) {
  const colors: Record<MenuColor, string> = {
    blue: 'bg-blue-500/10 text-blue-400',
    purple: 'bg-purple-500/10 text-purple-300',
    cyan: 'bg-cyan-500/10 text-cyan-400',
  };
  return (
    <div className="group flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 transition-colors duration-150 hover:bg-white/[0.07]">
      <span
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg [&>svg]:h-4 [&>svg]:w-4 ${colors[color]}`}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-white">
          {title}
        </span>
        {desc ? (
          <span className="hidden truncate text-xs text-slate-400 sm:block">
            {desc}
          </span>
        ) : null}
      </span>
      {badge ? (
        <span className="min-w-5 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-center text-[10px] font-bold text-amber-300">
          {badge}
        </span>
      ) : null}
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-500 transition-all duration-200 group-hover:translate-x-1 group-hover:text-white" />
    </div>
  );
}

function planLabel(value: string) {
  const plan = String(value || 'free').toLowerCase();
  if (plan === 'enterprise') return 'Enterprise Plan';
  if (plan === 'elite') return 'Elite Plan';
  if (plan === 'basic' || plan === 'pro' || plan === 'professional')
    return 'Premium Plan';
  return 'Free Plan';
}

function planBadgeClass(value: string) {
  const plan = String(value || 'free').toLowerCase();
  if (plan === 'enterprise') {
    return 'border-amber-400/35 bg-amber-400/10 text-amber-300';
  }
  if (plan === 'elite') {
    return 'border-purple-400/35 bg-purple-500/15 text-purple-300';
  }
  if (plan === 'basic' || plan === 'pro' || plan === 'professional') {
    return 'border-blue-400/35 bg-blue-500/15 text-blue-300';
  }
  return 'border-slate-400/25 bg-slate-400/10 text-slate-300';
}

function formatBytes(value: number) {
  if (!value) return '0 GB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(value) / Math.log(1024)),
  );
  const amount = value / 1024 ** index;
  return `${amount.toFixed(amount >= 10 || Number.isInteger(amount) ? 0 : 1)} ${
    units[index]
  }`;
}

function title(value: string) {
  return String(value).replace(/\b\w/g, char => char.toUpperCase());
}

function applyAppearanceToDocument(mode: string) {
  const root = document.documentElement;
  root.classList.remove('light', 'dark');
  const resolved =
    mode === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : mode;
  root.classList.add(resolved);
  root.dataset.theme = mode;
}

function readError(error: any, fallback: string) {
  const raw = error instanceof Error ? error.message : '';
  try {
    return JSON.parse(raw)?.error || fallback;
  } catch {
    return raw || fallback;
  }
}
