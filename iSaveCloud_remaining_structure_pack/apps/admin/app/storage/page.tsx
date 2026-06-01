import { AdminTable } from '@/components/AdminTable';

export default function Page() {
  const rows = [
    { Name: 'Example Record A', Status: 'ACTIVE', Type: 'System', Updated: 'Today' },
    { Name: 'Example Record B', Status: 'REVIEW', Type: 'User', Updated: 'Yesterday' },
    { Name: 'Example Record C', Status: 'LOCKED', Type: 'Security', Updated: '2 days ago' }
  ];
  return <section>
    <h1 className="title">Storage Operations</h1>
    <p className="muted">Monitor object storage, quotas, and replication.</p>
    <div className="grid" style={{marginTop:20}}><div className="card"><b>S3 Healthy</b><p className="muted">Operational metric</p></div><div className="card"><b>R2 Healthy</b><p className="muted">Operational metric</p></div><div className="card"><b>Backups: 99.9%</b><p className="muted">Operational metric</p></div><div className="card"><b>Quota Alerts: 31</b><p className="muted">Operational metric</p></div></div>
    <div className="toolbar"><input className="input" placeholder="Search records..."/><button className="btn">Export</button></div>
    <AdminTable columns={['Name','Status','Type','Updated']} rows={rows} />
  </section>;
}
