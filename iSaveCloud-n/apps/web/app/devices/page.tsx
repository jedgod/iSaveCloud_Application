import React from 'react';
import Link from 'next/link';
import {ProtectedRoute} from '../../components/protected-route';

const stats = [
  {label: 'Registered', value: '5', tone: 'devices'},
  {label: 'At Risk', value: '1', tone: 'needs review'},
  {label: 'Trusted', value: '4', tone: 'verified'},
];

const quickActions = [
  {label: 'Add Device', href: '/devices'},
  {label: 'Theft Mode', href: '/theft-mode'},
];

const sections = [
  {title: 'Device Identity', body: 'Store core hardware identifiers securely.', items: ['IMEI / MEID / ESN fields', 'Serial number and model profile', 'Carrier and SIM-change tracking']},
  {title: 'Security Actions', body: 'Prepare lock and location workflows.', items: ['Android Device Admin status', 'iOS MDM enrollment indicator', 'Remote lock eligibility checks']},
  {title: 'Ownership Evidence', body: 'Keep proof available when needed.', items: ['Purchase receipt reference', 'Carrier account proof marker', 'Police report linkage']},
];

export default function DeviceVaultPage(): React.JSX.Element {
  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-slate-950 px-4 py-8 text-white">
        <div className="mx-auto max-w-7xl space-y-6">
          <section className="overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-emerald-500/20 via-slate-900 to-cyan-500/10 p-6 shadow-2xl md:p-8">
            <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
              <div>
                <div className="inline-flex rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-200">📱 iSaveCloud Control</div>
                <h1 className="mt-5 text-3xl font-black tracking-tight md:text-5xl">Device Vault</h1>
                <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300 md:text-base">Register and monitor IMEI, MEID, ESN, serial numbers, trust status, platform lock support, and ownership records.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                {quickActions.map(action => (
                  <Link key={action.href} href={action.href} className="rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-sm font-bold text-white transition hover:bg-white/15">
                    {action.label}
                  </Link>
                ))}
              </div>
            </div>
          </section>

          <section className="grid gap-4 md:grid-cols-3">
            {stats.map(item => (
              <article key={item.label} className="rounded-3xl border border-white/10 bg-slate-900 p-5 shadow-xl">
                <p className="text-sm text-slate-400">{item.label}</p>
                <p className="mt-2 text-3xl font-black">{item.value}</p>
                <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-emerald-300">{item.tone}</p>
              </article>
            ))}
          </section>

          <section className="grid gap-5 lg:grid-cols-3">
            {sections.map(section => (
              <article key={section.title} className="rounded-3xl border border-white/10 bg-white p-6 text-slate-950 shadow-xl">
                <h2 className="text-xl font-black">{section.title}</h2>
                <p className="mt-2 text-sm leading-6 text-slate-600">{section.body}</p>
                <ul className="mt-5 space-y-3">
                  {section.items.map(item => (
                    <li key={item} className="flex gap-3 rounded-2xl border border-slate-100 bg-slate-50 p-3 text-sm text-slate-700">
                      <span className="mt-1 h-2 w-2 rounded-full bg-emerald-500" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </section>
        </div>
      </main>
    </ProtectedRoute>
  );
}
