'use client';

import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  PlayCircle,
  RefreshCw,
  Server,
  ShieldCheck,
  TableProperties,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {liveRequest} from '@/lib/live-api-client';
import {useI18n} from '@/components/i18n-provider';

type TableInfo = {
  name: string;
  rows: number;
  ready?: boolean;
};

type DatabaseStatus = {
  ok: boolean;
  now?: string;
  error?: string;
  initialized?: boolean;
  connection?: {
    database?: string;
    user?: string;
    host?: string | null;
    port?: number | null;
    size?: string;
    version?: string;
  };
  totals?: {
    tables: number;
    rows: number;
    coreTablesReady: number;
    coreTablesExpected: number;
  };
  coreTables?: TableInfo[];
  tables?: TableInfo[];
};

function formatDate(value?: string): string {
  if (!value) {
    return 'Not checked';
  }

  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(value));
}

function compactVersion(value?: string): string {
  if (!value) {
    return 'PostgreSQL';
  }
  return value.split(' on ')[0] || value;
}

export default function DatabasePage(): React.JSX.Element {
  const {t} = useI18n();
  const [status, setStatus] = useState<DatabaseStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [initializing, setInitializing] = useState(false);
  const [message, setMessage] = useState('');

  const coreReady = status?.totals
    ? status.totals.coreTablesReady === status.totals.coreTablesExpected
    : false;

  const topTables = useMemo(
    () => [...(status?.tables ?? [])].sort((a, b) => b.rows - a.rows).slice(0, 8),
    [status?.tables],
  );

  async function loadStatus(): Promise<void> {
    setLoading(true);
    setMessage('');
    try {
      const data = await liveRequest<DatabaseStatus>('/database/status');
      setStatus(data);
      setMessage(t('web.database.databaseStatusRefreshedFromThe'));
    } catch (error) {
      setStatus({
        ok: false,
        error: error instanceof Error ? error.message : t('web.database.databaseStatusFailed'),
      });
      setMessage(t('web.database.databaseStatusIsUnavailableConfirm'));
    } finally {
      setLoading(false);
    }
  }

  async function initialize(): Promise<void> {
    setInitializing(true);
    setMessage(t('web.database.initializingPostgresqlSchema'));
    try {
      const data = await liveRequest<DatabaseStatus>('/database/initialize', {
        method: 'POST',
      });
      setStatus(data);
      setMessage(t('web.database.databaseInitializedAndVerifiedSuccessfully'));
    } catch (error) {
      setStatus(current => ({
        ...(current ?? {ok: false}),
        ok: false,
        error: error instanceof Error ? error.message : t('web.database.databaseInitializationFailed'),
      }));
      setMessage(t('web.database.databaseInitializationFailedCheckPostgresql'));
    } finally {
      setInitializing(false);
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  return (
    <AppShell
      backgroundClassName="bg-slate-950 text-white"
      contentClassName="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <header className="rounded-3xl border border-white/10 bg-linear-to-br from-slate-900 via-slate-900 to-blue-950 p-6 shadow-2xl shadow-blue-950/30 md:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-cyan-300/25 bg-cyan-300/10 px-3 py-1 text-xs font-black uppercase tracking-[0.18em] text-cyan-100">
              <Database className="h-4 w-4" /> {t('web.database.postgresqlControlCenter')}
            </p>
            <h1 className="mt-4 text-3xl font-black md:text-5xl">{t('web.database.database')}</h1>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300 md:text-base">
              {t('web.database.initializeVerifyAndMonitorThe')}
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={loadStatus}
              disabled={loading || initializing}
              className="inline-flex h-12 items-center gap-2 rounded-xl border border-white/15 bg-white/8 px-4 text-sm font-black text-white hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-60">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              {t('web.advanced.refresh')}
            </button>
            <button
              type="button"
              onClick={initialize}
              disabled={loading || initializing}
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-cyan-400 px-5 text-sm font-black text-slate-950 shadow-lg shadow-cyan-500/20 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60">
              <PlayCircle className="h-5 w-5" />
              {initializing ? t('web.database.initializing') : t('web.database.initializeDatabase')}
            </button>
          </div>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          icon={<ShieldCheck className="h-5 w-5" />}
          label={t('web.database.connection')}
          value={status?.ok ? 'Online' : 'Offline'}
          tone={status?.ok ? 'good' : 'danger'}
        />
        <MetricCard
          icon={<TableProperties className="h-5 w-5" />}
          label={t('web.database.tables')}
          value={String(status?.totals?.tables ?? 0)}
          detail={`${status?.totals?.rows ?? 0} total rows`}
        />
        <MetricCard
          icon={<CheckCircle2 className="h-5 w-5" />}
          label={t('web.database.coreSchema')}
          value={status?.totals ? `${status.totals.coreTablesReady}/${status.totals.coreTablesExpected}` : '0/0'}
          detail={coreReady ? t('web.database.requiredTablesReady') : t('web.database.initializationNeeded')}
          tone={coreReady ? 'good' : 'warning'}
        />
        <MetricCard
          icon={<Server className="h-5 w-5" />}
          label={t('web.database.databaseSize')}
          value={status?.connection?.size ?? 'Unknown'}
          detail={status?.connection?.database ?? 'isavecloud'}
        />
      </section>

      {message ? (
        <div
          className={`rounded-2xl border p-4 text-sm font-semibold ${
            status?.ok
              ? 'border-emerald-300/25 bg-emerald-400/10 text-emerald-100'
              : 'border-amber-300/25 bg-amber-400/10 text-amber-100'
          }`}>
          {message}
        </div>
      ) : null}

      <section className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black">{t('web.database.connectionDetails')}</h2>
              <p className="mt-1 text-sm text-slate-400">{t('web.database.livePostgresqlConnectionReportedBy')}</p>
            </div>
            {status?.ok ? (
              <span className="rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-black text-emerald-100">{t('web.database.connected')}</span>
            ) : (
              <span className="rounded-full bg-red-400/15 px-3 py-1 text-xs font-black text-red-100">{t('web.database.needsAttention')}</span>
            )}
          </div>

          <dl className="mt-5 grid gap-3 text-sm">
            <Detail label={t('web.database.database')} value={status?.connection?.database ?? 'Unavailable'} />
            <Detail label={t('web.dashboard.user')} value={status?.connection?.user ?? 'Unavailable'} />
            <Detail label={t('web.database.host')} value={status?.connection?.host ?? 'localhost'} />
            <Detail label={t('web.database.port')} value={String(status?.connection?.port ?? 5432)} />
            <Detail label={t('web.database.checkedAt')} value={formatDate(status?.now)} />
            <Detail label={t('web.database.version')} value={compactVersion(status?.connection?.version)} />
          </dl>

          {status?.error ? (
            <div className="mt-5 rounded-2xl border border-red-300/25 bg-red-500/10 p-4 text-sm text-red-100">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                <p className="break-words">{status.error}</p>
              </div>
            </div>
          ) : null}
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black">{t('web.database.coreApplicationTables')}</h2>
              <p className="mt-1 text-sm text-slate-400">{t('web.database.requiredSchemaForAuthDevices')}</p>
            </div>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {(status?.coreTables ?? []).map(table => (
              <div
                key={table.name}
                className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-black text-white">{table.name}</p>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-black ${
                      table.ready
                        ? 'bg-emerald-400/15 text-emerald-100'
                        : 'bg-amber-400/15 text-amber-100'
                    }`}>
                    {table.ready ? t('web.advanced.ready') : t('web.database.missing')}
                  </span>
                </div>
                <p className="mt-2 text-xs font-semibold text-slate-400">{table.rows} rows</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-white/10 bg-white/5 p-5">
        <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 className="text-xl font-black">{t('web.database.tableInventory')}</h2>
            <p className="mt-1 text-sm text-slate-400">{t('web.database.largestTablesFromTheLive')}</p>
          </div>
          <p className="text-sm font-bold text-slate-300">{t('web.database.top')} {topTables.length} {t('web.database.byRowCount')}</p>
        </div>

        <div className="mt-5 overflow-hidden rounded-2xl border border-white/10">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-slate-900 text-xs uppercase tracking-[0.14em] text-slate-400">
              <tr>
                <th className="px-4 py-3">{t('web.database.table')}</th>
                <th className="px-4 py-3 text-right">{t('web.database.rows')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {topTables.map(table => (
                <tr key={table.name} className="bg-slate-950/40">
                  <td className="px-4 py-3 font-semibold text-white">{table.name}</td>
                  <td className="px-4 py-3 text-right font-black text-cyan-100">{table.rows}</td>
                </tr>
              ))}
              {!topTables.length ? (
                <tr>
                  <td className="px-4 py-6 text-slate-400" colSpan={2}>
                    {t('web.database.noTableDataLoadedYet')}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </AppShell>
  );
}

function MetricCard({
  icon,
  label,
  value,
  detail,
  tone = 'neutral',
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail?: string;
  tone?: 'neutral' | 'good' | 'warning' | 'danger';
}): React.JSX.Element {
  const toneClass = {
    neutral: 'border-cyan-300/20 bg-cyan-400/10 text-cyan-100',
    good: 'border-emerald-300/20 bg-emerald-400/10 text-emerald-100',
    warning: 'border-amber-300/20 bg-amber-400/10 text-amber-100',
    danger: 'border-red-300/20 bg-red-400/10 text-red-100',
  }[tone];

  return (
    <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
      <div className={`grid h-11 w-11 place-items-center rounded-xl border ${toneClass}`}>
        {icon}
      </div>
      <p className="mt-4 text-sm font-bold text-slate-400">{label}</p>
      <p className="mt-1 text-3xl font-black text-white">{value}</p>
      {detail ? <p className="mt-1 text-sm text-slate-400">{detail}</p> : null}
    </div>
  );
}

function Detail({label, value}: {label: string; value: string}): React.JSX.Element {
  return (
    <div className="grid gap-1 rounded-2xl border border-white/10 bg-slate-950/60 p-4 sm:grid-cols-[140px_1fr] sm:items-center">
      <dt className="text-xs font-black uppercase tracking-[0.14em] text-slate-500">{label}</dt>
      <dd className="break-words text-sm font-semibold text-slate-100">{value}</dd>
    </div>
  );
}