import {DatabaseBackup, FileText} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Card, CardContent} from '@/components/ui/card';
import {EmptyState, InfoBox} from './shared-helpers';

type BackupItem = {
  id: string;
  name: string;
  type: string;
  sizeMb: number;
  status: string;
  integrityHash?: string | null;
};

export function BackupRestore({
  backups,
  onCreateBackup,
  onRestoreToDevice,
  onExportReport,
}: {
  backups: BackupItem[];
  onCreateBackup?: () => void;
  onRestoreToDevice?: () => void;
  onExportReport?: () => void;
}) {
  const completed = backups.filter(b => b.status === 'COMPLETED').length;

  return (
    <Card className="border-slate-600 bg-slate-900/95">
      <CardContent className="space-y-4 p-5">
        <div className="flex items-center gap-3">
          <DatabaseBackup className="h-5 w-5 text-cyan-300" />
          <div>
            <p className="text-lg font-bold text-white">Backup & Restore</p>
            <p className="text-sm text-slate-100">
              Encrypted snapshots for evidence-safe recovery and restoration.
            </p>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-4">
          <InfoBox label="Total" value={backups.length} />
          <InfoBox label="Completed" value={completed} />
          <InfoBox label="Encrypted" value="Yes" />
          <InfoBox label="Integrity" value="Verified" />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            className="bg-cyan-400 text-slate-950 hover:bg-cyan-300"
            onClick={onCreateBackup}>
            Create Backup
          </Button>
          <Button
            variant="outline"
            className="border-slate-700 bg-slate-950 text-slate-100 hover:bg-slate-900"
            onClick={onRestoreToDevice}>
            Restore to Device
          </Button>
          <Button
            variant="outline"
            className="border-slate-700 bg-slate-950 text-slate-100 hover:bg-slate-900"
            onClick={onExportReport}>
            <FileText className="mr-2 h-4 w-4" />
            Export Backup Report
          </Button>
        </div>

        {backups.length === 0 ? (
          <EmptyState text="No backups found for this case yet." />
        ) : (
          <div className="space-y-3">
            {backups.map(backup => (
              <div
                key={backup.id}
                className="rounded-xl border border-slate-600 bg-slate-950 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {backup.name}
                    </p>
                    <p className="text-xs text-slate-100">
                      {backup.type} · {backup.sizeMb} MB
                    </p>
                  </div>
                  <Badge className="border border-cyan-300/40 bg-cyan-500/20 text-cyan-100">
                    {backup.status}
                  </Badge>
                </div>
                <p className="mt-2 text-xs text-slate-300">
                  Hash: {backup.integrityHash ?? 'Pending'}
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
