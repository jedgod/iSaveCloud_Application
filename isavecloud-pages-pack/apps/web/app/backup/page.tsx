'use client';

import React, {useState} from 'react';
import {ProtectedRoute} from '../../components/protected-route';

const policies = [
  {name: 'Device Identifier Vault', cadence: 'Continuous', scope: 'IMEI, serial, MEID, ESN, owner proof', retention: '7 years', status: 'Healthy'},
  {name: 'Evidence Folder Backup', cadence: 'Every 6 hours', scope: 'Photos, receipts, police reports, claim files', retention: '3 years', status: 'Healthy'},
  {name: 'Contacts Recovery Copy', cadence: 'Daily', scope: 'Trusted contacts and emergency exports', retention: '1 year', status: 'Needs consent'},
];

const restorePoints = ['May 25, 2026 02:00 AM', 'May 24, 2026 08:00 PM', 'May 24, 2026 02:00 PM', 'May 23, 2026 02:00 AM'];

export default function BackupPage(): React.JSX.Element {
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');

  function runBackup(): void {
    setRunning(true);
    setMessage('Backup job queued. Server worker should encrypt, deduplicate, scan, and write an audit event.');
    window.setTimeout(() => setRunning(false), 900);
  }

  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-slate-950 p-4 text-white md:p-8">
        <div className="mx-auto max-w-7xl space-y-6">
          <header className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-emerald-950 via-slate-900 to-cyan-950 p-6 md:p-8">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-emerald-200">Recovery Protection</p>
            <h1 className="mt-3 text-3xl font-black md:text-5xl">Backup</h1>
            <p className="mt-3 max-w-3xl text-slate-300">Manage encrypted backup policies, restore points, consent requirements, retention rules, and auditability for recovery records.</p>
          </header>

          <section className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
              <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center"><h2 className="text-xl font-black">Backup Policies</h2><button onClick={runBackup} disabled={running} className="rounded-2xl bg-emerald-400 px-5 py-3 text-sm font-black text-slate-950 disabled:opacity-60">{running ? 'Running...' : 'Run Backup Now'}</button></div>
              {message ? <p className="mt-4 rounded-2xl border border-emerald-300/20 bg-emerald-400/10 p-4 text-sm text-emerald-100">{message}</p> : null}
              <div className="mt-5 grid gap-4">
                {policies.map(policy => <article key={policy.name} className="rounded-3xl border border-white/10 bg-slate-950/70 p-5"><div className="flex flex-col justify-between gap-3 md:flex-row md:items-start"><div><h3 className="font-black">{policy.name}</h3><p className="mt-2 text-sm text-slate-400">{policy.scope}</p></div><span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-slate-200">{policy.status}</span></div><div className="mt-4 grid gap-3 text-sm text-slate-300 sm:grid-cols-2"><p>Cadence: <b>{policy.cadence}</b></p><p>Retention: <b>{policy.retention}</b></p></div></article>)}
              </div>
            </div>
            <aside className="rounded-3xl border border-white/10 bg-white/[0.04] p-5"><h2 className="text-xl font-black">Restore Points</h2><div className="mt-5 space-y-3">{restorePoints.map(point => <button key={point} className="w-full rounded-2xl border border-white/10 bg-slate-950/70 p-4 text-left text-sm font-bold text-slate-200">{point}<span className="block pt-1 text-xs font-normal text-slate-500">Encrypted restore snapshot available</span></button>)}</div></aside>
          </section>
        </div>
      </main>
    </ProtectedRoute>
  );
}
