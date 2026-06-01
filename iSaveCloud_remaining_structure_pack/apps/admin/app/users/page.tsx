import { AdminTable } from '@/components/AdminTable';

export default function Page() {
  const rows = [
    { Name: 'Example Record A', Status: 'ACTIVE', Type: 'System', Updated: 'Today' },
    { Name: 'Example Record B', Status: 'REVIEW', Type: 'User', Updated: 'Yesterday' },
    { Name: 'Example Record C', Status: 'LOCKED', Type: 'Security', Updated: '2 days ago' }
  ];
  return <section>
    <h1 className="title">User Management</h1>
    <p className="muted">Search, suspend, verify, and review accounts.</p>
    <div className="grid" style={{marginTop:20}}><div className="card"><b>Active: 11,920</b><p className="muted">Operational metric</p></div><div className="card"><b>Suspended: 88</b><p className="muted">Operational metric</p></div><div className="card"><b>MFA Enabled: 72%</b><p className="muted">Operational metric</p></div><div className="card"><b>New Today: 104</b><p className="muted">Operational metric</p></div></div>
    <div className="toolbar"><input className="input" placeholder="Search records..."/><button className="btn">Export</button></div>
    <AdminTable columns={['Name','Status','Type','Updated']} rows={rows} />
  </section>;
}
