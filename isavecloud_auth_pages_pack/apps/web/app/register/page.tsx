'use client';

import React, {FormEvent, useMemo, useState} from 'react';
import {useRouter} from 'next/navigation';
import {
  ArrowRight,
  BadgeCheck,
  Cloud,
  Eye,
  EyeOff,
  Fingerprint,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import {authSessionStore, generateUserId, registerAccount} from '../../lib/auth-client';

type FormState = {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  country: string;
  password: string;
  confirmPassword: string;
  deviceName: string;
  platform: string;
  enable2FA: boolean;
  biometricReady: boolean;
  trustedDevice: boolean;
  locationConsent: boolean;
  remoteLockConsent: boolean;
  backupConsent: boolean;
  acceptTerms: boolean;
};

const initialForm: FormState = {
  userId: generateUserId(),
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  country: 'United States',
  password: '',
  confirmPassword: '',
  deviceName: '',
  platform: 'Android',
  enable2FA: true,
  biometricReady: true,
  trustedDevice: false,
  locationConsent: true,
  remoteLockConsent: true,
  backupConsent: true,
  acceptTerms: false,
};

const benefits = [
  'Encrypted device identity vault for IMEI, serial number, and proof of ownership.',
  'Theft-mode preparation for location alerts, remote lock workflows, and recovery reports.',
  'Secure cloud backup for files, IDs, receipts, contacts, and recovery evidence.',
  'AI search and organization across saved devices, cloud files, and vault records.',
];

export default function RegisterPage(): React.JSX.Element {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(initialForm);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  const passwordMismatch = form.password.length > 0 && form.confirmPassword.length > 0 && form.password !== form.confirmPassword;

  const canSubmit = useMemo(() => {
    return Boolean(
      form.firstName.trim() &&
      form.lastName.trim() &&
      form.email.includes('@') &&
      form.password.length >= 8 &&
      form.password === form.confirmPassword &&
      form.acceptTerms,
    );
  }, [form]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm(current => ({...current, [key]: value}));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setMessage('');

    if (!canSubmit) {
      setMessage('Complete all required fields, confirm your password, and accept the security terms.');
      return;
    }

    setLoading(true);
    try {
      const session = await registerAccount(form);
      authSessionStore.save(session, true);
      router.push('/dashboard');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to create account right now.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 p-3 text-slate-950">
      <div className="mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-7xl overflow-hidden rounded-[2rem] border border-white/20 bg-white shadow-2xl lg:grid-cols-[0.9fr_1.1fr]">
        <section className="relative overflow-hidden bg-gradient-to-br from-blue-700 via-blue-600 to-cyan-500 p-8 text-white lg:p-12">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-14 items-center justify-center rounded-2xl bg-white/15 backdrop-blur"><Cloud className="h-7 w-7" /></div>
            <span className="text-3xl font-black">iSaveCloud</span>
          </div>

          <h1 className="mt-12 max-w-xl text-5xl font-black leading-tight tracking-tight">Create your secure cloud protection account</h1>
          <p className="mt-5 max-w-xl text-lg leading-8 text-blue-50">
            iSaveCloud protects your phone, documents, device identifiers, and recovery evidence before loss or theft happens.
          </p>

          <div className="mt-8 space-y-4">
            {benefits.map(benefit => (
              <div key={benefit} className="flex gap-4 rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur">
                <BadgeCheck className="mt-1 h-5 w-5 shrink-0" />
                <p className="text-sm leading-6 text-blue-50">{benefit}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 rounded-3xl border border-white/20 bg-white/10 p-5 backdrop-blur">
            <p className="text-sm font-bold uppercase tracking-wide text-blue-100">Account includes</p>
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm font-black">
              <div className="rounded-2xl bg-white/15 p-4">5GB starter storage</div>
              <div className="rounded-2xl bg-white/15 p-4">1 device vault</div>
              <div className="rounded-2xl bg-white/15 p-4">Theft-mode setup</div>
              <div className="rounded-2xl bg-white/15 p-4">2FA ready</div>
            </div>
          </div>
        </section>

        <section className="bg-gradient-to-br from-white to-blue-50/70 p-6 lg:p-10">
          <div className="mx-auto max-w-3xl">
            <div className="mb-7 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-black uppercase tracking-wide text-blue-600">New User Registration</p>
                <h2 className="mt-2 text-4xl font-black tracking-tight">Create Account</h2>
                <p className="mt-2 text-slate-600">Your iSaveCloud User ID is generated automatically.</p>
              </div>
              <a href="/login" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-black text-blue-600 shadow-sm hover:bg-blue-50">Sign In</a>
            </div>

            <form onSubmit={onSubmit} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-blue-900/5 lg:p-8">
              <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
                <label className="text-sm font-black text-blue-800">Auto Generated User ID</label>
                <div className="mt-2 flex gap-3">
                  <input value={form.userId} readOnly className="flex-1 rounded-xl border border-blue-100 bg-white px-4 py-3 font-mono text-sm font-black text-slate-800" />
                  <button type="button" onClick={() => update('userId', generateUserId())} className="rounded-xl border border-blue-200 bg-white px-4 py-3 text-blue-600 hover:bg-blue-50" aria-label="Regenerate user ID"><RefreshCw className="h-5 w-5" /></button>
                </div>
              </div>

              <div className="mt-6 grid gap-4 md:grid-cols-2">
                <TextField icon={<User />} label="First Name" value={form.firstName} onChange={value => update('firstName', value)} />
                <TextField icon={<User />} label="Last Name" value={form.lastName} onChange={value => update('lastName', value)} />
                <TextField icon={<Mail />} label="Email Address" type="email" value={form.email} onChange={value => update('email', value)} />
                <TextField icon={<Phone />} label="Phone Number" value={form.phone} onChange={value => update('phone', value)} />

                <SelectField label="Country" value={form.country} onChange={value => update('country', value)} options={['United States', 'Canada', 'United Kingdom', 'Ghana', 'Nigeria', 'United Arab Emirates']} />
                <SelectField label="Primary Device Platform" value={form.platform} onChange={value => update('platform', value)} options={['Android', 'iOS', 'Windows', 'macOS']} />
                <TextField icon={<Smartphone />} label="Device Nickname" value={form.deviceName} onChange={value => update('deviceName', value)} placeholder="Jerry’s iPhone / Samsung S24" />

                <div className="md:col-span-2 grid gap-4 md:grid-cols-2">
                  <PasswordField label="Password" value={form.password} onChange={value => update('password', value)} visible={showPassword} setVisible={setShowPassword} />
                  <PasswordField label="Confirm Password" value={form.confirmPassword} onChange={value => update('confirmPassword', value)} visible={showPassword} setVisible={setShowPassword} />
                </div>
              </div>

              {passwordMismatch ? <p className="mt-3 text-sm font-bold text-red-600">Passwords do not match.</p> : null}

              <div className="mt-6 grid gap-3 md:grid-cols-2">
                <CheckRow checked={form.enable2FA} onChange={value => update('enable2FA', value)} icon={<ShieldCheck />} label="Enable two-factor authentication for recovery actions" />
                <CheckRow checked={form.biometricReady} onChange={value => update('biometricReady', value)} icon={<Fingerprint />} label="Prepare Face ID / Touch ID unlock" />
                <CheckRow checked={form.trustedDevice} onChange={value => update('trustedDevice', value)} icon={<Smartphone />} label="Trust this browser after verification" />
                <CheckRow checked={form.locationConsent} onChange={value => update('locationConsent', value)} icon={<ShieldCheck />} label="Allow location-based lost-device recovery when enabled" />
                <CheckRow checked={form.remoteLockConsent} onChange={value => update('remoteLockConsent', value)} icon={<Lock />} label="I understand remote lock depends on platform permissions" />
                <CheckRow checked={form.backupConsent} onChange={value => update('backupConsent', value)} icon={<Cloud />} label="Enable secure backup and recovery-copy workflows" />
              </div>

              <div className="mt-5">
                <CheckRow checked={form.acceptTerms} onChange={value => update('acceptTerms', value)} icon={<BadgeCheck />} label="I agree to iSaveCloud Terms, Privacy Policy, and secure device recovery policy" strong />
              </div>

              {message ? <p className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">{message}</p> : null}

              <button disabled={!canSubmit || loading} className="mt-6 inline-flex w-full items-center justify-center gap-3 rounded-2xl bg-blue-600 px-6 py-4 font-black text-white shadow-lg shadow-blue-600/25 transition hover:bg-blue-700 disabled:bg-slate-300">
                {loading ? 'Creating Account...' : 'Create iSaveCloud Account'} <ArrowRight className="h-5 w-5" />
              </button>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
}

function TextField({label, value, onChange, icon, type = 'text', placeholder}: {label: string; value: string; onChange: (value: string) => void; icon: React.ReactNode; type?: string; placeholder?: string}) {
  return (
    <label className="block space-y-2 text-sm font-black text-slate-800">
      <span>{label}</span>
      <div className="relative">
        <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">{React.cloneElement(icon as React.ReactElement, {className: 'h-5 w-5'})}</div>
        <input type={type} value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} className="w-full rounded-xl border border-slate-200 bg-white py-3.5 pl-12 pr-4 text-sm font-medium outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100" />
      </div>
    </label>
  );
}

function PasswordField({label, value, onChange, visible, setVisible}: {label: string; value: string; onChange: (value: string) => void; visible: boolean; setVisible: (value: boolean) => void}) {
  return (
    <label className="block space-y-2 text-sm font-black text-slate-800">
      <span>{label}</span>
      <div className="relative">
        <Lock className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input type={visible ? 'text' : 'password'} value={value} onChange={event => onChange(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white py-3.5 pl-12 pr-12 text-sm font-medium outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100" />
        <button type="button" onClick={() => setVisible(!visible)} className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-500">{visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}</button>
      </div>
    </label>
  );
}

function SelectField({label, value, onChange, options}: {label: string; value: string; onChange: (value: string) => void; options: string[]}) {
  return (
    <label className="block space-y-2 text-sm font-black text-slate-800">
      <span>{label}</span>
      <select value={value} onChange={event => onChange(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-sm font-medium outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100">
        {options.map(option => <option key={option}>{option}</option>)}
      </select>
    </label>
  );
}

function CheckRow({checked, onChange, icon, label, strong}: {checked: boolean; onChange: (value: boolean) => void; icon: React.ReactNode; label: string; strong?: boolean}) {
  return (
    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition hover:bg-blue-50 ${checked ? 'border-blue-200 bg-blue-50' : 'border-slate-200 bg-white'}`}>
      <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} className="mt-1 h-4 w-4 rounded" />
      <span className="text-blue-600">{React.cloneElement(icon as React.ReactElement, {className: 'h-5 w-5'})}</span>
      <span className={`text-sm ${strong ? 'font-black text-slate-900' : 'font-semibold text-slate-700'}`}>{label}</span>
    </label>
  );
}
