'use client';

import React, {FormEvent, useMemo, useState} from 'react';
import {useRouter, useSearchParams} from 'next/navigation';
import {
  Apple,
  BadgeCheck,
  Cloud,
  CloudCog,
  Eye,
  EyeOff,
  Fingerprint,
  Globe2,
  KeyRound,
  Languages,
  Lock,
  Mail,
  Microsoft,
  Moon,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Sun,
  UserPlus,
} from 'lucide-react';
import {authSessionStore, loginWithPassword} from '../../lib/auth-client';

const purposeFeatures = [
  {icon: ShieldCheck, title: 'End-to-End Encryption', text: 'Protect device IDs, vault files, and recovery evidence with enterprise-grade encryption.'},
  {icon: BadgeCheck, title: 'Zero Trust Security', text: 'Continuous verification for sign-in, vault access, device lock, and theft-response actions.'},
  {icon: Sparkles, title: 'AI-Powered Organization', text: 'Smart search, auto-tagging, recovery summaries, and file intelligence across your cloud.'},
  {icon: CloudCog, title: 'Multi-Cloud Integration', text: 'Connect Google Drive, Dropbox, iCloud, OneDrive, and local backup workflows.'},
  {icon: Lock, title: 'Secure Vault', text: 'Store IMEI, serial number, proof of ownership, private IDs, and sensitive files safely.'},
];

const sideCards = [
  {icon: Shield, title: 'Secure Access', text: 'Advanced encryption, 2FA, and zero-trust session controls.'},
  {icon: Search, title: 'AI Smart Search', text: 'Find device records, files, receipts, and recovery reports instantly.'},
  {icon: Cloud, title: 'All Your Clouds', text: 'Manage backup and file security from one protected workspace.'},
  {icon: Globe2, title: 'Access Anywhere', text: 'Web, desktop, and mobile access with protected sync.'},
];

const trustBadges = ['SOC 2 Type II', 'GDPR Ready', 'ISO 27001', 'HIPAA Aware'];

export default function LoginPage(): React.JSX.Element {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  const canSubmit = useMemo(() => email.includes('@') && password.length >= 8, [email, password]);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setMessage('');

    if (!canSubmit) {
      setMessage('Enter a valid email and a password with at least 8 characters.');
      return;
    }

    setLoading(true);
    try {
      const session = await loginWithPassword(email.trim(), password);
      authSessionStore.save(session, rememberMe);
      router.push(searchParams.get('next') || '/dashboard');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to sign in right now.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 p-3 text-slate-950">
      <div className="mx-auto min-h-[calc(100vh-1.5rem)] max-w-[1440px] overflow-hidden rounded-[2rem] border border-white/20 bg-white shadow-2xl">
        <div className="grid min-h-[calc(100vh-1.5rem)] grid-cols-1 lg:grid-cols-[0.95fr_1.2fr]">
          <section className="relative overflow-hidden bg-gradient-to-br from-blue-50 via-white to-sky-100 p-8 lg:p-11">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/25">
                <Cloud className="h-7 w-7" />
              </div>
              <span className="text-3xl font-black tracking-tight"><span className="text-blue-600">iSave</span>Cloud</span>
            </div>

            <div className="mt-12 inline-flex items-center gap-2 rounded-full border border-blue-100 bg-white/80 px-4 py-2 text-sm font-bold text-blue-700 shadow-sm">
              <Shield className="h-4 w-4" />
              All Your Clouds. One Secure Home.
            </div>

            <h1 className="mt-5 max-w-xl text-5xl font-black leading-[0.98] tracking-tight lg:text-6xl">
              Secure Cloud <span className="block text-blue-600">Intelligence</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-7 text-slate-700">
              Store, protect, and recover your device identity, backup files, vault records, and cloud documents with security controls built for iSaveCloud theft protection and digital recovery.
            </p>

            <div className="mt-7 space-y-4">
              {purposeFeatures.map(item => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="flex items-start gap-4">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-white text-blue-600 shadow-sm">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="font-extrabold text-slate-950">{item.title}</h2>
                      <p className="text-sm leading-5 text-slate-600">{item.text}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-9 rounded-3xl border border-white/70 bg-white/75 p-5 shadow-xl backdrop-blur">
              <p className="text-center text-sm font-semibold text-slate-700">Trusted security posture for personal and enterprise recovery workflows</p>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {trustBadges.map(badge => (
                  <div key={badge} className="flex items-center justify-center gap-2 rounded-2xl bg-blue-50 px-3 py-3 text-xs font-black uppercase text-slate-700">
                    <BadgeCheck className="h-4 w-4 text-blue-600" />
                    {badge}
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="relative flex flex-col bg-gradient-to-br from-white via-slate-50 to-blue-50/60 p-6 lg:p-8">
            <div className="mb-6 flex items-center justify-end gap-4">
              <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
                <button aria-label="Light mode" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><Sun className="h-4 w-4" /></button>
                <button aria-label="Dark mode" className="rounded-lg p-2 text-blue-600 hover:bg-blue-50"><Moon className="h-4 w-4" /></button>
              </div>
              <button className="inline-flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold shadow-sm">
                <Languages className="h-4 w-4" /> English
              </button>
            </div>

            <div className="grid flex-1 items-center gap-7 xl:grid-cols-[1fr_0.42fr]">
              <div className="mx-auto w-full max-w-[520px] rounded-3xl border border-slate-200 bg-white/95 p-8 shadow-xl shadow-blue-900/5">
                <div>
                  <h2 className="text-3xl font-black tracking-tight">Welcome Back 👋</h2>
                  <p className="mt-2 text-slate-600">Sign in to your iSaveCloud account</p>
                </div>

                <form className="mt-7 space-y-5" onSubmit={onSubmit}>
                  <Field label="Email Address">
                    <div className="relative">
                      <Mail className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="email"
                        value={email}
                        onChange={event => setEmail(event.target.value)}
                        placeholder="user@email.com"
                        className="w-full rounded-xl border border-slate-200 bg-white py-4 pl-12 pr-4 text-sm font-medium outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                        autoComplete="email"
                      />
                    </div>
                  </Field>

                  <Field label="Password">
                    <div className="relative">
                      <Lock className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={event => setPassword(event.target.value)}
                        placeholder="••••••••••••"
                        className="w-full rounded-xl border border-slate-200 bg-white py-4 pl-12 pr-12 text-sm font-medium outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                        autoComplete="current-password"
                      />
                      <button type="button" onClick={() => setShowPassword(value => !value)} className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-500">
                        {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                      </button>
                    </div>
                  </Field>

                  <div className="flex items-center justify-between text-sm">
                    <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                      <input type="checkbox" checked={rememberMe} onChange={event => setRememberMe(event.target.checked)} className="h-4 w-4 rounded border-slate-300" />
                      Remember me
                    </label>
                    <a href="/forgot-password" className="font-bold text-blue-600 hover:text-blue-700">Forgot Password?</a>
                  </div>

                  <button disabled={loading} className="inline-flex w-full items-center justify-center gap-3 rounded-xl bg-blue-600 px-5 py-4 font-black text-white shadow-lg shadow-blue-600/25 transition hover:bg-blue-700 disabled:bg-slate-300">
                    <KeyRound className="h-5 w-5" />
                    {loading ? 'Signing In...' : 'Sign In'}
                  </button>

                  {message ? <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">{message}</p> : null}
                </form>

                <div className="my-7 flex items-center gap-4 text-sm text-slate-500">
                  <span className="h-px flex-1 bg-slate-200" /> or continue with <span className="h-px flex-1 bg-slate-200" />
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <ProviderButton icon={<span className="text-xl font-black text-blue-600">G</span>} label="Google" />
                  <ProviderButton icon={<Apple className="h-5 w-5" />} label="Apple" />
                  <ProviderButton icon={<Microsoft className="h-5 w-5 text-blue-600" />} label="Microsoft" />
                </div>

                <div className="mt-4 grid gap-3">
                  <button className="inline-flex items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 font-bold hover:bg-slate-50">
                    <UserPlus className="h-5 w-5" /> Sign in with Passkey
                  </button>
                  <button className="inline-flex items-center justify-center gap-3 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 font-black text-blue-700 hover:bg-blue-100">
                    <Fingerprint className="h-5 w-5" /> Use Face ID / Touch ID
                  </button>
                </div>

                <p className="mt-7 text-center text-sm font-medium text-slate-600">
                  Don’t have an account? <a href="/register" className="font-black text-blue-600 hover:text-blue-700">Create Account</a>
                </p>
              </div>

              <aside className="hidden space-y-5 xl:block">
                <div className="space-y-1">
                  {sideCards.map(card => {
                    const Icon = card.icon;
                    return (
                      <article key={card.title} className="rounded-2xl border border-slate-100 bg-white/75 p-4 shadow-sm backdrop-blur">
                        <div className="flex gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-blue-600"><Icon className="h-5 w-5" /></div>
                          <div>
                            <h3 className="text-sm font-black">{card.title}</h3>
                            <p className="mt-1 text-sm leading-5 text-slate-600">{card.text}</p>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h3 className="font-black text-blue-700">New to iSaveCloud?</h3>
                  <p className="mt-3 text-sm leading-6 text-slate-600">Create an account and get secure device protection, encrypted vault, AI file management, and recovery-ready backup.</p>
                  <ul className="mt-4 space-y-2 text-sm font-semibold text-slate-700">
                    {['5GB Free Storage', 'Secure Device Vault', 'AI File Management', 'Cross-Platform Access'].map(item => <li key={item}>✓ {item}</li>)}
                  </ul>
                  <a href="/register" className="mt-5 inline-flex w-full justify-center rounded-xl border border-blue-600 px-4 py-3 text-sm font-black text-blue-600 hover:bg-blue-50">Create Free Account</a>
                </div>
              </aside>
            </div>

            <div className="mt-6 grid gap-3 text-xs font-bold text-slate-700 sm:grid-cols-4">
              {['Multi-Factor Authentication', 'Device Protection', 'Encrypted Transmission', '24/7 Security Monitoring'].map(item => <div key={item} className="rounded-2xl border border-slate-200 bg-white/80 p-4 text-center shadow-sm">{item}</div>)}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

function Field({label, children}: {label: string; children: React.ReactNode}) {
  return <label className="block space-y-2 text-sm font-black text-slate-800"><span>{label}</span>{children}</label>;
}

function ProviderButton({icon, label}: {icon: React.ReactNode; label: string}) {
  return <button className="inline-flex items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 font-black shadow-sm hover:bg-slate-50">{icon}{label}</button>;
}
