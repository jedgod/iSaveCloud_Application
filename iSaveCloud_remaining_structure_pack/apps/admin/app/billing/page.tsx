import { AdminTable } from '@/components/AdminTable';

export default function Page() {
  const rows = [
    { Name: 'Example Record A', Status: 'ACTIVE', Type: 'System', Updated: 'Today' },
    { Name: 'Example Record B', Status: 'REVIEW', Type: 'User', Updated: 'Yesterday' },
    { Name: 'Example Record C', Status: 'LOCKED', Type: 'Security', Updated: '2 days ago' }
  ];
  return <section>
    <h1 className="title">Billing Control</h1>
    <p className="muted">Subscriptions, invoices, plan changes, and disputes.</p>
    <div className="grid" style={{marginTop:20}}><div className="card"><b>Paid Users: 5,300</b><p className="muted">Operational metric</p></div><div className="card"><b>Trials: 810</b><p className="muted">Operational metric</p></div><div className="card"><b>Failed Payments: 49</b><p className="muted">Operational metric</p></div><div className="card"><b>Enterprise: 23</b><p className="muted">Operational metric</p></div></div>
    <div className="toolbar"><input className="input" placeholder="Search records..."/><button className="btn">Export</button></div>
    <AdminTable columns={['Name','Status','Type','Updated']} rows={rows} />
  </section>;
}
