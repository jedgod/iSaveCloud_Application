import { AdminTable } from '@/components/AdminTable';

export default function Page() {
  const rows = [
    { Name: 'Example Record A', Status: 'ACTIVE', Type: 'System', Updated: 'Today' },
    { Name: 'Example Record B', Status: 'REVIEW', Type: 'User', Updated: 'Yesterday' },
    { Name: 'Example Record C', Status: 'LOCKED', Type: 'Security', Updated: '2 days ago' }
  ];
  return <section>
    <h1 className="title">Admin Settings</h1>
    <p className="muted">Platform configuration and policy switches.</p>
    <div className="grid" style={{marginTop:20}}><div className="card"><b>Maintenance: Off</b><p className="muted">Operational metric</p></div><div className="card"><b>Signup: Open</b><p className="muted">Operational metric</p></div><div className="card"><b>Public Sharing: Enabled</b><p className="muted">Operational metric</p></div><div className="card"><b>Max Free Storage: 5GB</b><p className="muted">Operational metric</p></div></div>
    <div className="toolbar"><input className="input" placeholder="Search records..."/><button className="btn">Export</button></div>
    <AdminTable columns={['Name','Status','Type','Updated']} rows={rows} />
  </section>;
}
