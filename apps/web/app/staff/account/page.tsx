'use client';

import Link from 'next/link';
import {useEffect, useState} from 'react';
import {ArrowLeft, KeyRound, LogOut, ShieldCheck, User} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {authSessionStore} from '@/lib/auth-client';
import {sessionStore} from '@/lib/auth';
import {liveRequest} from '@/lib/live-api-client';

type Me = {name: string; role: string; status: string; team: string | null};

const STATUS: Record<string, string> = {AVAILABLE: 'Available', BUSY: 'Busy', AWAY: 'Away'};

// Staff account page. Staff must not land on the customer "Registration Profile" page (/settings/profile), so the
// Support Team panel's "Open account settings" link points here instead.
export default function StaffAccountPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/operations/staff-me', {cache: 'no-store'})
      .then(response => {
        if (response.status === 401) {
          window.location.assign('/login?redirectTo=%2Fstaff%2Faccount');
          throw new Error('Sign in to continue.');
        }
        return response.ok ? response.json() : Promise.reject(new Error('Unable to load your account.'));
      })
      .then(setMe)
      .catch(reason => setError(reason instanceof Error ? reason.message : 'Unable to load your account.'));
  }, []);

  async function signOut() {
    try {
      await liveRequest('/auth/logout', {method: 'POST', body: '{}'});
    } catch {
      // clear locally regardless
    } finally {
      authSessionStore.clear();
      sessionStore.clear();
      window.location.assign('/login?signedOut=1');
    }
  }

  const rows: [string, string][] = me
    ? [['Name', me.name], ['Role', me.role], ['Team', me.team || 'Not assigned'], ['Availability', STATUS[me.status] ?? me.status]]
    : [];

  return (
    <StaffShell active="overview" name={me?.name || 'Staff'} role={me?.role || 'Staff Member'}>
      <div className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
        <Link href="/staff/dashboard" className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-600 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Back to Staff Overview
        </Link>

        <header className="flex items-center gap-4">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white"><User className="h-7 w-7" /></span>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">My Account</h1>
            <p className="text-sm text-slate-600">Your staff account details. Customer profile settings are not used for staff accounts.</p>
          </div>
        </header>

        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Account details">
          {me ? (
            <dl className="grid gap-4 sm:grid-cols-2">
              {rows.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
                  <dd className="mt-0.5 text-base font-semibold text-slate-900">{value}</dd>
                </div>
              ))}
            </dl>
          ) : !error ? <p className="text-sm text-slate-500">Loading your account…</p> : null}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Security">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><ShieldCheck className="h-5 w-5 text-blue-600" /> Security</h2>
          <p className="mt-1 text-sm text-slate-600">Reset your password using the account recovery link. Staff never share passwords or reset tokens.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Link href="/forgot-password" className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">
              <KeyRound className="h-4 w-4" /> Change password
            </Link>
            <button type="button" onClick={() => void signOut()} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </section>
      </div>
    </StaffShell>
  );
}
