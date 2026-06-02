import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Card, CardContent, CardHeader, CardTitle} from '@/components/ui/card';

export function ActiveRecoveryCase({
  activeCase,
  onGenerateReport,
}: {
  activeCase: any;
  onGenerateReport: () => void;
}) {
  if (!activeCase) {
    return (
      <Card className="border-slate-800 bg-slate-900/80 text-white xl:col-span-4">
        <CardContent className="p-4">
          <p className="text-sm font-semibold text-slate-200">
            No active recovery case
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Report a missing or stolen device to open a case and enable recovery
            actions.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-slate-800 bg-slate-900/80 text-white shadow-[0_0_40px_rgba(12,74,110,0.18)] xl:col-span-4">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <CardTitle className="text-xl">Active Recovery Case</CardTitle>
          <Badge className="border-red-400/30 bg-red-950/80 text-red-300">
            {activeCase.type}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-14 w-10 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-xs text-slate-400">
            DEV
          </div>
          <div>
            <h3 className="text-lg font-bold">
              {activeCase.device?.name ?? activeCase.deviceId}
            </h3>
            <p className="text-sm text-slate-400">Case ID: {activeCase.id}</p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs">
          <div>
            <p className="text-slate-500">Reported</p>
            <p>{new Date(activeCase.openedAt).toLocaleString()}</p>
          </div>
          <div>
            <p className="text-slate-500">Status</p>
            <p className="text-red-400 uppercase">
              {activeCase.status === 'OPEN'
                ? 'LOST MODE ACTIVE'
                : activeCase.status}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Police No.</p>
            <p>{activeCase.policeCaseNo ?? 'N/A'}</p>
          </div>
        </div>

        <Button
          onClick={onGenerateReport}
          className="w-full rounded-lg bg-cyan-400 text-slate-950 hover:bg-cyan-300">
          Generate Police Report
        </Button>
      </CardContent>
    </Card>
  );
}
