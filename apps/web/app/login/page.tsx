'use client';

import React, {Suspense, useEffect, useMemo, useState} from 'react';
import {useRouter, useSearchParams} from 'next/navigation';
import {
  Cloud,
  Lock,
  ShieldCheck,
  Search,
  Database,
  Globe,
  Eye,
  Fingerprint,
  MonitorSmartphone,
  Moon,
  Sun,
  CheckCircle2,
  KeyRound,
  Mail,
  Apple,
} from 'lucide-react';

import {loginWithPreference, sessionStore} from '../../lib/auth';

type LocaleCode = 'en' | 'fr' | 'es' | 'pt' | 'de';

const DEMO_EMAIL = 'jwonder@isavecloud.com';
const DEMO_PASSWORD = 'Etikese86';

const languageOptions: Array<{code: LocaleCode; label: string}> = [
  {code: 'en', label: 'English'},
  {code: 'fr', label: 'Francais'},
  {code: 'es', label: 'Espanol'},
  {code: 'pt', label: 'Portugues'},
  {code: 'de', label: 'Deutsch'},
];

function getDashboardRouteForPlan(_plan: string | undefined): string {
  return '/dashboard';
}

const localeText = {
  en: {
    welcomeBack: 'Welcome Back',
    signInTo: 'Sign in to your iSaveCloud account',
    email: 'Email Address',
    password: 'Password',
    remember: 'Remember me',
    forgot: 'Forgot Password?',
    signIn: 'Sign In',
    orContinue: 'or continue with',
    passkey: 'Sign in with Passkey',
    biometric: 'Use Face ID / Touch ID',
    noAccount: 'Don’t have an account?',
    createAccount: 'Create Account',
  },
  fr: {
    welcomeBack: 'Bon retour',
    signInTo: 'Connectez-vous a votre compte iSaveCloud',
    email: 'Adresse e-mail',
    password: 'Mot de passe',
    remember: 'Se souvenir de moi',
    forgot: 'Mot de passe oublie ?',
    signIn: 'Se connecter',
    orContinue: 'ou continuer avec',
    passkey: 'Se connecter avec Passkey',
    biometric: 'Utiliser Face ID / Touch ID',
    noAccount: 'Vous n’avez pas de compte ?',
    createAccount: 'Creer un compte',
  },
  es: {
    welcomeBack: 'Bienvenido de nuevo',
    signInTo: 'Inicia sesion en tu cuenta de iSaveCloud',
    email: 'Correo electronico',
    password: 'Contrasena',
    remember: 'Recordarme',
    forgot: 'Olvidaste tu contrasena?',
    signIn: 'Iniciar sesion',
    orContinue: 'o continuar con',
    passkey: 'Iniciar con Passkey',
    biometric: 'Usar Face ID / Touch ID',
    noAccount: 'No tienes una cuenta?',
    createAccount: 'Crear cuenta',
  },
  pt: {
    welcomeBack: 'Bem-vindo de volta',
    signInTo: 'Entre na sua conta iSaveCloud',
    email: 'Endereco de e-mail',
    password: 'Senha',
    remember: 'Lembrar de mim',
    forgot: 'Esqueceu a senha?',
    signIn: 'Entrar',
    orContinue: 'ou continuar com',
    passkey: 'Entrar com Passkey',
    biometric: 'Usar Face ID / Touch ID',
    noAccount: 'Nao tem uma conta?',
    createAccount: 'Criar conta',
  },
  de: {
    welcomeBack: 'Willkommen zuruck',
    signInTo: 'Melden Sie sich bei Ihrem iSaveCloud-Konto an',
    email: 'E-Mail-Adresse',
    password: 'Passwort',
    remember: 'Angemeldet bleiben',
    forgot: 'Passwort vergessen?',
    signIn: 'Anmelden',
    orContinue: 'oder weiter mit',
    passkey: 'Mit Passkey anmelden',
    biometric: 'Face ID / Touch ID verwenden',
    noAccount: 'Noch kein Konto?',
    createAccount: 'Konto erstellen',
  },
};

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [language, setLanguage] = useState<LocaleCode>('en');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [authStatus, setAuthStatus] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const t = useMemo(() => localeText[language], [language]);
  const redirectTo = searchParams.get('redirectTo');

  useEffect(() => {
    const destinations = ['/dashboard'];

    for (const destination of destinations) {
      router.prefetch(destination);
    }

    if (redirectTo) {
      router.prefetch(redirectTo);
    }
  }, [redirectTo, router]);

  const handleEmailPasswordSignIn = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();

    if (isSigningIn) {
      return;
    }

    if (!email.trim() || !password.trim()) {
      setAuthStatus('Enter email and password to continue.');
      return;
    }

    try {
      setIsSigningIn(true);
      setAuthStatus('Signing in...');
      const session = await loginWithPreference(
        email.trim(),
        password,
        rememberMe,
      );
      sessionStore.save(session, rememberMe ? 'local' : 'session');
      setAuthStatus('Sign in successful. Redirecting to dashboard...');
      router.replace(
        redirectTo ||
          getDashboardRouteForPlan(session.user?.plan || session.user?.planId),
      );
    } catch (error) {
      setAuthStatus(error instanceof Error ? error.message : 'Sign in failed.');
      setIsSigningIn(false);
    }
  };

  const handleDemoSignIn = async () => {
    if (isSigningIn) {
      return;
    }

    try {
      setIsSigningIn(true);
      setEmail(DEMO_EMAIL);
      setPassword(DEMO_PASSWORD);
      setRememberMe(true);
      setAuthStatus('Signing in with demo account...');
      const session = await loginWithPreference(
        DEMO_EMAIL,
        DEMO_PASSWORD,
        true,
      );
      sessionStore.save(session, 'local');
      setAuthStatus('Demo sign in successful. Redirecting to dashboard...');
      router.replace(
        redirectTo ||
          getDashboardRouteForPlan(session.user?.plan || session.user?.planId),
      );
    } catch (error) {
      setAuthStatus(
        error instanceof Error ? error.message : 'Demo sign in failed.',
      );
      setIsSigningIn(false);
    }
  };

  const handleProviderSignIn = (provider: 'Google' | 'Apple' | 'Microsoft') => {
    setAuthStatus(
      `${provider} sign in is now active. Connect your auth endpoint next.`,
    );
  };

  const handlePasskeySignIn = async () => {
    if (
      typeof window === 'undefined' ||
      typeof window.PublicKeyCredential === 'undefined'
    ) {
      setAuthStatus('Passkey is not supported in this browser/device.');
      return;
    }

    setAuthStatus(
      'Passkey is available. Connect server challenge/verify endpoints to complete login.',
    );
  };

  const handleBiometricSignIn = async () => {
    if (
      typeof window === 'undefined' ||
      typeof window.PublicKeyCredential === 'undefined'
    ) {
      setAuthStatus(
        'Biometric sign in is not supported in this browser/device.',
      );
      return;
    }

    const isPlatformAvailable =
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    setAuthStatus(
      isPlatformAvailable
        ? 'Face ID / Touch ID is available. Connect WebAuthn endpoints to complete sign in.'
        : 'No platform biometric authenticator detected on this device.',
    );
  };

  return (
    <main
      className={`min-h-screen overflow-hidden p-3 text-slate-950 lg:h-screen lg:p-4 ${
        isDarkMode ? 'bg-[#030712]' : 'bg-[#0b0f1a]'
      }`}>
      <div
        className={`mx-auto flex h-[calc(100vh-1.5rem)] max-w-400 flex-col overflow-hidden rounded-none border shadow-[0_30px_90px_rgba(0,0,0,0.45)] lg:h-[calc(100vh-2rem)] ${
          isDarkMode
            ? 'border-white/10 bg-slate-900'
            : 'border-white/15 bg-white'
        }`}>
        <div className="grid min-h-0 flex-1 lg:grid-cols-[0.95fr_1.05fr]">
          {/* LEFT BRAND PANEL */}
          <section
            className={`relative overflow-y-auto px-10 py-8 ${
              isDarkMode
                ? 'bg-linear-to-br from-slate-900 via-slate-800 to-slate-900'
                : 'bg-linear-to-br from-[#dfe8f8] via-[#edf3ff] to-[#d8e6ff]'
            }`}>
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-14 items-center justify-center rounded-none bg-blue-600 text-white shadow-lg shadow-blue-600/30">
                <ShieldCheck size={25} />
              </div>
              <h1 className="text-2xl font-extrabold leading-tight">
                <span className="text-blue-600">iSave</span>Cloud
              </h1>
            </div>

            <div className="mt-8 inline-flex items-center gap-2 rounded-none border border-blue-200 bg-white/70 px-4 py-2 text-xs font-semibold text-blue-700 shadow-sm">
              <ShieldCheck size={16} />
              All Your Clouds. One Secure Home.
            </div>

            <h2
              className={`mt-5 whitespace-nowrap text-[32px] font-black leading-tight tracking-tight xl:text-[36px] ${
                isDarkMode ? 'text-slate-100' : 'text-slate-950'
              }`}>
              Secure Cloud <span className="text-blue-600">Intelligence</span>
            </h2>

            <p
              className={`mt-5 max-w-xl text-[15px] leading-6 ${
                isDarkMode ? 'text-slate-300' : 'text-slate-700'
              }`}>
              Protect your devices, preserve proof of ownership, and recover
              what matters with intelligent cloud security
            </p>

            <div className="mt-8 overflow-hidden rounded-none border border-blue-100/80 bg-white/30 shadow-sm">
              <img
                src="/securityfeatures.png"
                alt="Security features"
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
                <div className="text-xl font-black text-[#34a853]">G</div>
              </div>
              <div className="absolute right-[14%] top-[26%] flex h-12 w-12 items-center justify-center rounded-none bg-white/90 text-blue-600 shadow">
                <div className="h-6 w-6 rounded bg-[#0061ff]" />
              </div>
              <div className="absolute right-[16%] bottom-[18%] flex h-12 w-12 items-center justify-center rounded-none bg-white/90 text-blue-600 shadow">
                <Cloud size={24} />
              </div>
            </div>

            <div className="mt-4 rounded-none border border-white/70 bg-white/80 px-5 py-4 shadow-[0_10px_24px_rgba(15,23,42,0.10)]">
              <p className="text-center text-sm font-medium text-slate-700">
                Trusted by thousands of individuals and enterprises worldwide
              </p>

              <div className="mt-5 grid grid-cols-4 gap-3 text-center text-xs font-bold text-slate-700">
                <TrustBadge label="SOC 2" sub="TYPE II" />
                <TrustBadge label="GDPR" sub="COMPLIANT" />
                <TrustBadge label="ISO 27001" sub="CERTIFIED" />
                <TrustBadge label="HIPAA" sub="READY" />
              </div>
            </div>
          </section>

          {/* RIGHT AUTH PANEL */}
          <section
            className={`relative overflow-y-auto px-10 py-8 ${
              isDarkMode ? 'bg-[#111827]' : 'bg-[#f6f8fd]'
            }`}>
            <div className="flex justify-end gap-4">
              <button
                type="button"
                aria-label="Toggle theme"
                title="Toggle theme"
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
                  aria-label="Select language"
                  value={language}
                  onChange={event =>
                    setLanguage(event.target.value as LocaleCode)
                  }
                  className={`bg-transparent text-sm font-semibold outline-none ${
                    isDarkMode ? 'text-slate-100' : 'text-slate-900'
                  }`}>
                  {languageOptions.map(option => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </select>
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
                  {t.welcomeBack} 👋
                </h2>
                <p
                  className={`mt-1 text-sm ${
                    isDarkMode ? 'text-slate-300' : 'text-slate-600'
                  }`}>
                  {t.signInTo}
                </p>

                <form
                  className="mt-7 space-y-5"
                  onSubmit={handleEmailPasswordSignIn}>
                  <div>
                    <label
                      className={`text-xs font-bold ${
                        isDarkMode ? 'text-slate-200' : 'text-slate-900'
                      }`}>
                      {t.email}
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
                      {t.password}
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
                          showPassword ? 'Hide password' : 'Show password'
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
                      {t.remember}
                    </label>
                    <a
                      className="font-semibold text-blue-600"
                      href="/forgot-password">
                      {t.forgot}
                    </a>
                  </div>

                  <button
                    type="submit"
                    disabled={isSigningIn}
                    className="flex w-full items-center justify-center gap-2.5 rounded-none bg-blue-600 py-4 text-base font-bold text-white shadow-[0_8px_20px_rgba(37,99,235,0.35)] hover:bg-blue-700">
                    <Lock size={18} />
                    {isSigningIn ? 'Signing In...' : t.signIn}
                  </button>

                  <button
                    type="button"
                    onClick={handleDemoSignIn}
                    disabled={isSigningIn}
                    className={`flex w-full items-center justify-center gap-2.5 rounded-none border py-3.5 text-sm font-semibold ${
                      isDarkMode
                        ? 'border-blue-500/50 bg-blue-500/10 text-blue-100 hover:bg-blue-500/20'
                        : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                    }`}>
                    <ShieldCheck size={18} />
                    Use Demo Account
                  </button>
                </form>

                {authStatus ? (
                  <p
                    className={`mt-4 text-xs font-medium ${
                      isDarkMode ? 'text-emerald-300' : 'text-emerald-700'
                    }`}>
                    {authStatus}
                  </p>
                ) : null}

                <div
                  className={`my-8 flex items-center gap-4 text-xs ${
                    isDarkMode ? 'text-slate-400' : 'text-slate-500'
                  }`}>
                  <div className="h-px flex-1 bg-slate-200" />
                  {t.orContinue}
                  <div className="h-px flex-1 bg-slate-200" />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <Social
                    label="Google"
                    icon={
                      <span className="text-[22px] font-black text-[#ea4335]">
                        G
                      </span>
                    }
                    onClick={() => handleProviderSignIn('Google')}
                  />
                  <Social
                    label="Apple"
                    icon={<Apple size={20} />}
                    onClick={() => handleProviderSignIn('Apple')}
                  />
                  <Social
                    label="Microsoft"
                    icon={
                      <span className="grid grid-cols-2 gap-0.5">
                        <span className="h-2.5 w-2.5 bg-[#f25022]" />
                        <span className="h-2.5 w-2.5 bg-[#7fba00]" />
                        <span className="h-2.5 w-2.5 bg-[#00a4ef]" />
                        <span className="h-2.5 w-2.5 bg-[#ffb900]" />
                      </span>
                    }
                    onClick={() => handleProviderSignIn('Microsoft')}
                  />
                </div>

                <button
                  type="button"
                  onClick={handlePasskeySignIn}
                  className={`mt-3 flex w-full items-center justify-center gap-2.5 rounded-none border py-3.5 text-sm font-semibold ${
                    isDarkMode
                      ? 'border-slate-700 text-slate-100'
                      : 'border-slate-200 text-slate-900'
                  }`}>
                  <KeyRound size={18} />
                  {t.passkey}
                </button>

                <button
                  type="button"
                  onClick={handleBiometricSignIn}
                  className="mt-3 flex w-full items-center justify-center gap-2.5 rounded-none border border-blue-200 bg-blue-50 py-3.5 text-sm font-semibold text-blue-700">
                  <Fingerprint size={20} />
                  {t.biometric}
                </button>

                <p
                  className={`mt-8 text-center text-sm ${
                    isDarkMode ? 'text-slate-300' : 'text-slate-600'
                  }`}>
                  {t.noAccount}{' '}
                  <a href="/register" className="font-bold text-blue-600">
                    {t.createAccount}
                  </a>
                </p>
              </div>

              <aside className="space-y-4">
                <SideCard
                  icon={<ShieldCheck />}
                  title="Secure Access"
                  text="Advanced encryption and zero-knowledge architecture"
                />
                <SideCard
                  icon={<Search />}
                  title="AI Smart Search"
                  text="Find anything instantly with AI-powered search"
                />
                <SideCard
                  icon={<Database />}
                  title="All Your Clouds"
                  text="Connect and manage multiple cloud accounts"
                />
                <SideCard
                  icon={<Cloud />}
                  title="Access Anywhere"
                  text="Web, desktop, and mobile. Always in sync."
                />

                <div className="rounded-none border border-slate-200 bg-white p-5 shadow-[0_6px_16px_rgba(15,23,42,0.06)]">
                  <h3 className="text-sm font-extrabold text-blue-700">
                    New to iSaveCloud?
                  </h3>
                  <p className="mt-3 text-xs text-slate-600">
                    Create an account and get
                  </p>

                  <div className="mt-5 space-y-3 text-xs font-medium">
                    {[
                      '5GB Free Storage',
                      'Secure Vault',
                      'AI File Management',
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
                    Create Free Account
                  </a>
                </div>
              </aside>
            </div>

            <div className="mt-8 grid grid-cols-4 gap-3.5">
              <BottomStat
                icon={<ShieldCheck />}
                title="Multi-Factor Authentication"
              />
              <BottomStat
                icon={<MonitorSmartphone />}
                title="Device Protection"
              />
              <BottomStat icon={<Lock />} title="Encrypted Transmission" />
              <BottomStat icon={<Eye />} title="24/7 Security Monitoring" />
            </div>
          </section>
        </div>

        <footer className="flex shrink-0 items-center justify-between bg-[#060f29] px-10 py-3 text-white">
          <div className="flex items-center gap-4">
            <ShieldCheck className="text-blue-400" size={18} />
            <div>
              <p className="text-sm font-bold">
                Your data is yours. We protect it.
              </p>
              <p className="text-xs text-slate-400">
                iSaveCloud never sells your data. Ever.
              </p>
            </div>
          </div>

          <div className="flex gap-6 text-xs text-slate-300">
            <a href="#">Security</a>
            <a href="#">Privacy</a>
            <a href="#">Terms</a>
            <a href="#">Help Center</a>
            <span>© 2024 iSaveCloud. All rights reserved.</span>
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

function TrustBadge({label, sub}: {label: string; sub: string}) {
  return (
    <div className="rounded-none bg-white/90 p-3 shadow-sm">
      <ShieldCheck className="mx-auto mb-1 text-blue-600" size={18} />
      <p>{label}</p>
      <p className="text-[10px] text-slate-500">{sub}</p>
    </div>
  );
}

function Social({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center justify-center gap-2 rounded-none border border-slate-200 py-3 text-sm font-semibold shadow-sm hover:bg-slate-50">
      {icon}
      {label}
    </button>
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
