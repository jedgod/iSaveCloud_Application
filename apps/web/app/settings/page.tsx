'use client';

import React, {useEffect, useState} from 'react';
import {AppShell} from '../../components/app-shell';
import {GatedButton} from '@/components/auth/gated-button';
import {getEntitlements} from '@/lib/entitlements';
import {
  getPreferredPlanFromStorage,
  normalizePlan,
  type Plan,
} from '@/lib/feature-gating';
import {getCurrentUser} from '@/lib/current-user';

type SettingsState = {
  twoFactor: boolean;
  biometric: boolean;
  lostModeAlerts: boolean;
  locationTracking: boolean;
  emailDigest: boolean;
  developerMode: boolean;
};

export default function SettingsPage(): React.JSX.Element {
  const user = getCurrentUser();
  const [settings, setSettings] = useState<SettingsState>({
    twoFactor: true,
    biometric: true,
    lostModeAlerts: true,
    locationTracking: true,
    emailDigest: false,
    developerMode: false,
  });
  const [message, setMessage] = useState('');
  const [plan, setPlan] = useState<Plan>('free');

  useEffect(() => {
    let cancelled = false;

    getEntitlements()
      .then(data => {
        if (!cancelled) {
          setPlan(normalizePlan(data.plan?.id));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPlan(getPreferredPlanFromStorage());
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function update<K extends keyof SettingsState>(
    key: K,
    value: SettingsState[K],
  ): void {
    setSettings(current => ({...current, [key]: value}));
  }

  function save(): void {
    setMessage(
      'Settings saved locally. Wire this button to PATCH /api/account/settings in production.',
    );
  }

  return (
    <AppShell
      backgroundClassName="bg-slate-950 text-white"
      contentClassName="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <header className="rounded-4xl border border-white/10 bg-linear-to-br from-slate-800 via-slate-900 to-cyan-950 p-6 md:p-8">
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-cyan-200">
          Account Controls
        </p>
        <h1 className="mt-3 text-3xl font-black md:text-5xl">Settings</h1>
        <p className="mt-3 max-w-3xl text-slate-300">
          Manage profile, security posture, notification routing, privacy
          consent, integrations, and developer options.
        </p>
      </header>

      <section className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
        <aside className="rounded-3xl border border-white/10 bg-white/4 p-5">
          <h2 className="text-xl font-black">Profile</h2>
          <div className="mt-5 grid gap-4">
            <Input label="Full name" value={user.fullName} />
            <Input label="Email" value={user.email} />
            <Input label="Country" value="United States" />
            <button
              type="button"
              onClick={save}
              className="rounded-2xl bg-cyan-400 px-5 py-3 text-sm font-black text-slate-950">
              Save Profile
            </button>
            {message ? (
              <p className="rounded-2xl border border-white/10 bg-slate-950 p-3 text-sm text-slate-300">
                {message}
              </p>
            ) : null}
          </div>
        </aside>

        <section className="space-y-6 rounded-3xl border border-white/10 bg-white/4 p-5">
          <div>
            <h2 className="text-xl font-black">Security + Notifications</h2>
            <div className="mt-5 grid gap-4">
              {Object.entries({
                twoFactor: 'Require 2FA for sign-in and remote actions',
                biometric: 'Use biometric/PIN gate for protected views',
                lostModeAlerts: 'Send lost-mode and SIM-change alerts',
                locationTracking:
                  'Allow location tracking for registered devices',
                emailDigest: 'Send weekly account digest',
                developerMode: 'Enable developer diagnostics',
              }).map(([key, label]) => (
                <Toggle
                  key={key}
                  label={label}
                  checked={settings[key as keyof SettingsState]}
                  onChange={value => update(key as keyof SettingsState, value)}
                />
              ))}
            </div>
          </div>

          <div className="rounded-3xl border border-cyan-300/20 bg-cyan-400/10 p-5">
            <h3 className="font-black text-cyan-100">
              Developer + Audit Access
            </h3>
            <p className="mt-2 text-sm leading-6 text-cyan-50/80">
              API and audit actions are unlocked by plan tier. Trial/basic can
              view diagnostics only.
            </p>

            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              <GatedButton
                plan={plan}
                feature="api:read"
                className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-600 bg-slate-900/70 px-3 text-sm font-semibold text-white">
                API Keys
              </GatedButton>
              <GatedButton
                plan={plan}
                feature="api:webhooks"
                className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-600 bg-slate-900/70 px-3 text-sm font-semibold text-white">
                Webhooks
              </GatedButton>
              <GatedButton
                plan={plan}
                feature="api:audit"
                className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-600 bg-slate-900/70 px-3 text-sm font-semibold text-white">
                Audit API Logs
              </GatedButton>
            </div>
          </div>

          <div className="rounded-3xl border border-cyan-300/20 bg-cyan-400/10 p-5">
            <h3 className="font-black text-cyan-100">Compliance Posture</h3>
            <p className="mt-2 text-sm leading-6 text-cyan-50/80">
              Keep user consent, access logs, account deletion, data export, and
              retention policies aligned with GDPR/CCPA-style privacy controls.
            </p>
          </div>
        </section>
      </section>
    </AppShell>
  );
}

function Input({
  label,
  value,
}: {
  label: string;
  value: string;
}): React.JSX.Element {
  return (
    <div>
      <label className="mb-2 block text-sm font-bold text-slate-300">
        {label}
      </label>
      <input
        defaultValue={value}
        aria-label={label}
        className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm outline-none focus:border-cyan-300"
      />
    </div>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-slate-950/70 p-4">
      <span className="text-sm font-bold text-slate-200">{label}</span>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 rounded-full transition ${
          checked ? 'bg-cyan-400' : 'bg-slate-700'
        }`}
        aria-label={label}>
        <span
          className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${
            checked ? 'left-6' : 'left-1'
          }`}
        />
      </button>
    </div>
  );
}
