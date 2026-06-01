import { Card, CardContent, CardTitle } from '@/components/ui/card';

const gaps = [
  'Production refresh-token rotation and 2FA enforcement',
  'Real FCM/APNs push notification delivery',
  'Maps, geofencing, and background-location permission flow',
  'Stripe billing checkout, webhooks, and entitlement enforcement',
  'S3/R2 encrypted cloud storage with signed upload URLs',
  'Recovery PDF exports for police, carrier, and insurance workflows',
  'Admin case management and audit-log filtering',
];

export default function GapsPage() {
  return (
    <main className="min-h-screen bg-slate-50 p-8">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-3xl font-black tracking-tight">iSave Cloud Gap Analysis</h1>
        <p className="mt-2 text-slate-600">Remaining work before production launch.</p>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {gaps.map((gap, index) => (
            <Card key={gap}>
              <CardTitle>{index + 1}. {gap}</CardTitle>
              <CardContent>Priority implementation item for the next enterprise sprint.</CardContent>
            </Card>
          ))}
        </div>
      </div>
    </main>
  );
}
