'use client';

import type React from 'react';
import {
  Download,
  FileArchive,
  FileJson,
  FileSpreadsheet,
  FileText,
  Table,
} from 'lucide-react';
import {toast} from 'sonner';
import {
  downloadEvidenceExport,
  type EvidenceExportFormat,
} from '@/lib/evidence-export-api';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {useI18n} from '@/components/i18n-provider';

type Props = {
  caseId?: string | null;
  onExport?: (format: EvidenceExportFormat) => void;
};

const exportOptions: {
  label: string;
  format: EvidenceExportFormat;
  icon: React.ReactElement;
  description: string;
}[] = [
  {
    label: 'JSON Forensics',
    format: 'json',
    icon: <FileJson className="mt-0.5 h-4 w-4 text-cyan-200" />,
    description: 'Machine-readable forensic record',
  },
  {
    label: 'PDF Report',
    format: 'pdf',
    icon: <FileText className="mt-0.5 h-4 w-4 text-cyan-200" />,
    description: 'Human-readable police or insurance report',
  },
  {
    label: 'Excel Workbook',
    format: 'xlsx',
    icon: <FileSpreadsheet className="mt-0.5 h-4 w-4 text-cyan-200" />,
    description: 'Spreadsheet analysis format',
  },
  {
    label: 'CSV Table',
    format: 'csv',
    icon: <Table className="mt-0.5 h-4 w-4 text-cyan-200" />,
    description: 'Simple table export',
  },
  {
    label: 'Evidence Bundle ZIP',
    format: 'zip',
    icon: <FileArchive className="mt-0.5 h-4 w-4 text-cyan-200" />,
    description: 'JSON, PDF, XLSX, CSV, manifest, hash',
  },
];

export function EvidenceExportMenu({caseId, onExport}: Props) {
  const {t, tx} = useI18n();
  async function handleExport(format: EvidenceExportFormat) {
    if (!caseId) {
      return;
    }

    try {
      await downloadEvidenceExport(caseId, format);
      onExport?.(format);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t('web.evidenceExportMenu.unableToStartEvidenceExport');
      toast.error(message);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="bg-cyan-400 text-slate-950 hover:bg-cyan-300">
          <Download className="mr-2 h-4 w-4" />
          {t('web.activity.export')}
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        className="w-80 border-slate-700! bg-slate-950! text-slate-100!">
        <DropdownMenuLabel className="text-slate-50">
          {t('web.evidenceExportMenu.chooseExportFormat')}
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="bg-slate-700" />

        {exportOptions.map(item => (
          <DropdownMenuItem
            key={item.format}
            onClick={() => {
              void handleExport(item.format);
            }}
            className="flex cursor-pointer items-start gap-3 rounded-lg p-3 text-slate-100! hover:bg-slate-800! disabled:cursor-not-allowed disabled:opacity-60"
            aria-disabled={!caseId}>
            {item.icon}
            <div>
              <p className="font-semibold text-slate-50">{tx(item.label)}</p>
              <p className="text-xs text-slate-300">{tx(item.description)}</p>
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
