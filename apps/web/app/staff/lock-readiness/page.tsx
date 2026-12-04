'use client';

import {useEffect, useState} from 'react';
import StaffShell from '@/components/staff/staff-shell';

type CommandCenter = {available:boolean; summary:Array<{platform:string;enrollmentState:string;isSupervised:boolean;_count:{_all:number}}>; commands:Array<{id:string;tenantId:string;deviceId:string;commandType:string;status:string;risk:string;queuedAt:string;completedAt:string|null;errorCode:string|null;correlationId:string|null;device:{platform:string;model:string|null;osVersion:string|null}}>};

export default function StaffLockReadinessPage() {
  const [data, setData] = useState<CommandCenter | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetch('/api/mdm/admin/command-center', {credentials:'same-origin', cache:'no-store'})
      .then(async response => { const value = await response.json().catch(() => ({})); if (!response.ok) throw new Error(value.message || value.error || 'Security permission or tenant access is required.'); return value; })
      .then(setData).catch(e => setError(e instanceof Error ? e.message : 'Unable to load tenant actions.'));
  }, []);
  return <StaffShell active="lock-readiness" name="Staff" role="Support Staff">
    <main className="mx-auto max-w-6xl p-4 text-slate-100 md:p-8">
      <h1 className="text-2xl font-black">Tenant Action Command Center</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">Read-only MDM oversight. The same tenant action ledger dispatches Android through Android Management API and Apple through supervised MDM; provider delivery is not marked complete until a device response arrives.</p>
      {error ? <p role="alert" className="mt-5 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">{error}</p> : null}
      {!data && !error ? <p className="mt-5 text-sm text-slate-400">Loading tenant actions…</p> : null}
      {data ? <>
        <section className="mt-5 grid gap-3 sm:grid-cols-3">
          {['ANDROID','IOS','IPADOS'].map(platform=>{const count=data.summary.filter(row=>row.platform===platform).reduce((sum,row)=>sum+row._count._all,0);return <article key={platform} className="rounded-xl border border-slate-800 bg-slate-900 p-4"><p className="text-xs text-slate-400">{platform} managed devices</p><p className="mt-1 text-2xl font-bold">{count.toLocaleString()}</p></article>;})}
        </section>
        <section className="mt-5 overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 p-4">
          <h2 className="font-bold">Recent tenant actions</h2>
          <table className="mt-3 w-full min-w-[760px] text-left text-xs"><thead className="text-slate-400"><tr>{['Time','Tenant','Platform / device','Action','Risk','Status','Result'].map(v=><th key={v} className="p-2">{v}</th>)}</tr></thead><tbody>{data.commands.map(c=><tr key={c.id} className="border-t border-slate-800"><td className="p-2">{new Date(c.queuedAt).toLocaleString()}</td><td className="p-2 font-mono">{c.tenantId}</td><td className="p-2">{c.device.platform} · {c.device.model || c.deviceId}</td><td className="p-2">{c.commandType}</td><td className="p-2">{c.risk}</td><td className="p-2">{c.status}</td><td className="p-2">{c.errorCode || (c.completedAt ? 'Device/provider response received' : 'Awaiting device response')}</td></tr>)}</tbody></table>
          {!data.commands.length ? <p className="mt-3 text-sm text-slate-400">No tenant actions have been recorded.</p> : null}
        </section>
      </> : null}
    </main>
  </StaffShell>;
}
