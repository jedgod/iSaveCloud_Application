'use client';

import React, {useState} from 'react';
import {ProtectedRoute} from '../../components/protected-route';

type SecretRecord = {title: string; category: string; masked: string; owner: string; updated: string; risk: 'Low' | 'Medium' | 'High'};

const records: SecretRecord[] = [
  {title: 'iPhone 15 Pro IMEI', category: 'Device Identifier', masked: '35-2099••-••6148-3', owner: 'Jerry Diabor', updated: 'Today', risk: 'Low'},
  {title: 'Samsung Serial', category: 'Device Identifier', masked: 'R5CX••••M7X', owner: 'Jerry Diabor', updated: 'Yesterday', risk: 'Low'},
  {title: 'Carrier Account PIN', category: 'Recovery Secret', masked: '••••••', owner: 'Jerry Diabor', updated: 'May 22, 2026', risk: 'Medium'},
  {title: 'Insurance Policy Number', category: 'Ownership Proof', masked: 'POL-••••-9821', owner: 'Jerry Diabor', updated: 'May 20, 2026', risk: 'Low'},
];

export default function VaultPage(): React.JSX.Element {
  const [revealed, setRevealed] = useState(false);
  const [message, setMessage] = useState('');

  function requestReveal(): void {
    setRevealed(current => !current);
    setMessage(!revealed ? 'Sensitive reveal simulated. Production should require PIN/biometric + short-lived server token.' : 'Sensitive records hidden.');
  }

  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-slate-950 p-4 text-white md:p-8">
        <div className="mx-auto max-w-7xl space-y-6">
          <header className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-amber-950 via-slate-900 to-rose-950 p-6 md:p-8"><p className="text-sm font-bold uppercase tracking-[0.2em] text-amber-200">Encrypted Sensitive Records</p><h1 className="mt-3 text-3xl font-black md:text-5xl">Vault</h1><p className="mt-3 max-w-3xl text-slate-300">Protect device identifiers, ownership proof, recovery secrets, carrier information, receipts, and recovery-case evidence.</p></header>
          <section className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
            <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-5"><div className="flex flex-col justify-between gap-3 md:flex-row md:items-center"><h2 className="text-xl font-black">Vault Records</h2><button type="button" onClick={requestReveal} className="rounded-2xl bg-amber-400 px-5 py-3 text-sm font-black text-slate-950">{revealed ? 'Hide Sensitive Data' : 'Reveal with PIN'}</button></div>{message ? <p className="mt-4 rounded-2xl border border-amber-300/20 bg-amber-400/10 p-4 text-sm text-amber-100">{message}</p> : null}<div className="mt-5 grid gap-4">{records.map(record => <article key={record.title} className="rounded-3xl border border-white/10 bg-slate-950/70 p-5"><div className="flex flex-col justify-between gap-3 md:flex-row md:items-start"><div><p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-200">{record.category}</p><h3 className="mt-1 font-black">{record.title}</h3><p className="mt-2 font-mono text-sm text-slate-300">{revealed ? record.masked.replace(/•/g, '7') : record.masked}</p><p className="mt-2 text-xs text-slate-500">Owner: {record.owner} • Updated {record.updated}</p></div><span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-slate-200">{record.risk} risk</span></div></article>)}</div></div>
            <aside className="rounded-3xl border border-white/10 bg-white/[0.04] p-5"><h2 className="text-xl font-black">Security Controls</h2><div className="mt-5 space-y-3">{['Biometric or PIN gate before reveal', 'Ephemeral protected-view token', 'Audit log on every access', 'No plaintext sensitive cache', 'Role-based recovery permissions'].map(item => <div key={item} className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 text-sm font-bold text-slate-200">{item}</div>)}</div></aside>
          </section>
        </div>
      </main>
    </ProtectedRoute>
  );
}
