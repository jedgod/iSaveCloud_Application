'use client';

import Link from 'next/link';
import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {
  Bell,
  Check,
  ChevronDown,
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

type MenuColor = 'blue' | 'purple' | 'cyan' | 'red';

/** `side`: which edge the sidebar holding this menu sits on, so the panel opens beside it. */
export function UserProfileDropdown({side = 'left'}: {side?: 'left' | 'right'} = {}) {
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
  const securityDot =
    user.security.score >= 90
      ? 'bg-emerald-400'
      : user.security.score >= 70
        ? 'bg-sky-400'
        : user.security.score > 0
          ? 'bg-amber-400'
          : 'bg-slate-500';
  const storagePercent = user.storage.totalBytes
    ? Math.min(100, Math.round((user.storage.usedBytes / user.storage.totalBytes) * 100))
    : 0;
  const closeMenu = () => setOpen(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex w-full items-center gap-2.5 rounded-xl px-1 py-1.5 text-left hover:bg-white/10">
        <Avatar user={user} small />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold leading-tight">{user.fullName}</p>
          <p className="truncate text-[10px] leading-tight text-slate-400">{user.email}</p>
        </div>
        <ChevronDown
          size={14}
          className={`shrink-0 transition ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Rendered at the top level of the page (a portal): inside the sidebar it sat below any sticky or z-indexed page content. */}
      {open
        ? createPortal(
            <div
              className="fixed inset-0 z-[99] bg-black/20 sm:bg-transparent"
              onMouseDown={event =>
                event.target === event.currentTarget && setOpen(false)
              }>
              <section
                role="dialog"
                aria-label={t('web.userProfileDropdown.accountMenu')}
                className={`fixed bottom-3 left-3 z-[100] flex max-h-[calc(100vh-24px)] w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-[#29445f] bg-[radial-gradient(circle_at_35%_0%,#10233b_0,#07182a_42%,#04111f_100%)] text-white shadow-[0_20px_60px_rgba(0,0,0,.6)] sm:w-[328px] ${side === 'right' ? 'md:left-auto md:right-[252px]' : 'md:left-[252px]'}`}>
                <header className="relative shrink-0 p-3 pb-2">
                  <div className="flex items-center gap-2.5 pr-14">
                    <Avatar user={user} />
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-sm font-bold leading-tight">
                        {user.fullName}
                      </h2>
                      <p className="truncate text-[11px] leading-tight text-slate-400">
                        {user.email}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span
                          className={`rounded border px-1.5 py-px font-semibold ${planBadgeClass(
                            user.planName,
                          )}`}>
                          {planLabel(user.planName)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            user.verified ? 'text-emerald-400' : 'text-amber-300'
                          }`}>
                          <ShieldCheck className="h-3 w-3" />
                          {user.verified
                            ? t('web.advanced.verified')
                            : loading
                              ? t('web.userProfileDropdown.checking')
                              : t('web.userProfileDropdown.emailNotVerified')}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="absolute right-1.5 top-1.5 flex items-center">
                    <button
                      type="button"
                      onClick={() => void refresh()}
                      aria-label={t('web.userProfileDropdown.refreshAccountSummary')}
                      title={t('web.userProfileDropdown.refreshAccountSummary')}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
                      <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={closeMenu}
                      aria-label={t('web.userProfileDropdown.closeAccountMenu')}
                      title={t('web.userProfileDropdown.closeAccountMenu')}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
                      <X size={15} />
                    </button>
                  </div>
                </header>

                <div className="grid shrink-0 grid-cols-[1.25fr_1.45fr_.7fr] gap-1.5 px-3">
                  <Stat label={t('web.files.security')}>
                    <span className="flex items-center gap-1.5">
                      <i className={`h-2 w-2 shrink-0 rounded-full ${securityDot}`} />
                      <span className="truncate">{securityStatus}</span>
                    </span>
                  </Stat>
                  <Stat label={t('web.backup.storage')}>
                    <span className="block truncate">
                      {formatBytes(user.storage.usedBytes)} / {formatBytes(user.storage.totalBytes)}
                    </span>
                    <span className="mt-1 block h-1 overflow-hidden rounded-full bg-white/10">
                      <span
                        className={`block h-full rounded-full ${storagePercent >= 90 ? 'bg-amber-400' : 'bg-blue-400'}`}
                        style={{width: `${Math.max(storagePercent, user.storage.usedBytes ? 2 : 0)}%`}}
                      />
                    </span>
                  </Stat>
                  <Stat label={t('web.userProfileDropdown.devices')}>
                    <span className="block truncate">{user.protectedDevices}</span>
                  </Stat>
                </div>

                <div
                  ref={menuBodyRef}
                  className="grid shrink-0 grid-cols-4 gap-1.5 px-3 pt-2">
                  <Tile
                    icon={<UserRound />}
                    color="blue"
                    label={t('web.userProfileDropdown.myProfile')}
                    href="/settings?tab=account&editProfile=1"
                    onClick={closeMenu}
                  />
                  <Tile
                    icon={<Settings />}
                    color="blue"
                    label={t('web.userProfileDropdown.accountSettings')}
                    href="/settings?tab=account"
                    onClick={closeMenu}
                  />
                  <Tile
                    icon={<Shield />}
                    color="blue"
                    label={t('web.userProfileDropdown.securityPrivacy')}
                    badge={user.security.score < 70}
                    href="/settings?tab=security"
                    onClick={closeMenu}
                  />
                  <Tile
                    icon={<CreditCard />}
                    color="blue"
                    label={t('web.userProfileDropdown.billingSubscription')}
                    href="/billing"
                    onClick={closeMenu}
                  />
                  <Tile
                    icon={<Bell />}
                    color="purple"
                    label={t('web.userProfileDropdown.notifications')}
                    href="/settings?tab=notifications"
                    onClick={closeMenu}
                  />
                  <Tile
                    icon={<Monitor />}
                    color="cyan"
                    label={t('web.settings.activeSessions')}
                    href="/settings?tab=security#active-sessions"
                    onClick={closeMenu}
                  />
                  <Tile
                    icon={switchingAccount ? <Loader2 className="animate-spin" /> : <UsersRound />}
                    color="purple"
                    label={switchingAccount ? t('web.userProfileDropdown.switchingAccount') : t('web.userProfileDropdown.switchAccount')}
                    disabled={switchingAccount || signingOut}
                    onClick={() => void switchAccount()}
                  />
                  <Tile
                    icon={signingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
                    color="red"
                    label={signingOut ? t('web.userProfileDropdown.signingOut') : t('web.userProfileDropdown.signOut')}
                    disabled={signingOut || switchingAccount}
                    onClick={() => void signOut()}
                  />
                </div>

                <div className="flex shrink-0 items-center gap-2 px-3 pb-3 pt-2">
                  <div
                    role="group"
                    aria-label={t('web.userProfileDropdown.appearance')}
                    className="flex shrink-0 overflow-hidden rounded-lg border border-white/10">
                    {(['light', 'dark', 'system'] as const).map(mode => (
                      <button
                        type="button"
                        key={mode}
                        aria-pressed={appearance === mode}
                        title={`${t('web.userProfileDropdown.appearance')}: ${title(mode)}`}
                        onClick={() => void applyAppearance(mode)}
                        className={`grid h-8 w-8 place-items-center transition-colors ${
                          appearance === mode
                            ? 'bg-purple-500/25 text-purple-200'
                            : 'text-slate-400 hover:bg-white/5 hover:text-white'
                        }`}>
                        {mode === 'light' ? (
                          <Sun className="h-3.5 w-3.5" />
                        ) : mode === 'dark' ? (
                          <Moon className="h-3.5 w-3.5" />
                        ) : (
                          <Monitor className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ))}
                  </div>
                  <label
                    title={t('language.title')}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2">
                    <Languages className="h-3.5 w-3.5 shrink-0 text-purple-300" />
                    <select
                      aria-label={t('language.title')}
                      value={language}
                      onChange={event => void applyLanguage(event.target.value)}
                      className="h-8 min-w-0 flex-1 bg-transparent text-[11px] text-white outline-none">
                      <option className="bg-[#071321]" value="en-US">{t('web.userProfileDropdown.englishUnitedStates')}</option>
                      <option className="bg-[#071321]" value="en-GB">{t('web.userProfileDropdown.englishUnitedKingdom')}</option>
                      <option className="bg-[#071321]" value="fr-FR">{t('web.userProfileDropdown.franAisFrance')}</option>
                      <option className="bg-[#071321]" value="es-ES">{t('web.userProfileDropdown.espaOlEspaA')}</option>
                      <option className="bg-[#071321]" value="de-DE">{t('web.userProfileDropdown.deutschDeutschland')}</option>
                      <option className="bg-[#071321]" value="pt-BR">{t('web.userProfileDropdown.portuguSBrasil')}</option>
                    </select>
                  </label>
                </div>
              </section>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function Avatar({user, small}: {user: ProfileSummary; small?: boolean}) {
  const {t} = useI18n();
  const size = small ? 'h-8 w-8 text-xs' : 'h-10 w-10 text-sm';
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
        <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border-2 border-[#07182b] bg-emerald-400 text-[#052116]">
          <Check size={9} />
        </span>
      ) : null}
    </div>
  );
}

function Stat({label, children}: {label: string; children: ReactNode}) {
  return (
    <div className="min-w-0 rounded-lg bg-white/[0.04] px-2 py-1.5">
      <p className="text-[10px] leading-tight text-slate-400">{label}</p>
      <div className="mt-0.5 text-[11px] font-bold leading-tight text-white">{children}</div>
    </div>
  );
}

const tileColors: Record<MenuColor, string> = {
  blue: 'bg-blue-500/10 text-blue-400',
  purple: 'bg-purple-500/10 text-purple-300',
  cyan: 'bg-cyan-500/10 text-cyan-400',
  red: 'bg-red-500/10 text-red-400',
};

/** One compact action: an icon over a short label. Works as a link or as a button. */
function Tile({
  icon,
  color,
  label,
  badge,
  href,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  color: MenuColor;
  label: string;
  badge?: boolean;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const danger = color === 'red';
  const className = `group relative flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.03] px-1 py-1.5 text-center transition-colors duration-150 disabled:opacity-60 ${
    danger
      ? 'hover:border-red-400/30 hover:bg-red-500/10'
      : 'hover:border-white/20 hover:bg-white/[0.08]'
  }`;
  const body = (
    <>
      <span
        className={`grid h-7 w-7 place-items-center rounded-md transition-transform duration-150 group-hover:scale-110 [&>svg]:h-4 [&>svg]:w-4 ${tileColors[color]}`}>
        {icon}
      </span>
      <span
        className={`line-clamp-2 text-[10px] font-semibold leading-tight ${
          danger ? 'text-red-300' : 'text-slate-200'
        }`}>
        {label}
      </span>
      {badge ? (
        <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_0_2px_#07182a]" />
      ) : null}
    </>
  );
  return href ? (
    <Link href={href} onClick={onClick} title={label} className={className}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onClick} disabled={disabled} title={label} className={className}>
      {body}
    </button>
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
