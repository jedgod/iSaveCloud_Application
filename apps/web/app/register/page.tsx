//apps/web/app/register/page.tsx
'use client';

import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {
  ShieldCheck,
  UserPlus,
  RefreshCw,
  Lock,
  Mail,
  Phone,
} from 'lucide-react';

type FormState = {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  country: string;
  agreeTerms: boolean;
  enable2FA: boolean;
};

function generateUserId() {
  const year = new Date().getFullYear();
  const random = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `ISAVE-${year}-${random}`;
}

function getSubmitHelp(form: FormState, passwordMismatch: string | boolean) {
  if (!form.agreeTerms) {
    return 'Accept the secure recovery policy to create your account.';
  }
  if (form.password.length < 8) {
    return 'Use at least 8 characters for your password.';
  }
  if (passwordMismatch) {
    return 'Passwords must match before continuing.';
  }
  return '';
}

export default function CreateAccountPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [verificationUrl, setVerificationUrl] = useState('');

  const [form, setForm] = useState<FormState>({
    userId: generateUserId(),
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    country: 'United States',
    agreeTerms: false,
    enable2FA: true,
  });

  const passwordMismatch =
    form.password &&
    form.confirmPassword &&
    form.password !== form.confirmPassword;

  const submitHelp = getSubmitHelp(form, passwordMismatch);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm(prev => ({...prev, [key]: value}));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage('');
    setVerificationUrl('');

    if (submitHelp) {
      setMessage(submitHelp);
      return;
    }

    try {
      setLoading(true);

      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: form.userId,
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          phone: form.phone,
          password: form.password,
          country: form.country,
          enable2FA: form.enable2FA,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data?.error || data?.message || 'Account creation failed',
        );
      }

      setVerificationUrl(data?.verificationUrl || '');
      setMessage(
        data?.message ||
          `Account created. User ID: ${form.userId}. Please verify your email, then sign in.`,
      );
    } catch (error: any) {
      setMessage(error.message || 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto grid min-h-screen max-w-7xl grid-cols-1 lg:grid-cols-2">
        <section className="hidden min-h-0 flex-col border-r border-white/10 bg-linear-to-br from-blue-950 via-slate-950 to-slate-900 px-10 py-8 lg:flex">
          <div>
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-14 w-14 items-center justify-center rounded-none bg-white shadow-lg shadow-blue-500/20">
                <img
                  src="/isavecloud-logo.png"
                  alt="iSaveCloud"
                  className="h-11 w-11 object-contain"
                />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.24em] text-blue-200">
                  iSaveCloud
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Secure recovery account
                </p>
              </div>
            </div>

            <h1 className="max-w-xl text-4xl font-bold leading-tight tracking-tight xl:text-[42px]">
              Create your iSave Cloud account
            </h1>

            <p className="mt-4 max-w-xl text-sm leading-6 text-slate-300">
              Securely store device identifiers, recovery records, proof of
              ownership, and theft-response evidence in one protected cloud
              vault.
            </p>

            <div className="mt-7 grid gap-3">
              <Feature
                icon={<Lock />}
                title="Encrypted device vault"
                text="Save IMEI, serial numbers, ownership proof, and recovery documents in one protected workspace."
              />
              <Feature
                icon={<ShieldCheck />}
                title="2FA-ready recovery account"
                text="Start with security controls prepared for sensitive recovery actions and device protection."
              />
              <Feature
                icon={<UserPlus />}
                title="Auto-generated secure user ID"
                text="Your account starts on the Free plan with one device, one recovery case, and 3 GB storage."
              />
            </div>
          </div>
        </section>

        <section className="flex min-h-screen items-start justify-center p-4 lg:px-7 lg:py-5">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-xl rounded-none border border-white/10 bg-white p-4 text-slate-950 shadow-2xl xl:max-w-2xl">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <img
                  src="/isavecloud-logo.png"
                  alt="iSaveCloud"
                  className="h-9 w-9 object-contain"
                />
                <span className="text-xs font-black uppercase tracking-wide text-slate-600">
                  iSaveCloud
                </span>
              </div>
              <button
                type="button"
                onClick={() => router.push('/login')}
                className="rounded-none border border-blue-600 px-4 py-1.5 text-xs font-bold text-blue-700 transition hover:bg-blue-50">
                Sign In
              </button>
            </div>

            <div className="mb-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                New User Registration
              </p>
              <h2 className="mt-1 text-2xl font-bold">Create Account</h2>
              <p className="mt-1 text-xs text-slate-500">
                Your iSave User ID is generated automatically.
              </p>
            </div>

            <div className="mb-3 rounded-none border bg-slate-50 p-2.5">
              <label className="text-xs font-semibold text-slate-600">
                Auto Generated User ID
              </label>

              <div className="mt-2 flex items-center gap-3">
                <input
                  value={form.userId}
                  readOnly
                  aria-label="Auto generated user ID"
                  className="flex-1 rounded-none border bg-white px-3 py-2 font-mono text-xs font-semibold"
                />

                <button
                  type="button"
                  onClick={() => update('userId', generateUserId())}
                  aria-label="Regenerate user ID"
                  title="Regenerate user ID"
                  className="rounded-none border px-3 py-2 hover:bg-slate-100">
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <Field
                label="First Name"
                value={form.firstName}
                onChange={v => update('firstName', v)}
              />

              <Field
                label="Last Name"
                value={form.lastName}
                onChange={v => update('lastName', v)}
              />
            </div>

            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <Field
                label="Email Address"
                type="email"
                icon={<Mail className="h-4 w-4" />}
                value={form.email}
                onChange={v => update('email', v)}
              />

              <Field
                label="Phone Number"
                icon={<Phone className="h-4 w-4" />}
                value={form.phone}
                onChange={v => update('phone', v)}
              />

              <div>
                <label className="mb-2 block text-xs font-semibold">
                  Country
                </label>
                <select
                  value={form.country}
                  onChange={e => update('country', e.target.value)}
                  aria-label="Country"
                  className="w-full rounded-none border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500">
                  <option>United States</option>
                  <option>Canada</option>
                  <option>United Kingdom</option>
                  <option>Germany</option>
                  <option>Ghana</option>
                  <option>Nigeria</option>
                </select>
              </div>

              <Field
                label="Password"
                type="password"
                value={form.password}
                onChange={v => update('password', v)}
              />

              <Field
                label="Confirm Password"
                type="password"
                value={form.confirmPassword}
                onChange={v => update('confirmPassword', v)}
              />

              {passwordMismatch && (
                <p className="text-xs font-medium text-red-600">
                  Passwords do not match.
                </p>
              )}
            </div>

            <div className="mt-4 space-y-2">
              <CheckRow
                checked={form.enable2FA}
                onChange={v => update('enable2FA', v)}
                label="Enable two-factor authentication for sensitive recovery actions"
              />

              <CheckRow
                checked={form.agreeTerms}
                onChange={v => update('agreeTerms', v)}
                label="I agree to the Terms, Privacy Policy, and secure device recovery policy"
              />
            </div>

            {message && (
              <div className="mt-5 rounded-none border bg-slate-50 p-3 text-xs font-medium">
                <p>{message}</p>
                {verificationUrl ? (
                  <a
                    href={verificationUrl}
                    className="mt-2 inline-block font-bold text-blue-700 underline">
                    Open verification link
                  </a>
                ) : null}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-4 w-full rounded-none bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600 disabled:shadow-none">
              {loading ? 'Creating Account...' : 'Create iSave Account'}
            </button>
            {submitHelp ? (
              <p className="mt-2 text-center text-xs font-medium text-slate-500">
                {submitHelp}
              </p>
            ) : null}
          </form>
        </section>
      </div>
    </main>
  );
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  icon,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold">{label}</label>

      <div className="relative">
        {icon && (
          <div className="absolute left-4 top-4 text-slate-400">{icon}</div>
        )}

        <input
          type={type}
          value={value}
          onChange={e => onChange(e.target.value)}
          aria-label={label}
          className={`w-full rounded-none border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 ${
            icon ? 'pl-11' : ''
          }`}
        />
      </div>
    </div>
  );
}

function CheckRow({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-none border p-2.5 hover:bg-slate-50">
      <input
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        className="mt-1 h-4 w-4"
      />
      <span className="text-xs font-medium text-slate-700">{label}</span>
    </label>
  );
}

function Feature({
  icon,
  title,
  text,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="flex items-start gap-4 rounded-none border border-white/10 bg-white/5 p-4">
      <div className="mt-0.5 text-blue-300">{icon}</div>
      <div>
        <p className="text-sm font-semibold text-slate-100">{title}</p>
        <p className="mt-1 text-xs leading-5 text-slate-400">{text}</p>
      </div>
    </div>
  );
}
