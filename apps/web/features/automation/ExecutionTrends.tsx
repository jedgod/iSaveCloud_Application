'use client';

import {useCallback, useEffect, useId, useState} from 'react';

type Day = {day: string; confirmed: number; failed: number; cancelled: number; inFlight: number; unverified: number};
type Trends = {
  days: number; series: Day[]; successRate: number | null;
  totals: {confirmed: number; failed: number; cancelled: number; inFlight: number; unverified: number};
};
const RANGES = [7, 30, 90] as const;

const W = 560; const H = 170; const LEFT = 28; const BOTTOM = 18; const TOP = 8;

const niceMax = (value: number) => {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
};
const label = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString([], {month: 'short', day: 'numeric'});

/**
 * Execution Trends: how many automation runs really finished, per day.
 * Everything comes from recorded runs. A run is green only after its action handler confirmed completion;
 * runs that are merely queued or running are shown separately and never counted as protection delivered.
 */
export function ExecutionTrends(): React.JSX.Element {
  const [days, setDays] = useState<(typeof RANGES)[number]>(7);
  const [data, setData] = useState<Trends | null>(null);
  const [error, setError] = useState('');
  const baseId = useId();

  const load = useCallback(async (range: number) => {
    try {
      const response = await fetch(`/api/automation-trends?days=${range}`, {cache: 'no-store', credentials: 'same-origin'});
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) {
        window.location.assign(`/login?redirectTo=${encodeURIComponent(window.location.pathname)}`);
        throw new Error('Sign in to continue.');
      }
      if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Execution trends are unavailable.');
      setData(body as Trends); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Execution trends are unavailable.'); }
  }, []);
  useEffect(() => { setData(null); void load(days); }, [days, load]);

  const series = data?.series ?? [];
  const tallest = Math.max(0, ...series.map(item => item.confirmed + item.failed));
  const top = niceMax(tallest);
  const plotW = W - LEFT; const plotH = H - TOP - BOTTOM;
  const slot = series.length ? plotW / series.length : plotW;
  const barW = Math.max(3, Math.min(26, slot * 0.62));
  const y = (value: number) => TOP + plotH - (value / top) * plotH;
  const everyLabel = days === 7 ? 1 : days === 30 ? 5 : 15;
  const empty = data ? data.totals.confirmed + data.totals.failed + data.totals.cancelled + data.totals.inFlight + data.totals.unverified === 0 : false;

  return (
    <section aria-labelledby={`${baseId}-title`} className="flex flex-col rounded-xl border border-[#1b3b59] bg-[#07192d] p-3 shadow-[0_12px_35px_rgba(0,0,0,.16)] xl:col-span-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id={`${baseId}-title`} className="text-sm font-bold">Execution Trends</h2>
          <p className="text-[11px] text-slate-400">Automations that finished, confirmed by their action handler.</p>
        </div>
        <div role="group" aria-label="Time range" className="inline-flex overflow-hidden rounded-lg border border-[#1b3b59]">
          {RANGES.map(range => (
            <button key={range} type="button" aria-pressed={days === range} onClick={() => setDays(range)}
              className={`px-2.5 py-1 text-xs font-semibold ${days === range ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{range}d</button>
          ))}
        </div>
      </div>

      {error ? (
        <div role="alert" className="mt-3 rounded-lg border border-rose-400/40 bg-rose-500/10 p-3 text-xs text-rose-100">
          {error} <button type="button" onClick={() => void load(days)} className="ml-2 font-semibold underline">Try again</button>
        </div>
      ) : !data ? (
        <p className="grid flex-1 place-items-center py-10 text-xs text-slate-400">Loading execution records…</p>
      ) : (
        <>
          <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div><dt className="text-[11px] text-slate-400">Confirmed executions</dt><dd className="text-lg font-bold leading-tight text-emerald-300">{data.totals.confirmed}</dd></div>
            <div><dt className="text-[11px] text-slate-400">Failed</dt><dd className="text-lg font-bold leading-tight text-rose-300">{data.totals.failed}</dd></div>
            <div><dt className="text-[11px] text-slate-400">Queued or running</dt><dd className="text-lg font-bold leading-tight text-amber-300">{data.totals.inFlight}</dd></div>
            <div><dt className="text-[11px] text-slate-400">Success rate</dt><dd className="text-lg font-bold leading-tight">{data.successRate === null ? '—' : `${data.successRate}%`}</dd></div>
          </dl>

          {empty ? (
            <p className="mt-3 grid flex-1 place-items-center rounded-lg border border-dashed border-white/15 px-4 py-8 text-center text-xs text-slate-300">
              No automation runs were recorded in the last {days} days. Nothing is counted until a run exists and its action handler confirms it.
            </p>
          ) : (
            <>
              <svg role="img" aria-label={`Daily confirmed and failed executions for the last ${days} days`} viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full flex-1">
                {[0, 0.5, 1].map(fraction => (
                  <g key={fraction}>
                    <line x1={LEFT} x2={W} y1={y(top * fraction)} y2={y(top * fraction)} stroke="rgba(148,163,184,.18)" strokeWidth="1" />
                    <text x={LEFT - 5} y={y(top * fraction) + 3} textAnchor="end" fontSize="9" fill="#94a3b8">{Math.round(top * fraction)}</text>
                  </g>
                ))}
                {series.map((item, index) => {
                  const x = LEFT + index * slot + (slot - barW) / 2;
                  return (
                    <g key={item.day}>
                      <title>{`${label(item.day)}: ${item.confirmed} confirmed, ${item.failed} failed, ${item.inFlight} queued or running`}</title>
                      {item.confirmed ? <rect x={x} y={y(item.confirmed)} width={barW} height={plotH - (y(item.confirmed) - TOP)} rx="2" fill="#34d399" /> : null}
                      {item.failed ? <rect x={x} y={y(item.confirmed + item.failed)} width={barW} height={y(item.confirmed) - y(item.confirmed + item.failed)} rx="2" fill="#fb7185" /> : null}
                      {index % everyLabel === 0 || index === series.length - 1 ? <text x={x + barW / 2} y={H - 4} textAnchor="middle" fontSize="9" fill="#94a3b8">{label(item.day)}</text> : null}
                    </g>
                  );
                })}
              </svg>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
                <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-emerald-400" /> Confirmed by handler</span>
                <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-rose-400" /> Failed</span>
                <span className="text-slate-400">Queued or running runs are listed above, not counted as success.</span>
              </div>
              <table className="sr-only">
                <caption>Execution records by day</caption>
                <thead><tr><th>Day</th><th>Confirmed</th><th>Failed</th><th>Queued or running</th></tr></thead>
                <tbody>{series.map(item => <tr key={item.day}><td>{item.day}</td><td>{item.confirmed}</td><td>{item.failed}</td><td>{item.inFlight}</td></tr>)}</tbody>
              </table>
            </>
          )}
        </>
      )}
    </section>
  );
}
