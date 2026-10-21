'use client';

import {useEffect, useRef, useState} from 'react';
import {useParams} from 'next/navigation';
import {Activity, DatabaseBackup, MapPin, ShieldCheck} from 'lucide-react';
import {apiGet, subscribeCaseLive} from '@/lib/recovery-api';
import {emitModuleSync} from '@/lib/module-sync-bus';
import {Card, CardContent} from '@/components/ui/card';
import {Separator} from '@/components/ui/separator';
import {EvidenceTimeline} from './_components/evidence-timeline';
import {LocationTimeline} from './_components/location-timeline';
import {BackupRestore} from './_components/backup-restore';
import {AuditDashboard} from './_components/audit-dashboard';
import {useI18n} from '@/components/i18n-provider';

type TabKey = 'evidence' | 'location' | 'backup' | 'audit';

type EvidenceItem = {
  id: string;
  type: string;
  severity: string;
  title: string;
  description?: string | null;
  createdAt: string;
};

type LocationItem = {
  id: string;
  latitude: number;
  longitude: number;
  address?: string | null;
  accuracy?: number | null;
  source: string;
  battery?: number | null;
  network?: string | null;
  createdAt: string;
};

type BackupItem = {
  id: string;
  name: string;
  type: string;
  sizeMb: number;
  status: string;
  integrityHash?: string | null;
};

type AuditItem = {
  id: string;
  action: string;
  actorRole?: string | null;
  ipAddress?: string | null;
  result: string;
  createdAt: string;
};

type LiveSnapshot = {
  evidenceCount: number;
  latestLocation?: {accuracy?: number | null} | null;
  backupCount: number;
  auditCount: number;
  updatedAt: string;
};

const tabs: Array<{key: TabKey; label: string}> = [
  {key: 'evidence', label: 'Evidence Timeline'},
  {key: 'location', label: 'Location Timeline'},
  {key: 'backup', label: 'Backup & Restore'},
  {key: 'audit', label: 'Audit Dashboard'},
];

export default function RecoveryCasePage() {
  const {tx} = useI18n();
  const params = useParams<{caseId: string}>();
  const caseId = Array.isArray(params.caseId)
    ? params.caseId[0]
    : params.caseId;
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>('evidence');
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [audit, setAudit] = useState<AuditItem[]>([]);
  const [live, setLive] = useState<LiveSnapshot | null>(null);

  async function loadAll() {
    const [e, l, b, a] = await Promise.all([
      apiGet<EvidenceItem[]>(`/recovery/cases/${caseId}/evidence`),
      apiGet<LocationItem[]>(`/recovery/cases/${caseId}/locations`),
      apiGet<BackupItem[]>(`/recovery/cases/${caseId}/backups`),
      apiGet<AuditItem[]>(`/recovery/cases/${caseId}/audit`),
    ]);

    setEvidence(e);
    setLocations(l);
    setBackups(b);
    setAudit(a);
  }

  async function onAuditRefresh() {
    await loadAll();
    if (!caseId) {
      return;
    }

    emitModuleSync({
      topic: 'recovery',
      action: 'audit-refreshed',
      source: 'recovery-case-page',
      payload: {caseId},
    });
  }

  function onEvidenceExport(format: 'json' | 'pdf' | 'xlsx' | 'csv' | 'zip') {
    if (!caseId) {
      return;
    }

    emitModuleSync({
      topic: 'recovery',
      action: 'evidence-exported',
      source: 'recovery-case-page',
      payload: {caseId, count: evidence.length, format},
    });
  }

  useEffect(() => {
    if (!caseId) {
      return;
    }

    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }

    void loadAll();

    const close = subscribeCaseLive(caseId, data => {
      setLive(data as LiveSnapshot);

      if (refreshTimerRef.current) {
        return;
      }

      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        void loadAll();
      }, 500);
    });

    return () => {
      close();
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId]);

  return (
    <div className="space-y-5 rounded-2xl border border-slate-700 bg-slate-950/95 p-4 text-white shadow-[0_10px_30px_rgba(2,6,23,0.55)] md:p-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-700 pb-1.5">
        {tabs.map(tab => {
          const isActive = activeTab === tab.key;

          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`relative rounded-lg border px-3 py-2 text-sm font-semibold md:text-base transition ${
                isActive
                  ? 'border-cyan-300/60 bg-cyan-500/20 text-cyan-100'
                  : 'border-slate-600 bg-slate-900 text-slate-100 hover:border-cyan-400/50 hover:text-white'
              }`}>
              {tx(tab.label)}
            </button>
          );
        })}
      </div>

      <LiveStrip live={live} />

      <Separator className="mt-1.5 bg-slate-800" />

      <div className="pt-0.5">
        {activeTab === 'evidence' ? (
          <EvidenceTimeline
            evidence={evidence}
            caseId={caseId}
            onRefresh={() => {
              void loadAll();
            }}
            onExport={onEvidenceExport}
          />
        ) : null}
        {activeTab === 'location' ? (
          <LocationTimeline locations={locations} />
        ) : null}
        {activeTab === 'backup' ? <BackupRestore backups={backups} /> : null}
        {activeTab === 'audit' ? (
          <AuditDashboard
            audit={audit}
            onRefresh={() => void onAuditRefresh()}
          />
        ) : null}
      </div>
    </div>
  );
}

function LiveStrip({live}: {live: LiveSnapshot | null}) {
  const {t} = useI18n();
  return (
    <div className="grid gap-3 md:grid-cols-4 md:gap-4">
      <MetricCard
        icon={<ShieldCheck className="h-4 w-4 text-cyan-300" />}
        label={t('web.caseId.evidenceEvents')}
        value={live?.evidenceCount ?? 0}
      />
      <MetricCard
        icon={<MapPin className="h-4 w-4 text-cyan-300" />}
        label={t('web.caseId.latestAccuracy')}
        value={
          live?.latestLocation?.accuracy
            ? `${live.latestLocation.accuracy}m`
            : 'No signal'
        }
      />
      <MetricCard
        icon={<DatabaseBackup className="h-4 w-4 text-cyan-300" />}
        label={t('web.caseId.backups')}
        value={live?.backupCount ?? 0}
      />
      <MetricCard
        icon={<Activity className="h-4 w-4 text-cyan-300" />}
        label={t('web.caseId.auditLogs')}
        value={live?.auditCount ?? 0}
      />
    </div>
  );
}

function MetricCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
}) {
  const {tx} = useI18n();
  return (
    <Card className="h-full border-slate-600 bg-slate-900">
      <CardContent className="flex h-full min-h-24 items-center justify-center gap-3 px-4 py-6">
        <div className="shrink-0">{icon}</div>
        <div className="leading-none">
          <p className="text-xs uppercase tracking-wide text-slate-100">
            {tx(label)}
          </p>
          <p className="text-sm font-semibold text-white">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}
