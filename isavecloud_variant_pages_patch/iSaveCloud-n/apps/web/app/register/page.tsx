'use client';

import React, {FormEvent, useMemo, useState} from 'react';
import {useRouter} from 'next/navigation';
import {register, sessionStore} from '../../lib/auth';

function generateUserId(): string {
  return `ISAVE-${new Date().getFullYear()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

export default function RegisterPage(): React.JSX.Element {
  const router = useRouter();
  const [form, setForm] = useState({userId: generateUserId(), firstName: '', lastName: '', email: '', phone: '', password: '', confirmPassword: '', country: 'United States', enable2FA: true, agree: false});
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const canSubmit = useMemo(() => form.firstName && form.lastName && form.email.includes('@') && form.password.length >= 8 && form.password === form.confirmPassword && form.agree, [form]);
  function update(key: keyof typeof form, value: string | boolean) { setForm(prev => ({...prev, [key]: value})); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    if (!canSubmit) { setMessage('Complete required fields, match passwords, and accept terms.'); return; }
    setLoading(true);
    try {
      const session = await register(`${form.firstName} ${form.lastName}`.trim(), form.email.trim(), form.password);
      sessionStore.save(session, 'local');
      router.push('/dashboard');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Account creation failed.'); }
    finally { setLoading(false); }
  }
  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-white">
      <form onSubmit={submit} className="mx-auto max-w-5xl rounded-3xl border border-white/10 bg-white p-6 text-slate-950 shadow-2xl md:p-8">
        <div className="grid gap-8 lg:grid-cols-[0.8fr_1.2fr]"><aside className="rounded-3xl bg-slate-950 p-6 text-white"><p className="text-xs font-bold uppercase tracking-wide text-emerald-300">New Account</p><h1 className="mt-4 text-4xl font-black">Create your iSaveCloud recovery identity.</h1><p className="mt-4 text-slate-300">Auto-generate a secure user ID, enable 2FA, and prepare your account for device theft protection.</p></aside>
        <section className="space-y-4"><div className="rounded-2xl border bg-slate-50 p-4"><label className="text-sm font-bold">User ID</label><div className="mt-2 flex gap-2"><input readOnly value={form.userId} className="flex-1 rounded-xl border bg-white px-4 py-3 font-mono"/><button type="button" onClick={() => update('userId', generateUserId())} className="rounded-xl border px-4 font-bold">Regenerate</button></div></div>
        <div className="grid gap-4 md:grid-cols-2"><Input label="First name" value={form.firstName} onChange={v => update('firstName', v)} /><Input label="Last name" value={form.lastName} onChange={v => update('lastName', v)} /><Input label="Email" type="email" value={form.email} onChange={v => update('email', v)} /><Input label="Phone" value={form.phone} onChange={v => update('phone', v)} /><Input label="Password" type="password" value={form.password} onChange={v => update('password', v)} /><Input label="Confirm password" type="password" value={form.confirmPassword} onChange={v => update('confirmPassword', v)} /></div>
        <label className="block text-sm font-bold">Country<select value={form.country} onChange={e => update('country', e.target.value)} className="mt-2 w-full rounded-xl border px-4 py-3"><option>United States</option><option>Ghana</option><option>Canada</option><option>United Kingdom</option><option>Nigeria</option></select></label>
        <Check checked={form.enable2FA} onChange={v => update('enable2FA', v)} label="Enable 2FA for sensitive recovery actions"/><Check checked={form.agree} onChange={v => update('agree', v)} label="I agree to Terms, Privacy, and secure recovery policies"/>{message ? <p className="rounded-xl border bg-amber-50 p-3 text-sm text-amber-800">{message}</p> : null}<button disabled={!canSubmit || loading} className="w-full rounded-xl bg-emerald-600 px-4 py-3 font-black text-white disabled:bg-slate-300">{loading ? 'Creating...' : 'Create Account'}</button></section></div>
      </form>
    </main>
  );
}
function Input({label, value, onChange, type='text'}: {label: string; value: string; onChange: (value: string) => void; type?: string}) { return <label className="block text-sm font-bold">{label}<input type={type} value={value} onChange={e => onChange(e.target.value)} className="mt-2 w-full rounded-xl border px-4 py-3 outline-none focus:ring-2 focus:ring-emerald-500" /></label>; }
function Check({checked, onChange, label}: {checked: boolean; onChange: (value: boolean) => void; label: string}) { return <label className="flex gap-3 rounded-xl border p-4 text-sm font-semibold"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>; }
