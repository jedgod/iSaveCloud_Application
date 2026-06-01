import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Button } from '../../components/ui/button';

export default function RecoveryReportPage() {
  return <main className="space-y-6 p-8">
    <div><h1 className="text-3xl font-bold">Recovery Reports</h1><p className="text-slate-500">Generate police, carrier, and insurance claim packages.</p></div>
    <div className="grid gap-4 md:grid-cols-3">
      {['Police Report', 'Carrier Blacklist Request', 'Insurance Claim'].map((title) => <Card key={title}>
        <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
        <CardContent className="space-y-3"><p className="text-sm text-slate-600">Includes device details, identifiers, ownership proof, event timeline, and contact information.</p><Button>Create</Button></CardContent>
      </Card>)}
    </div>
  </main>;
}
