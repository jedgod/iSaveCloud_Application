import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';

const steps = ['Confirm device status', 'Save last known location', 'Export police report', 'Contact carrier for blacklist', 'Start insurance claim'];

export default function TheftModePage() {
  return <main className="space-y-6 p-8">
    <div><h1 className="text-3xl font-bold">Theft Mode</h1><p className="text-slate-500">Assisted lost/stolen workflow with realistic platform-safe recovery actions.</p></div>
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2">Active Response <Badge className="border-red-200 bg-red-50 text-red-700">Ready</Badge></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {steps.map((step, i) => <div key={step} className="flex items-center justify-between rounded-xl border p-4"><span>{i + 1}. {step}</span><Button variant="outline">Open</Button></div>)}
      </CardContent>
    </Card>
  </main>;
}
