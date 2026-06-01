import { AdminTable } from '@/components/AdminTable';

export default function Page() {
  const rows = [
    { Name: 'Example Record A', Status: 'ACTIVE', Type: 'System', Updated: 'Today' },
    { Name: 'Example Record B', Status: 'REVIEW', Type: 'User', Updated: 'Yesterday' },
    { Name: 'Example Record C', Status: 'LOCKED', Type: 'Security', Updated: '2 days ago' }
  ];
  return <section>
    <h1 className="title">Security Events</h1>
    <p className="muted">Risk logins, device changes, sharing anomalies.</p>
    <div className="grid" style={{marginTop:20}}><div className="card"><b>High Risk: 7</b><p className="muted">Operational metric</p></div><div className="card"><b>Medium Risk: 91</b><p className="muted">Operational metric</p></div><div className="card"><b>Blocked IPs: 222</b><p className="muted">Operational metric</p></div><div className="card"><b>Revoked Sessions: 43</b><p className="muted">Operational metric</p></div></div>
    <div className="toolbar"><input className="input" placeholder="Search records..."/><button className="btn">Export</button></div>
    <AdminTable columns={['Name','Status','Type','Updated']} rows={rows} />
  </section>;
}
