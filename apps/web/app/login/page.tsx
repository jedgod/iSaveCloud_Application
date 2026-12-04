'use client';

import React, {Suspense, useEffect, useState} from 'react';
import {useRouter, useSearchParams} from 'next/navigation';
import {
  Cloud,
  Lock,
  ShieldCheck,
  Search,
  Database,
  Globe,
  Eye,
  MonitorSmartphone,
  Moon,
  Sun,
  CheckCircle2,
  Mail,
} from 'lucide-react';

import {completeMfaLogin, loginWithPreference, MfaRequiredError, sessionStore} from '../../lib/auth';
import {isPlausibleMfaCode, normalizeMfaCode, type MfaChallenge} from '../../lib/mfa-login';
import {useI18n} from '@/components/i18n-provider';

function getDashboardRouteForRole(role: string | undefined): string {
  if (String(role || '').toUpperCase() === 'STAFF') return '/staff/dashboard';
  return ['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'].includes(String(role || '').toUpperCase())
    ? '/admin/dashboard' : '/dashboard';
}

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isDarkMode, setIsDarkMode] = useState(false);
  const {t, locale, setLocale, locales} = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [authStatus, setAuthStatus] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallenge | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const candidate = searchParams.get('redirectTo') || searchParams.get('next');
  const redirectTo =
    candidate?.startsWith('/') &&
    !candidate.startsWith('//') &&
    !/[\\\s]/.test(candidate)
      ? candidate
      : null;

  useEffect(() => {
    const destinations = ['/dashboard'];

    for (const destination of destinations) {
      router.prefetch(destination);
    }

    if (redirectTo) {
      router.prefetch(redirectTo);
    }
  }, [redirectTo, router]);

  const finishSignIn = (session: Awaited<ReturnType<typeof loginWithPreference>>) => {
    sessionStore.save(session, rememberMe ? 'local' : 'session');
    setAuthStatus(t('login.signInSuccess'));
    const requestedDestination =
      redirectTo?.startsWith('/') && !redirectTo.startsWith('//') && !/[\\\s]/.test(redirectTo)
        && !(redirectTo === '/dashboard' && getDashboardRouteForRole(session.user?.role) !== '/dashboard')
        ? redirectTo
        : null;
    window.location.assign(
      requestedDestination || getDashboardRouteForRole(session.user?.role),
    );
  };

  const handleMfaSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSigningIn || !mfaChallenge) return;
    const code = normalizeMfaCode(mfaCode);
    if (!isPlausibleMfaCode(code)) {
      setAuthStatus('Enter the 6-digit code from your authenticator app, or a recovery code.');
      return;
    }
    try {
      setIsSigningIn(true);
      setAuthStatus('Verifying...');
      const session = await completeMfaLogin(mfaChallenge.challengeToken, code, rememberMe);
      setMfaCode('');
      setMfaChallenge(null);
      finishSignIn(session);
    } catch (error) {
      setMfaCode('');
      setAuthStatus(error instanceof Error ? error.message : t('login.signInFailed'));
      setIsSigningIn(false);
    }
  };

  const cancelMfa = () => {
    setMfaChallenge(null);
    setMfaCode('');
    setPassword('');
    setAuthStatus('');
  };

  const handleEmailPasswordSignIn = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();

    if (isSigningIn) {
      return;
    }

    if (!email.trim() || !password.trim()) {
      setAuthStatus(t('login.enterCredentials'));
      return;
    }

    try {
      setIsSigningIn(true);
      setAuthStatus(t('login.signingIn'));
      const session = await loginWithPreference(
        email.trim(),
        password,
        rememberMe,
      );
      finishSignIn(session);
    } catch (error) {
      if (error instanceof MfaRequiredError) {
        setPassword(''); // the challenge token now carries the first factor; the password is not kept in the page
        setMfaChallenge(error.challenge);
        setAuthStatus('');
        setIsSigningIn(false);
        return;
      }
      setAuthStatus(
        error instanceof Error ? error.message : t('login.signInFailed'),
      );
      setIsSigningIn(false);
    }
  };

  return (
    <main
      className={`min-h-screen overflow-hidden p-3 text-slate-950 lg:h-screen lg:p-4 ${
        isDarkMode ? 'bg-[#030712]' : 'bg-[#0b0f1a]'
      }`}>
      <div
        className={`mx-auto flex min-h-[calc(100dvh-1.5rem)] max-w-400 flex-col overflow-hidden rounded-none border shadow-[0_30px_90px_rgba(0,0,0,0.45)] lg:h-[calc(100vh-2rem)] lg:min-h-0 ${
          isDarkMode
            ? 'border-white/10 bg-slate-900'
            : 'border-white/15 bg-white'
        }`}>
        <div className="grid min-h-0 flex-1 lg:grid-cols-[0.95fr_1.05fr]">
          {/* LEFT BRAND PANEL */}
          <section
            className={`relative hidden overflow-y-auto px-10 py-8 lg:block ${
              isDarkMode
                ? 'bg-linear-to-br from-slate-900 via-slate-800 to-slate-900'
                : 'bg-linear-to-br from-[#dfe8f8] via-[#edf3ff] to-[#d8e6ff]'
            }`}>
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-14 items-center justify-center rounded-none bg-blue-600 text-white shadow-lg shadow-blue-600/30">
                <ShieldCheck size={25} />
              </div>
              <h1 className="text-2xl font-extrabold leading-tight">
                <span className="text-blue-600">{t('web.login.isave')}</span>
                {t('web.login.cloud')}
              </h1>
            </div>

            <div className="mt-8 inline-flex items-center gap-2 rounded-none border border-blue-200 bg-white/70 px-4 py-2 text-xs font-semibold text-blue-700 shadow-sm">
              <ShieldCheck size={16} />
              {t('web.login.allYourCloudsOneSecure')}
            </div>

            <h2
              className={`mt-5 whitespace-nowrap text-[32px] font-black leading-tight tracking-tight xl:text-[36px] ${
                isDarkMode ? 'text-slate-100' : 'text-slate-950'
              }`}>
              {t('web.login.secureCloud')}{' '}
              <span className="text-blue-600">
                {t('web.login.intelligence')}
              </span>
            </h2>

            <p
              className={`mt-5 max-w-xl text-[15px] leading-6 ${
                isDarkMode ? 'text-slate-300' : 'text-slate-700'
              }`}>
              {t('web.login.protectYourDevicesPreserveProof')}
            </p>

            <div className="mt-8 overflow-hidden rounded-none border border-blue-100/80 bg-white/30 shadow-sm">
              <img
                src="/securityfeatures.png"
                alt={t('web.login.securityFeatures')}
                className="w-full object-cover"
              />
            </div>

            <div className="relative mt-7 h-72 overflow-hidden rounded-none border border-white/80 bg-linear-to-t from-[#a8c2ff] to-[#e6f0ff] shadow-[0_12px_30px_rgba(37,99,235,0.22)]">
              <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1519681393784-d120267933ba?q=80&w=1800&auto=format&fit=crop')] bg-cover bg-center" />
              <div className="absolute inset-0 bg-linear-to-t from-blue-100/80 to-transparent" />

              <div className="absolute left-1/2 top-[56%] h-36 w-36 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70 bg-blue-600/85 shadow-2xl shadow-blue-700/35 backdrop-blur" />
              <div className="absolute left-1/2 top-[56%] flex h-36 w-36 -translate-x-1/2 -translate-y-1/2 items-center justify-center text-white">
                <ShieldCheck size={72} />
              </div>

              <div className="absolute left-[17%] top-[14%] flex h-12 w-12 items-center justify-center rounded-none bg-white/90 text-blue-600 shadow">
                <div className="text-xl font-black text-[#34a853]">
                  {t('web.login.g')}
                </div>
              </div>
              <div className="absolute right-[14%] top-[26%] flex h-12 w-12 items-center justify-center rounded-none bg-white/90 text-blue-600 shadow">
                <div className="h-6 w-6 rounded bg-[#0061ff]" />
              </div>
              <div className="absolute right-[16%] bottom-[18%] flex h-12 w-12 items-center justify-center rounded-none bg-white/90 text-blue-600 shadow">
                <Cloud size={24} />
              </div>
            </div>
          </section>

          {/* RIGHT AUTH PANEL */}
          <section
            className={`relative px-5 py-6 sm:px-10 lg:overflow-y-auto lg:py-8 ${
              isDarkMode ? 'bg-[#111827]' : 'bg-[#f6f8fd]'
            }`}>
            <div className="flex items-center justify-between gap-4">
              {/* Fallback: leave the sign-in page and return to the public home page. */}
              <a
                href="/"
                className={`flex items-center gap-2 rounded-none border px-4 py-2.5 text-sm font-semibold shadow-sm transition ${
                  isDarkMode
                    ? 'border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700'
                    : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                }`}>
                <span aria-hidden="true">←</span> Back to home
              </a>
              <div className="flex gap-4">
              <button
                type="button"
                aria-label={t('login.toggleTheme')}
                title={t('login.toggleTheme')}
                onClick={() => setIsDarkMode(prev => !prev)}
                className={`flex items-center gap-2 rounded-none border px-4 py-2.5 shadow-sm ${
                  isDarkMode
                    ? 'border-slate-700 bg-slate-800 text-slate-100'
                    : 'border-slate-200 bg-white text-slate-900'
                }`}>
                <Sun
                  size={18}
                  className={isDarkMode ? 'text-slate-400' : 'text-amber-500'}
                />
                <Moon
                  size={18}
                  className={isDarkMode ? 'text-blue-300' : 'text-slate-400'}
                />
              </button>
              <div
                className={`flex items-center gap-3 rounded-none border px-4 py-2.5 shadow-sm ${
                  isDarkMode
                    ? 'border-slate-700 bg-slate-800 text-slate-100'
                    : 'border-slate-200 bg-white text-slate-900'
                }`}>
                <Globe size={18} />
                <select
                  aria-label={t('language.select')}
                  value={locale}
                  onChange={event => setLocale(event.target.value)}
                  className={`bg-transparent text-sm font-semibold outline-none ${
                    isDarkMode ? 'text-slate-100' : 'text-slate-900'
                  }`}>
                  {locales.map(option => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              </div>
            </div>

            <div className="mt-8 grid gap-6 xl:grid-cols-[1fr_250px]">
              <div
                className={`rounded-none border p-8 shadow-[0_8px_22px_rgba(15,23,42,0.08)] ${
                  isDarkMode
                    ? 'border-slate-700 bg-slate-900'
                    : 'border-slate-200 bg-white'
                }`}>
                <h2
                  className={`text-2xl font-extrabold leading-tight ${
                    isDarkMode ? 'text-white' : 'text-slate-900'
                  }`}>
                  {t('login.welcomeBack')} 👋
                </h2>
                <p
                  className={`mt-1 text-sm ${
                    isDarkMode ? 'text-slate-300' : 'text-slate-600'
                  }`}>
                  {t('login.signInTo')}
                </p>

                {mfaChallenge ? (
                  <form
                    className="mt-7 space-y-5"
                    aria-label="Two-step verification"
                    onSubmit={handleMfaSubmit}>
                    <p className={`text-sm ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>
                      Enter the 6-digit code from your authenticator app, or one of your recovery codes.
                    </p>
                    <div>
                      <label
                        htmlFor="mfa-code"
                        className={`text-xs font-bold ${isDarkMode ? 'text-slate-200' : 'text-slate-900'}`}>
                        Verification code
                      </label>
                      <input
                        id="mfa-code"
                        name="mfa-code"
                        autoFocus
                        autoComplete="one-time-code"
                        inputMode="text"
                        maxLength={40}
                        value={mfaCode}
                        onChange={event => setMfaCode(event.target.value)}
                        placeholder="123456"
                        className={`mt-2 w-full rounded-none border px-4 py-3.5 outline-none ${
                          isDarkMode
                            ? 'border-slate-700 bg-slate-800 text-white placeholder:text-slate-400'
                            : 'border-slate-200 bg-white text-slate-900'
                        }`}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isSigningIn}
                      className="flex w-full items-center justify-center gap-2.5 rounded-none bg-blue-600 py-4 text-base font-bold text-white shadow-[0_8px_20px_rgba(37,99,235,0.35)] hover:bg-blue-700">
                      <ShieldCheck size={18} />
                      {isSigningIn ? 'Verifying...' : 'Verify and sign in'}
                    </button>
                    <button
                      type="button"
                      onClick={cancelMfa}
                      className="w-full text-sm font-semibold text-blue-600">
                      Use a different account
                    </button>
                  </form>
                ) : (
                <form
                  className="mt-7 space-y-5"
                  onSubmit={handleEmailPasswordSignIn}>
                  <div>
                    <label
                      className={`text-xs font-bold ${
                        isDarkMode ? 'text-slate-200' : 'text-slate-900'
                      }`}>
                      {t('login.email')}
                    </label>
                    <div
                      className={`mt-2 flex items-center gap-3 rounded-none border px-4 py-3.5 ${
                        isDarkMode
                          ? 'border-slate-700 bg-slate-800'
                          : 'border-slate-200 bg-white'
                      }`}>
                      <Mail
                        size={20}
                        className={
                          isDarkMode ? 'text-slate-300' : 'text-slate-500'
                        }
                      />
                      <input
                        className={`w-full bg-transparent outline-none ${
                          isDarkMode
                            ? 'text-white placeholder:text-slate-400'
                            : 'text-slate-900'
                        }`}
                        placeholder="user@email.com"
                        type="email"
                        value={email}
                        onChange={event => setEmail(event.target.value)}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      className={`text-xs font-bold ${
                        isDarkMode ? 'text-slate-200' : 'text-slate-900'
                      }`}>
                      {t('login.password')}
                    </label>
                    <div
                      className={`mt-2 flex items-center gap-3 rounded-none border px-4 py-3.5 ${
                        isDarkMode
                          ? 'border-slate-700 bg-slate-800'
                          : 'border-slate-200 bg-white'
                      }`}>
                      <Lock
                        size={20}
                        className={
                          isDarkMode ? 'text-slate-300' : 'text-slate-500'
                        }
                      />
                      <input
                        className={`w-full bg-transparent outline-none ${
                          isDarkMode
                            ? 'text-white placeholder:text-slate-400'
                            : 'text-slate-900'
                        }`}
                        placeholder="••••••••••••"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={event => setPassword(event.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(prev => !prev)}
                        aria-label={
                          showPassword
                            ? t('login.hidePassword')
                            : t('login.showPassword')
                        }
                        className="shrink-0 text-slate-500 transition hover:text-slate-900">
                        <Eye
                          size={20}
                          className={
                            isDarkMode ? 'text-slate-300' : 'text-slate-500'
                          }
                        />
                      </button>
                    </div>
                  </div>

                  <div
                    className={`flex items-center justify-between text-xs ${
                      isDarkMode ? 'text-slate-300' : 'text-slate-700'
                    }`}>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={event => setRememberMe(event.target.checked)}
                      />
                      {t('login.remember')}
                    </label>
                    <a
                      className="font-semibold text-blue-600"
                      href="/forgot-password">
                      {t('login.forgot')}
                    </a>
                  </div>

                  <button
                    type="submit"
                    disabled={isSigningIn}
                    className="flex w-full items-center justify-center gap-2.5 rounded-none bg-blue-600 py-4 text-base font-bold text-white shadow-[0_8px_20px_rgba(37,99,235,0.35)] hover:bg-blue-700">
                    <Lock size={18} />
                    {isSigningIn ? t('login.signingIn') : t('login.signIn')}
                  </button>
                </form>
                )}

                {authStatus ? (
                  <p
                    role="status"
                    aria-live="polite"
                    className={`mt-4 text-xs font-medium ${
                      isDarkMode ? 'text-emerald-300' : 'text-emerald-700'
                    }`}>
                    {authStatus}
                  </p>
                ) : null}

                <p
                  className={`mt-8 text-center text-sm ${
                    isDarkMode ? 'text-slate-300' : 'text-slate-600'
                  }`}>
                  {t('login.noAccount')}{' '}
                  <a href="/register" className="font-bold text-blue-600">
                    {t('login.createAccount')}
                  </a>
                </p>
              </div>

              <aside className="hidden space-y-4 xl:block">
                <SideCard
                  icon={<ShieldCheck />}
                  title={t('web.login.secureAccess')}
                  text={t('web.login.advancedEncryptionAndZeroKnowledge')}
                />
                <SideCard
                  icon={<Search />}
                  title={t('web.login.aiSmartSearch')}
                  text={t('web.login.findAnythingInstantlyWithAi')}
                />
                <SideCard
                  icon={<Database />}
                  title={t('web.login.allYourClouds')}
                  text={t('web.login.connectAndManageMultipleCloud')}
                />
                <SideCard
                  icon={<Cloud />}
                  title={t('web.login.accessAnywhere')}
                  text={t('web.login.webDesktopAndMobileAlways')}
                />

                <div className="rounded-none border border-slate-200 bg-white p-5 shadow-[0_6px_16px_rgba(15,23,42,0.06)]">
                  <h3 className="text-sm font-extrabold text-blue-700">
                    {t('web.login.newToIsavecloud')}
                  </h3>
                  <p className="mt-3 text-xs text-slate-600">
                    {t('web.login.createAnAccountAndGet')}
                  </p>

                  <div className="mt-5 space-y-3 text-xs font-medium">
                    {[
                      '5GB Free Storage',
                      'Secure Vault',
                      t('web.login.aiFileManagement'),
                      'Cross-Platform Access',
                    ].map(item => (
                      <div key={item} className="flex items-center gap-2">
                        <CheckCircle2 size={16} className="text-green-600" />
                        {item}
                      </div>
                    ))}
                  </div>

                  <a
                    href="/register"
                    className="mt-6 block rounded-none border border-blue-600 py-3 text-center text-sm font-semibold text-blue-700">
                    {t('web.login.createFreeAccount')}
                  </a>
                </div>
              </aside>
            </div>

            <div className="mt-8 grid grid-cols-2 gap-3.5 xl:grid-cols-4">
              <BottomStat
                icon={<ShieldCheck />}
                title={t('web.login.multiFactorAuthentication')}
              />
              <BottomStat
                icon={<MonitorSmartphone />}
                title={t('web.login.deviceProtection')}
              />
              <BottomStat
                icon={<Lock />}
                title={t('web.login.encryptedTransmission')}
              />
              <BottomStat
                icon={<Eye />}
                title={t('web.login.247SecurityMonitoring')}
              />
            </div>
          </section>
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-4 bg-[#060f29] px-5 py-3 text-white lg:px-10">
          <div className="flex items-center gap-4">
            <ShieldCheck className="text-blue-400" size={18} />
            <div>
              <p className="text-sm font-bold">
                {t('web.login.yourDataIsYoursWe')}
              </p>
              <p className="text-xs text-slate-400">
                {t('web.login.isavecloudNeverSellsYourData')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-300">
            <a href="/privacy">Privacy Policy</a>
            <a href="/terms">Terms of Service</a>
            <a href="/support">{t('web.login.helpCenter')}</a>
            <span>{t('web.login.2024IsavecloudAllRightsReserved')}</span>
          </div>
        </footer>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginPageContent />
    </Suspense>
  );
}

function SideCard({
  icon,
  title,
  text,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="rounded-none border border-slate-200 bg-white p-4 shadow-[0_4px_14px_rgba(15,23,42,0.06)]">
      <div className="flex gap-4">
        <div className="flex h-10 w-10 items-center justify-center rounded-none border bg-blue-50 text-blue-600">
          {icon}
        </div>
        <div>
          <h3 className="text-[13px] font-extrabold">{title}</h3>
          <p className="mt-1 text-xs leading-5 text-slate-600">{text}</p>
        </div>
      </div>
    </div>
  );
}

function BottomStat({icon, title}: {icon: React.ReactNode; title: string}) {
  return (
    <div className="flex items-center gap-3 rounded-none border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex h-9 w-9 items-center justify-center rounded-none border border-blue-100 text-blue-600">
        {icon}
      </div>
      <p className="text-xs font-bold leading-5 text-slate-800">{title}</p>
    </div>
  );
}
