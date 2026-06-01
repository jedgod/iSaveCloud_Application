import React from 'react';
import Link from 'next/link';
import {APP_NAME} from '@isavecloud/shared';
import {createCardTitle} from '@isavecloud/ui';

const modules = [
  {name: 'Dashboard', href: '/dashboard', body: 'Command center for devices, storage, sharing, billing, and vault health.'},
  {name: 'Devices', href: '/devices', body: 'Track registered phones, device IDs, lost mode, and recovery status.'},
  {name: 'Files', href: '/files', body: 'Secure cloud folders, document backups, sync health, and file activity.'},
  {name: 'Vault', href: '/vault', body: 'Protected identifiers, ownership records, keys, receipts, and recovery data.'},
  {name: 'Backup', href: '/backup', body: 'Automated backup policies, restore points, and encrypted recovery copies.'},
  {name: 'Sharing', href: '/sharing', body: 'Secure links, team data rooms, expiry controls, and access review.'},
  {name: 'Billing', href: '/billing', body: 'Plans, invoices, usage, subscriptions, and payment settings.'},
  {name: 'Settings', href: '/settings', body: 'Security, profile, 2FA, notifications, integrations, and compliance controls.'},
];

const stats = [
  ['99.99%', 'Cloud availability target'],
  ['AES-256', 'At-rest encryption posture'],
  ['TLS 1.3', 'In-transit security'],
  ['2FA', 'Sensitive action protection'],
];

export default function HomePage(): React.JSX.Element {
  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="overflow-hidden rounded-[2rem] border border-white/10 bg-[radial-gradient(circle_at_top_left,#0e7490,transparent_35%),linear-gradient(135deg,#020617,#0f172a)] p-8 shadow-2xl md:p-12">
          <div className="max-w-3xl">
            <p className="inline-flex rounded-full border border-cyan-300/30 bg-cyan-400/10 px-4 py-2 text-xs font-bold uppercase tracking-[0.2em] text-cyan-200">
              {createCardTitle(APP_NAME, 'Web Dashboard')}
            </p>
            <h1 className="mt-6 text-4xl font-black leading-tight md:text-6xl">
              Secure cloud workspace for device protection, files, vaults, and recovery.
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-7 text-slate-300 md:text-lg">
              iSaveCloud combines secure device identity storage, backup, encrypted file handling, controlled sharing, and account-level recovery workflows in one protected dashboard.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/dashboard" className="rounded-2xl bg-cyan-400 px-5 py-3 text-sm font-black text-slate-950 transition hover:bg-cyan-300">
                Open Dashboard
              </Link>
              <Link href="/create-account" className="rounded-2xl border border-white/15 bg-white/10 px-5 py-3 text-sm font-bold text-white transition hover:bg-white/15">
                Create Account
              </Link>
            </div>
          </div>
          <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {stats.map(([value, label]) => (
              <div key={label} className="rounded-2xl border border-white/10 bg-white/10 p-5 backdrop-blur">
                <p className="text-2xl font-black text-cyan-100">{value}</p>
                <p className="mt-1 text-sm text-slate-300">{label}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {modules.map(module => (
            <Link key={module.href} href={module.href} className="group rounded-3xl border border-white/10 bg-white/[0.04] p-6 transition hover:-translate-y-1 hover:border-cyan-300/40 hover:bg-white/[0.07]">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-black">{module.name}</h2>
                <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-slate-300 group-hover:bg-cyan-400 group-hover:text-slate-950">Open</span>
              </div>
              <p className="mt-3 text-sm leading-6 text-slate-400">{module.body}</p>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
