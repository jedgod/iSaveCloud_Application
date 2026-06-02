import {Activity, RefreshCcw} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Card, CardContent} from '@/components/ui/card';
import {EmptyState, InfoBox} from './shared-helpers';

type AuditItem = {
  id: string;
  action: string;
  actorRole?: string | null;
  ipAddress?: string | null;
  result: string;
  createdAt: string;
};

export function AuditDashboard({
  audit,
  onRefresh,
}: {
  audit: AuditItem[];
  onRefresh: () => void;
}) {
  const successful = audit.filter(a => a.result === 'SUCCESS').length;
  const failed = audit.filter(a => a.result === 'FAILED').length;

  return (
    <Card className="border-slate-600 bg-slate-900/95">
      <CardContent className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Activity className="h-5 w-5 text-cyan-300" />
            <div>
              <p className="text-lg font-bold text-white">Audit Dashboard</p>
              <p className="text-sm text-slate-100">
                Case activity, remote commands, and chain-of-custody entries.
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            className="border-slate-700 bg-slate-950 text-slate-100 hover:bg-slate-900"
            onClick={onRefresh}>
            <RefreshCcw className="mr-2 h-4 w-4" />
            Refresh Audit
          </Button>
        </div>

        <div className="grid gap-3 md:grid-cols-4">
          <InfoBox label="Total Logs" value={audit.length} />
          <InfoBox label="Successful" value={successful} />
          <InfoBox label="Failed" value={failed} />
          <InfoBox label="Compliance" value="Ready" />
        </div>

        {audit.length === 0 ? (
          <EmptyState text="No audit events yet for this case." />
        ) : (
          <div className="space-y-3">
            {audit.map(log => (
              <div
                key={log.id}
                className="rounded-xl border border-slate-600 bg-slate-950 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {log.action}
                    </p>
                    <p className="text-xs text-slate-100">
                      Actor: {log.actorRole ?? 'System'} · IP:{' '}
                      {log.ipAddress ?? 'Unknown'}
                    </p>
                  </div>
                  <Badge className="border border-cyan-300/40 bg-cyan-500/20 text-cyan-100">
                    {log.result}
                  </Badge>
                </div>
                <p className="mt-2 text-xs text-slate-300">
                  {new Date(log.createdAt).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
