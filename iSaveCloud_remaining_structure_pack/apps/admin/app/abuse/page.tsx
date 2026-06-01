import { AdminTable } from '@/components/AdminTable';

export default function Page() {
  const rows = [
    { Name: 'Example Record A', Status: 'ACTIVE', Type: 'System', Updated: 'Today' },
    { Name: 'Example Record B', Status: 'REVIEW', Type: 'User', Updated: 'Yesterday' },
    { Name: 'Example Record C', Status: 'LOCKED', Type: 'Security', Updated: '2 days ago' }
  ];
  return <section>
    <h1 className="title">Abuse Review</h1>
    <p className="muted">Handle malware, illegal content flags, and reports.</p>
    <div className="grid" style={{marginTop:20}}><div className="card"><b>Open Reports: 24</b><p className="muted">Operational metric</p></div><div className="card"><b>SLA Breach: 1</b><p className="muted">Operational metric</p></div><div className="card"><b>Auto Flags: 43</b><p className="muted">Operational metric</p></div><div className="card"><b>Appeals: 5</b><p className="muted">Operational metric</p></div></div>
    <div className="toolbar"><input className="input" placeholder="Search records..."/><button className="btn">Export</button></div>
    <AdminTable columns={['Name','Status','Type','Updated']} rows={rows} />
  </section>;
}
