import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';

const rows = [
  { case: 'CASE-1001', device: 'Jerry iPhone 15 Pro', status: 'OPEN', owner: 'user@isavecloud.test' },
  { case: 'CASE-1002', device: 'Galaxy S24', status: 'REPORTED_TO_CARRIER', owner: 'demo@isavecloud.test' }
];

export default function StolenReportsPage() {
  return <main className="space-y-6 p-8">
    <h1 className="text-3xl font-bold">Stolen Reports</h1>
    <Card><CardHeader><CardTitle>Review Queue</CardTitle></CardHeader><CardContent>
      <div className="space-y-3">{rows.map(r => <div key={r.case} className="grid grid-cols-4 rounded-xl border p-4 text-sm"><span>{r.case}</span><span>{r.device}</span><span>{r.owner}</span><Badge>{r.status}</Badge></div>)}</div>
    </CardContent></Card>
  </main>;
}
