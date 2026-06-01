import { AdminTable } from '@/components/AdminTable';

export default function Page() {
  const rows = [
    { Name: 'Example Record A', Status: 'ACTIVE', Type: 'System', Updated: 'Today' },
    { Name: 'Example Record B', Status: 'REVIEW', Type: 'User', Updated: 'Yesterday' },
    { Name: 'Example Record C', Status: 'LOCKED', Type: 'Security', Updated: '2 days ago' }
  ];
  return <section>
    <h1 className="title">Admin Command Center</h1>
    <p className="muted">Storage, revenue, security, and user health overview.</p>
    <div className="grid" style={{marginTop:20}}><div className="card"><b>Users: 12,420</b><p className="muted">Operational metric</p></div><div className="card"><b>Files: 1.8M</b><p className="muted">Operational metric</p></div><div className="card"><b>Storage: 94 TB</b><p className="muted">Operational metric</p></div><div className="card"><b>MRR: $42,900</b><p className="muted">Operational metric</p></div></div>
    <div className="toolbar"><input className="input" placeholder="Search records..."/><button className="btn">Export</button></div>
    <AdminTable columns={['Name','Status','Type','Updated']} rows={rows} />
  </section>;
}
