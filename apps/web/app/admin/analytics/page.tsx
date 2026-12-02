'use client';

import {useCallback, useEffect, useState} from 'react';
import Link from 'next/link';
import {BarChart3, Download, RefreshCw, TriangleAlert} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import u from '../users/users.module.css';

type Report = {
  days: number;
  users: {total: number; added: number};
  staff: {total: number; active: number};
  workflows: {total: number; enabled: number};
  runs: {total: number; pending: number; approved: number; queued: number; completed: number; failed: number};
  events: Array<{type: string; count: number}>;
  recentEvents: Array<{id: string; type: string; source: string; actorId: string | null; targetId: string | null; time: string}>;
};
const nav = [
  {label: 'Users & Teams', href: '/admin/users'},
  {label: 'Staff Management', href: '/admin/staff'},
  {label: 'Workflow & Automation', href: '/admin/automation'},
  {label: 'Admin Center', href: '/admin/admin-center'},
];

export default function AdminAnalyticsPage(): React.JSX.Element {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload(value => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    fetch(`/api/admin/workspace/analytics?days=${days}`, {cache: 'no-store', credentials: 'same-origin', signal: controller.signal})
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (response.status === 401) { window.location.assign('/login?redirectTo=%2Fadmin%2Fanalytics'); throw new Error('Sign in to continue.'); }
        if (!response.ok) throw new Error(body.error || 'Analytics are unavailable.');
        return body as Report;
      })
      .then(value => { if (!controller.signal.aborted) setReport(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Analytics are unavailable.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [days, reload]);

  function exportCsv() {
    if (!report) return;
    const anchor = document.createElement('a');
    anchor.href = `/api/admin/workspace/reports.csv?days=${report.days}`;
    anchor.download = `isavecloud-admin-report-${report.days}d.csv`;
    anchor.click();
  }

  const metrics: Array<[string, number | undefined]> = [
    ['Total Users', report?.users.total], ['Staff Members', report?.staff.total], ['Active Workflows', report?.workflows.enabled],
    ['Pending Approvals', report?.runs.pending], ['Runs in period', report?.runs.total], ['Recorded Events', report?.recentEvents.length],
  ];
  return <AdminShell active="analytics" adminName="Administrator" adminRole="Admin">
    <div className={u.page}>
      <div className={u.heading}>
        <div><h1>System Analytics &amp; Reports</h1><p>Live counts from user, staff, workflow, and event records. Billing and security detail remain in their source reports.</p></div>
        <div className={u.actions}>
          <select aria-label="Report period" value={days} onChange={event => setDays(Number(event.target.value))} className={u.btn}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last year</option>
          </select>
          <button type="button" className={u.btn} onClick={refresh} disabled={loading}><RefreshCw size={16}/> Refresh</button>
          <button type="button" className={`${u.btn} ${u.primary}`} onClick={exportCsv} disabled={!report}><Download size={16}/> Export CSV</button>
          <a className={u.btn} href={`/api/admin/workspace/reports.pdf?days=${days}`}>Export PDF</a>
        </div>
      </div>
      <nav aria-label="Connected admin modules" style={{display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14}}>
        {nav.map(item => <Link key={item.href} href={item.href} className={u.btn}>{item.label}</Link>)}
      </nav>
      {error ? <div className={u.error} role="alert"><TriangleAlert size={16}/> {error}</div> : null}
      <section aria-label="Administrative metrics" aria-busy={loading} style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: 12, marginBottom: 16}}>
        {metrics.map(([label, value]) => <article className={u.card} key={label} style={{padding: 16}}><span style={{display: 'inline-flex', gap: 8, alignItems: 'center', color: 'var(--muted)', fontSize: 13}}><BarChart3 size={16}/>{label}</span><strong style={{display: 'block', marginTop: 8, fontSize: 26}}>{typeof value === 'number' ? value.toLocaleString('en-US') : loading ? 'Loading…' : 'Unavailable'}</strong></article>)}
      </section>
      <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 14}}>
        <section className={u.card} style={{padding: 16}}><h2>Workflow outcomes</h2><p style={{color: 'var(--muted)', fontSize: 13}}>Run requests within the selected period. Approved means awaiting a separately deployed worker.</p><dl style={{display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, marginTop: 14}}>
          {([['Pending approval',report?.runs.pending],['Approved · awaiting worker',report?.runs.approved],['Queued for worker',report?.runs.queued],['Completed',report?.runs.completed],['Failed',report?.runs.failed]] as Array<[string, number | undefined]>).map(([label,value]) => <div key={label} style={{display:'contents'}}><dt>{label}</dt><dd>{typeof value === 'number' ? value.toLocaleString('en-US') : loading ? '…' : '—'}</dd></div>)}
        </dl></section>
        <section className={u.card} style={{padding: 16}}><h2>Events by type</h2>{report?.events.length ? <ul style={{listStyle:'none',padding:0,margin:'12px 0',display:'grid',gap:8}}>{report.events.map(item => <li key={item.type} style={{display:'flex',justifyContent:'space-between',gap:12}}><span>{item.type}</span><strong>{item.count.toLocaleString('en-US')}</strong></li>)}</ul> : <p style={{color:'var(--muted)',marginTop:12}}>{loading ? 'Loading events…' : 'No events recorded for this period.'}</p>}</section>
      </div>
      <section className={u.card} style={{padding:16,marginTop:14}}><h2>Recent administrative events</h2><div style={{overflowX:'auto',marginTop:10}}><table style={{width:'100%',textAlign:'left',borderCollapse:'collapse'}}><thead><tr><th>Event</th><th>Source</th><th>Recorded</th></tr></thead><tbody>{report?.recentEvents.map(item => <tr key={item.id}><td>{item.type}</td><td>{item.source}</td><td>{new Date(item.time).toLocaleString()}</td></tr>)}</tbody></table>{!loading && !report?.recentEvents.length ? <p style={{color:'var(--muted)',padding:12}}>No events have been recorded yet.</p> : null}</div></section>
    </div>
  </AdminShell>;
}
