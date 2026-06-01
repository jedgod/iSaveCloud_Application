'use client';

import React, {useState} from 'react';
import {ProtectedRoute} from '../../components/protected-route';

const plans = [
  {name: 'Basic', price: '$0', storage: '5 GB', devices: '1 device', support: 'Community', active: false},
  {name: 'Secure Plus', price: '$7.99/mo', storage: '250 GB', devices: '5 devices', support: 'Priority email', active: true},
  {name: 'Family Vault', price: '$14.99/mo', storage: '1 TB', devices: '15 devices', support: 'Priority + recovery concierge', active: false},
];

const invoices = [
  {id: 'INV-2026-0525', date: 'May 25, 2026', amount: '$7.99', status: 'Paid'},
  {id: 'INV-2026-0425', date: 'Apr 25, 2026', amount: '$7.99', status: 'Paid'},
  {id: 'INV-2026-0325', date: 'Mar 25, 2026', amount: '$7.99', status: 'Paid'},
];

export default function BillingPage(): React.JSX.Element {
  const [message, setMessage] = useState('');

  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-slate-950 p-4 text-white md:p-8">
        <div className="mx-auto max-w-7xl space-y-6">
          <header className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-purple-950 via-slate-900 to-blue-950 p-6 md:p-8">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-purple-200">Subscription + Usage</p>
            <h1 className="mt-3 text-3xl font-black md:text-5xl">Billing</h1>
            <p className="mt-3 max-w-3xl text-slate-300">Manage plans, storage limits, protected devices, invoices, renewal details, and billing-safe upgrade flows.</p>
          </header>

          <section className="grid gap-4 lg:grid-cols-3">
            {plans.map(plan => (
              <article key={plan.name} className={`rounded-3xl border p-5 ${plan.active ? 'border-purple-300/50 bg-purple-400/10' : 'border-white/10 bg-white/[0.04]'}`}>
                <div className="flex items-center justify-between gap-3"><h2 className="text-xl font-black">{plan.name}</h2>{plan.active ? <span className="rounded-full bg-purple-300 px-3 py-1 text-xs font-black text-slate-950">Current</span> : null}</div>
                <p className="mt-4 text-3xl font-black">{plan.price}</p>
                <div className="mt-5 space-y-2 text-sm text-slate-300"><p>Storage: <b>{plan.storage}</b></p><p>Devices: <b>{plan.devices}</b></p><p>Support: <b>{plan.support}</b></p></div>
                <button type="button" onClick={() => setMessage(plan.active ? 'You are already on this plan.' : `${plan.name} checkout should open using Stripe or your billing provider.`)} className={`mt-6 w-full rounded-2xl px-5 py-3 text-sm font-black ${plan.active ? 'border border-white/10 bg-white/10 text-white' : 'bg-purple-400 text-slate-950'}`}>{plan.active ? 'Manage Plan' : 'Switch Plan'}</button>
              </article>
            ))}
          </section>

          {message ? <p className="rounded-2xl border border-purple-300/20 bg-purple-400/10 p-4 text-sm text-purple-100">{message}</p> : null}

          <section className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
            <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-5"><h2 className="text-xl font-black">Billing History</h2><div className="mt-5 overflow-hidden rounded-2xl border border-white/10"><table className="w-full text-left text-sm"><thead className="bg-white/5 text-slate-300"><tr><th className="px-4 py-3">Invoice</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Status</th></tr></thead><tbody className="divide-y divide-white/10">{invoices.map(invoice => <tr key={invoice.id}><td className="px-4 py-4 font-bold">{invoice.id}</td><td className="px-4 py-4 text-slate-300">{invoice.date}</td><td className="px-4 py-4 text-slate-300">{invoice.amount}</td><td className="px-4 py-4"><span className="rounded-full bg-emerald-400/10 px-3 py-1 text-xs font-bold text-emerald-200">{invoice.status}</span></td></tr>)}</tbody></table></div></div>
            <aside className="rounded-3xl border border-white/10 bg-white/[0.04] p-5"><h2 className="text-xl font-black">Usage</h2><div className="mt-5 space-y-4"><Usage label="Storage" value="328 GB / 250 GB" percent="131%" /><Usage label="Protected devices" value="3 / 5" percent="60%" /><Usage label="Secure shares" value="12 / 50" percent="24%" /></div></aside>
          </section>
        </div>
      </main>
    </ProtectedRoute>
  );
}

function Usage({label, value, percent}: {label: string; value: string; percent: string}): React.JSX.Element {
  return <div><div className="flex justify-between text-sm"><span className="font-bold">{label}</span><span className="text-slate-400">{value}</span></div><div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-purple-400" style={{width: percent}} /></div></div>;
}
