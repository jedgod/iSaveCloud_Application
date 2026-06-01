import React from 'react';
import Link from 'next/link';
import {ProtectedRoute} from '../../components/protected-route';

const metrics = [
  {label: 'Protected Devices', value: '6', delta: '+2 this month'},
  {label: 'Cloud Storage Used', value: '328 GB', delta: '64% of plan'},
  {label: 'Vault Records', value: '41', delta: 'IMEI, receipts, IDs'},
  {label: 'Open Alerts', value: '2', delta: 'Needs review'},
];

const actions = [
  {title: 'Register Device', href: '/devices', body: 'Add IMEI, serial number, platform, owner proof, and protection policy.'},
  {title: 'Upload Files', href: '/files', body: 'Store receipts, ownership documents, insurance forms, and recovery evidence.'},
  {title: 'Create Secure Share', href: '/sharing', body: 'Generate expiring links with download limits and access logging.'},
  {title: 'Review Vault', href: '/vault', body: 'Audit sensitive records and rotate protected access keys.'},
];

const deviceHealth = [
  {name: 'Jerry iPhone 15 Pro', status: 'Online', location: 'Landover Hills, MD', battery: '82%', risk: 'Low'},
  {name: 'Samsung Galaxy S24', status: 'Online', location: 'Bowie, MD', battery: '61%', risk: 'Low'},
  {name: 'iPad Air', status: 'Last seen 2h ago', location: 'Washington, DC', battery: '44%', risk: 'Medium'},
];

const activity = [
  'Backup policy completed for Samsung Galaxy S24.',
  'New secure share created for insurance receipt folder.',
  'Vault access required 2FA confirmation.',
  'Location heartbeat received from Jerry iPhone 15 Pro.',
];

export default function DashboardPage(): React.JSX.Element {
  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-slate-950 p-4 text-white md:p-8">
        <div className="mx-auto max-w-7xl space-y-6">
          <section className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-cyan-950 via-slate-900 to-emerald-950 p-6 shadow-2xl md:p-8">
            <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
              <div>
                <p className="text-sm font-bold uppercase tracking-[0.2em] text-cyan-200">iSaveCloud Command Center</p>
                <h1 className="mt-3 text-3xl font-black md:text-5xl">Dashboard</h1>
                <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300 md:text-base">
                  Monitor protected devices, storage, vault records, backups, sharing, billing, and security controls from one cloud workspace.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link href="/devices" className="rounded-2xl bg-cyan-400 px-5 py-3 text-sm font-black text-slate-950">Add Device</Link>
                <Link href="/backup" className="rounded-2xl border border-white/15 bg-white/10 px-5 py-3 text-sm font-bold">Run Backup</Link>
              </div>
            </div>
          </section>

          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {metrics.map(metric => (
              <article key={metric.label} className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
                <p className="text-sm text-slate-400">{metric.label}</p>
                <p className="mt-2 text-3xl font-black">{metric.value}</p>
                <p className="mt-2 text-xs font-semibold text-cyan-200">{metric.delta}</p>
              </article>
            ))}
          </section>

          <section className="grid gap-6 xl:grid-cols-[1.4fr_0.8fr]">
            <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xl font-black">Device Health</h2>
                <Link href="/devices" className="text-sm font-bold text-cyan-200">View all</Link>
              </div>
              <div className="mt-5 overflow-hidden rounded-2xl border border-white/10">
                <table className="w-full text-left text-sm">
                  <thead className="bg-white/5 text-slate-300">
                    <tr>
                      <th className="px-4 py-3">Device</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Location</th>
                      <th className="px-4 py-3">Battery</th>
                      <th className="px-4 py-3">Risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {deviceHealth.map(device => (
                      <tr key={device.name} className="text-slate-300">
                        <td className="px-4 py-4 font-bold text-white">{device.name}</td>
                        <td className="px-4 py-4">{device.status}</td>
                        <td className="px-4 py-4">{device.location}</td>
                        <td className="px-4 py-4">{device.battery}</td>
                        <td className="px-4 py-4"><span className="rounded-full bg-emerald-400/10 px-3 py-1 text-xs font-bold text-emerald-200">{device.risk}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
              <h2 className="text-xl font-black">Recent Activity</h2>
              <div className="mt-5 space-y-3">
                {activity.map(item => (
                  <div key={item} className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 text-sm text-slate-300">{item}</div>
                ))}
              </div>
            </div>
          </section>

          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {actions.map(action => (
              <Link key={action.title} href={action.href} className="rounded-3xl border border-white/10 bg-white/[0.04] p-5 transition hover:border-cyan-300/40 hover:bg-white/[0.07]">
                <h3 className="font-black">{action.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-400">{action.body}</p>
              </Link>
            ))}
          </section>
        </div>
      </main>
    </ProtectedRoute>
  );
}
