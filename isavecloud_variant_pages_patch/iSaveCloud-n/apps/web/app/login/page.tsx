'use client';

import React, {FormEvent, useMemo, useState} from 'react';
import {useRouter, useSearchParams} from 'next/navigation';
import Link from 'next/link';
import {login, sessionStore} from '../../lib/auth';

export default function LoginPage(): React.JSX.Element {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const canSubmit = useMemo(() => email.includes('@') && password.length >= 8, [email, password]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    if (!canSubmit) {
      setMessage('Enter a valid email and an 8+ character password.');
      return;
    }
    setLoading(true);
    try {
      const session = await login(email.trim(), password);
      sessionStore.save(session, remember ? 'local' : 'session');
      router.push(searchParams.get('next') || '/dashboard');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto grid min-h-screen max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[1.05fr_0.95fr] lg:px-8">
        <section className="rounded-3xl border border-white/10 bg-gradient-to-br from-emerald-500/20 via-slate-900 to-cyan-500/10 p-8 shadow-2xl">
          <p className="inline-flex rounded-full bg-emerald-400/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-200">iSaveCloud Recovery Platform</p>
          <h1 className="mt-6 text-4xl font-black leading-tight md:text-6xl">Sign in to protect, locate, and recover your devices.</h1>
          <p className="mt-5 max-w-2xl text-slate-300">Access your device vault, encrypted files, location timeline, theft mode, backup center, and recovery reports from one secure workspace.</p>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {['2FA protected login','Encrypted device vault','Recovery-ready reports'].map(item => <div key={item} className="rounded-2xl border border-white/10 bg-white/10 p-4 text-sm font-semibold">{item}</div>)}
          </div>
        </section>
        <section className="flex items-center rounded-3xl border border-white/10 bg-white p-8 text-slate-950 shadow-2xl">
          <form onSubmit={onSubmit} className="w-full space-y-5">
            <div><p className="text-sm font-bold uppercase tracking-wide text-emerald-700">Welcome back</p><h2 className="mt-2 text-3xl font-black">Account Login</h2></div>
            <label className="block text-sm font-bold">Email<input value={email} onChange={e => setEmail(e.target.value)} type="email" className="mt-2 w-full rounded-xl border px-4 py-3 outline-none focus:ring-2 focus:ring-emerald-500" /></label>
            <label className="block text-sm font-bold">Password<input value={password} onChange={e => setPassword(e.target.value)} type="password" className="mt-2 w-full rounded-xl border px-4 py-3 outline-none focus:ring-2 focus:ring-emerald-500" /></label>
            <div className="flex items-center justify-between text-sm"><label className="flex gap-2"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />Remember device</label><Link href="/register" className="font-bold text-emerald-700">Create account</Link></div>
            {message ? <p className="rounded-xl border bg-amber-50 p-3 text-sm text-amber-800">{message}</p> : null}
            <button disabled={loading || !canSubmit} className="w-full rounded-xl bg-emerald-600 px-4 py-3 font-black text-white disabled:bg-slate-300">{loading ? 'Signing in...' : 'Sign In'}</button>
          </form>
        </section>
      </div>
    </main>
  );
}
