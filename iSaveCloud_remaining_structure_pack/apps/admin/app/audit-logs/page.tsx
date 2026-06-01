import { AdminTable } from '@/components/AdminTable';

export default function Page() {
  const rows = [
    { Name: 'Example Record A', Status: 'ACTIVE', Type: 'System', Updated: 'Today' },
    { Name: 'Example Record B', Status: 'REVIEW', Type: 'User', Updated: 'Yesterday' },
    { Name: 'Example Record C', Status: 'LOCKED', Type: 'Security', Updated: '2 days ago' }
  ];
  return <section>
    <h1 className="title">Audit Logs</h1>
    <p className="muted">Track privileged actions and compliance events.</p>
    <div className="grid" style={{marginTop:20}}><div className="card"><b>Events Today: 9,430</b><p className="muted">Operational metric</p></div><div className="card"><b>Admin Actions: 118</b><p className="muted">Operational metric</p></div><div className="card"><b>Exports: 16</b><p className="muted">Operational metric</p></div><div className="card"><b>Retention: 365 days</b><p className="muted">Operational metric</p></div></div>
    <div className="toolbar"><input className="input" placeholder="Search records..."/><button className="btn">Export</button></div>
    <AdminTable columns={['Name','Status','Type','Updated']} rows={rows} />
  </section>;
}
