'use client';

import React, {useState} from 'react';
import {ProtectedRoute} from '../../components/protected-route';

const shares = [
  {name: 'Insurance receipt packet', target: 'claims@carrier.example', expires: '48 hours', access: 'View only', status: 'Active'},
  {name: 'Police report evidence folder', target: 'detective@example.gov', expires: '7 days', access: 'View + download', status: 'Active'},
  {name: 'Family emergency contacts', target: 'mom@example.com', expires: 'Expired', access: 'View only', status: 'Expired'},
];

export default function SharingPage(): React.JSX.Element {
  const [recipient, setRecipient] = useState('');
  const [resource, setResource] = useState('');
  const [message, setMessage] = useState('');

  function createShare(): void {
    if (!recipient.trim() || !resource.trim()) {
      setMessage('Recipient and resource name are required to create a secure share.');
      return;
    }
    setMessage(`Secure share for ${resource.trim()} prepared for ${recipient.trim()} with expiry, 2FA, watermark, and audit logging.`);
    setRecipient('');
    setResource('');
  }

  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-slate-950 p-4 text-white md:p-8">
        <div className="mx-auto max-w-7xl space-y-6">
          <header className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-cyan-950 via-slate-900 to-blue-950 p-6 md:p-8"><p className="text-sm font-bold uppercase tracking-[0.2em] text-cyan-200">Zero Trust Sharing</p><h1 className="mt-3 text-3xl font-black md:text-5xl">Sharing</h1><p className="mt-3 max-w-3xl text-slate-300">Create expiring secure links, data rooms, external recovery shares, and permission-controlled document workflows.</p></header>
          <section className="grid gap-6 lg:grid-cols-[0.85fr_1.35fr]">
            <form onSubmit={event => {event.preventDefault(); createShare();}} className="rounded-3xl border border-white/10 bg-white/[0.04] p-5"><h2 className="text-xl font-black">Create Secure Share</h2><div className="mt-5 space-y-4"><Input label="Resource" value={resource} onChange={setResource} placeholder="Evidence folder" /><Input label="Recipient email" value={recipient} onChange={setRecipient} placeholder="name@example.com" /><div><label className="mb-2 block text-sm font-bold text-slate-300">Access policy</label><select className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm outline-none" aria-label="Access policy"><option>View only + watermark</option><option>View + download</option><option>2FA required</option><option>NDA gate required</option></select></div><button type="submit" className="w-full rounded-2xl bg-cyan-400 px-5 py-3 text-sm font-black text-slate-950">Generate Share</button>{message ? <p className="rounded-2xl border border-white/10 bg-slate-950 p-3 text-sm text-slate-300">{message}</p> : null}</div></form>
            <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5"><h2 className="text-xl font-black">Active Shares</h2><div className="mt-5 grid gap-4">{shares.map(share => <article key={share.name} className="rounded-3xl border border-white/10 bg-slate-950/70 p-5"><div className="flex flex-col justify-between gap-3 md:flex-row md:items-start"><div><h3 className="font-black">{share.name}</h3><p className="mt-2 text-sm text-slate-400">To: {share.target}</p><p className="mt-1 text-sm text-slate-400">Policy: {share.access} • Expires: {share.expires}</p></div><span className={`rounded-full px-3 py-1 text-xs font-bold ${share.status === 'Active' ? 'bg-emerald-400/10 text-emerald-200' : 'bg-slate-700 text-slate-300'}`}>{share.status}</span></div></article>)}</div></section>
          </section>
        </div>
      </main>
    </ProtectedRoute>
  );
}

function Input({label, value, onChange, placeholder}: {label: string; value: string; onChange: (value: string) => void; placeholder: string}): React.JSX.Element {return <div><label className="mb-2 block text-sm font-bold text-slate-300">{label}</label><input value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm outline-none focus:border-cyan-300" /></div>;}
