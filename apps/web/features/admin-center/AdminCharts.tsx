'use client';

/**
 * The interactive charts on the Admin Center overview.
 *
 * - PosturePanel: a segmented gauge (one segment per check), linked both ways with the check list.
 * - TrendPanel: alerts per day as a line, stacked bars by severity, or a table; crosshair + tooltip that
 *   snaps to the nearest day, click (or Enter) to pin a day, arrow keys to move between days.
 * - SeverityPanel: a donut linked with its legend; clicking a slice or a legend row filters the trend and
 *   the recent events to that severity (the filter state lives in AdminCenter).
 */
import {useEffect, useId, useMemo, useRef, useState} from 'react';
import type {KeyboardEvent, ReactNode} from 'react';
import {Check, Pin, X} from 'lucide-react';
import {donutArcs} from '../staff-management/staff-data';
import {CHECK_HINTS, SEVERITIES, chartGeometry, formatDay} from './admin-data';
import type {CheckKey, CheckState, PostureCheck, PostureScore, Severity, SeverityDay} from './admin-data';

const SURFACE = '#07192d';
const TRACK = '#10233b';
const GRID = '#173452';
const AXIS_TEXT = '#94a3b8';
const TOTAL_COLOR = '#a78bfa';
const TREND_KEYS: ReadonlyArray<Severity> = ['critical', 'high', 'medium', 'low'];
const SEVERITY = Object.fromEntries(SEVERITIES.map(item => [item.key, item])) as Record<Severity, (typeof SEVERITIES)[number]>;
const count = (value: unknown): number => Number(value) || 0;
/** The donut's centre figure: exact up to 9,999, then compact (12.3K, 1.2M) so it always fits inside the ring. */
const centreFigure = (value: number): string =>
  value < 10_000 ? value.toLocaleString('en-US') : new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 1}).format(value);
const centreSize = (text: string): string => (text.length <= 3 ? 'text-[22px]' : text.length <= 4 ? 'text-lg' : 'text-base');

/** Paints a mark in once after mount (motion-safe classes skip the animation for reduced-motion users). */
function useDrawn(): boolean {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return drawn;
}

// ---------------------------------------------------------------- security posture

const CHECK_COLOR: Record<CheckState, string> = {pass: '#22c55e', fail: '#ef4444', unknown: '#475569'};
const CHECK_WORD: Record<CheckState, string> = {pass: 'Passing', fail: 'Failing', unknown: 'Not evaluated'};
const CHECK_ORDER: Record<CheckState, number> = {pass: 0, fail: 1, unknown: 2};
const SCORE_PILL: Record<'green' | 'teal' | 'amber' | 'blue', string> = {
  green: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300',
  teal: 'border-teal-400/40 bg-teal-500/10 text-teal-300',
  amber: 'border-amber-400/40 bg-amber-500/10 text-amber-300',
  blue: 'border-sky-400/40 bg-sky-500/10 text-sky-300',
};

export function PosturePanel({checks, score}: {checks: ReadonlyArray<PostureCheck>; score: PostureScore}): React.JSX.Element {
  const [active, setActive] = useState<CheckKey | null>(null);
  const drawn = useDrawn();
  // Passing segments first, so the green run reads like a fill; checks that could not be evaluated trail in gray.
  const ordered = useMemo(() => [...checks].sort((a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state]), [checks]);
  const focus = active ? checks.find(check => check.key === active) ?? null : null;
  const segment = ordered.length > 0 ? 100 / ordered.length : 0;
  const gap = ordered.length > 1 ? 1.8 : 0;
  const arc = 'M14 70 A56 56 0 0 1 126 70';
  const {percent, passing, evaluated, label} = score;
  const tone = percent === null ? 'blue' : percent === 100 ? 'green' : percent >= 80 ? 'teal' : 'amber';

  return (
    <div className="mt-1 flex items-center gap-3">
      <div className="flex w-[160px] shrink-0 flex-col items-center">
        <div className="relative h-[85px] w-[156px]">
          <svg viewBox="0 4 140 76" role="img" aria-label={percent === null ? 'Security posture could not be evaluated' : `${passing} of ${evaluated} security checks passing (${percent}%)`} className="h-full w-full overflow-visible">
            <path d={arc} pathLength={100} fill="none" stroke={TRACK} strokeWidth="12" />
            {ordered.map((check, index) => {
              const on = active === check.key;
              return (
                <path
                  key={check.key}
                  d={arc}
                  pathLength={100}
                  fill="none"
                  stroke={CHECK_COLOR[check.state]}
                  strokeWidth={on ? 16 : 12}
                  strokeDasharray={`${drawn ? Math.max(segment - gap, 0.5) : 0} 200`}
                  strokeDashoffset={-(index * segment + gap / 2)}
                  opacity={active && !on ? 0.3 : 1}
                  className="cursor-pointer motion-safe:transition-[stroke-dasharray,stroke-width,opacity] motion-safe:duration-500 motion-safe:ease-out"
                  style={{transitionDelay: drawn && !active ? `${index * 70}ms` : '0ms'}}
                  onPointerEnter={() => setActive(check.key)}
                  onPointerLeave={() => setActive(null)}
                />
              );
            })}
          </svg>
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-5 bottom-0.5 text-center">
            {focus ? (
              <>
                <span className="block truncate text-[13px] font-bold leading-tight">{focus.label}</span>
                <span className="block text-[10px] font-semibold" style={{color: CHECK_COLOR[focus.state] === CHECK_COLOR.unknown ? AXIS_TEXT : CHECK_COLOR[focus.state]}}>{CHECK_WORD[focus.state]}</span>
              </>
            ) : (
              <>
                <span className="block text-[26px] font-bold leading-none tabular-nums">{percent === null ? '—' : `${percent}%`}</span>
                <span className="block text-[10px] text-slate-300">Checks passing</span>
              </>
            )}
          </div>
        </div>
        <span className={`mt-0.5 inline-flex items-center gap-1 rounded-full border px-2 py-px text-[10px] font-semibold ${SCORE_PILL[tone]}`}>
          {percent === 100 ? <Check aria-hidden="true" className="h-3 w-3" /> : null}
          {label}{evaluated > 0 ? ` · ${passing}/${evaluated}` : ''}
        </span>
      </div>
      {/* One shared grid (rows are subgrids): names right-aligned with their status icon beside the detail column, so every
          icon sits next to its value and the values start on one line. */}
      <ul className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-y-px text-xs">
        {checks.map(check => (
          <li
            key={check.key}
            tabIndex={0}
            title={CHECK_HINTS[check.key]}
            onPointerEnter={() => setActive(check.key)}
            onPointerLeave={() => setActive(null)}
            onFocus={() => setActive(check.key)}
            onBlur={() => setActive(null)}
            className={`col-span-2 grid cursor-default grid-cols-subgrid items-center gap-x-2 rounded-md px-1 py-px outline-none transition-colors focus-visible:ring-1 focus-visible:ring-violet-400 ${active === check.key ? 'bg-white/[.07]' : ''}`}>
            <span className="flex min-w-0 items-center justify-end gap-1.5 text-right text-slate-200">
              <span className="truncate">{check.label}</span>
              <span aria-hidden="true" className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold ${check.state === 'pass' ? 'bg-emerald-500 text-white' : check.state === 'fail' ? 'bg-rose-500 text-white' : 'bg-slate-600 text-slate-200'}`}>
                {check.state === 'pass' ? <Check className="h-3 w-3" strokeWidth={3} /> : check.state === 'fail' ? '!' : '?'}
              </span>
            </span>
            <span className={`whitespace-nowrap text-left text-xs font-semibold ${check.state === 'pass' ? 'text-emerald-300' : check.state === 'fail' ? 'text-rose-300' : 'text-slate-400'}`}>
              <span className="sr-only">{CHECK_WORD[check.state]}: </span>
              {check.detail}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- risk trend

type TrendMode = 'line' | 'bars' | 'table';
const MODES: ReadonlyArray<{key: TrendMode; label: string}> = [{key: 'line', label: 'Line'}, {key: 'bars', label: 'By severity'}, {key: 'table', label: 'Table'}];

export function TrendPanel({series, filter, onClearFilter, range, unavailable, headingId, badge}: {
  series: ReadonlyArray<SeverityDay>;
  filter: Severity | null;
  onClearFilter: () => void;
  range: number;
  /** Text to show instead of data (loading or failed), or null when the series is real. */
  unavailable: string | null;
  headingId: string;
  badge: ReactNode;
}): React.JSX.Element {
  const [mode, setMode] = useState<TrendMode>('line');
  const keys = useMemo(() => (filter ? [filter] : TREND_KEYS), [filter]);
  const sum = useMemo(() => series.reduce((total, day) => total + keys.reduce((s, key) => s + count(day[key]), 0), 0), [series, keys]);
  const empty = unavailable ?? (sum === 0 ? (filter ? `No ${SEVERITY[filter].label.toLowerCase()} alerts in this period` : 'No alerts in this period') : null);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h2 id={headingId} className="text-sm font-bold">Risk Trend <span className="ml-1 text-[11px] font-normal text-slate-400">alerts per day</span></h2>
        <div className="flex items-center gap-1.5">
          {filter ? (
            <button type="button" onClick={onClearFilter} title="Show all severities" className="inline-flex items-center gap-1 rounded-full border border-slate-500/40 bg-white/5 px-2 py-0.5 text-[10px]! font-semibold! text-slate-200 hover:bg-white/10">
              <span aria-hidden="true" className="h-0.5 w-2.5 rounded-full" style={{backgroundColor: SEVERITY[filter].color}} />
              {SEVERITY[filter].label} only
              <X aria-hidden="true" className="h-3 w-3" />
              <span className="sr-only">(clear filter)</span>
            </button>
          ) : badge}
          <div role="group" aria-label="Trend view" className="inline-flex rounded-md border border-[#1b3b59] p-px">
            {MODES.map(option => (
              <button
                key={option.key}
                type="button"
                aria-pressed={mode === option.key}
                onClick={() => setMode(option.key)}
                className={`rounded px-1.5 py-px text-[10px]! font-semibold! ${mode === option.key ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {mode === 'table' ? (
        <TrendTable series={series} keys={keys} filter={filter} empty={empty} />
      ) : (
        <TrendPlot series={series} keys={keys} filter={filter} mode={mode} empty={empty} range={range} />
      )}
    </>
  );
}

function TrendTable({series, keys, filter, empty}: {series: ReadonlyArray<SeverityDay>; keys: ReadonlyArray<Severity>; filter: Severity | null; empty: string | null}): React.JSX.Element {
  if (series.length === 0) return <p className="mt-1 grid h-[90px] place-items-center text-xs text-slate-400">{empty ?? 'No alert data'}</p>;
  return (
    <div className="mt-1 h-[90px] overflow-y-auto rounded-md border border-[#1b3b59]">
      <table className="w-full text-[10px] tabular-nums">
        <thead className="sticky top-0 bg-[#0b2138] text-slate-400">
          <tr>
            <th scope="col" className="px-1.5 py-0.5 text-left font-semibold">Day</th>
            {keys.map(key => <th key={key} scope="col" className="px-1.5 py-0.5 text-right font-semibold">{SEVERITY[key].label}</th>)}
            {filter ? null : <th scope="col" className="px-1.5 py-0.5 text-right font-semibold text-slate-200">Total</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5 text-slate-300">
          {[...series].reverse().map(day => (
            <tr key={day.day} className="hover:bg-white/5">
              <th scope="row" className="px-1.5 py-0.5 text-left font-normal">{formatDay(day.day)}</th>
              {keys.map(key => <td key={key} className="px-1.5 py-0.5 text-right">{count(day[key])}</td>)}
              {filter ? null : <td className="px-1.5 py-0.5 text-right font-semibold text-white">{keys.reduce((s, key) => s + count(day[key]), 0)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TrendPlot({series, keys, filter, mode, empty, range}: {
  series: ReadonlyArray<SeverityDay>;
  keys: ReadonlyArray<Severity>;
  filter: Severity | null;
  mode: 'line' | 'bars';
  empty: string | null;
  range: number;
}): React.JSX.Element {
  // Drawn at the card's real pixel width (measured), so the line spans the whole card instead of a fixed 300-wide box
  // letterboxed in the middle; text and strokes stay at true pixel sizes whatever the card's width.
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const measure = () => { const next = Math.round(box.clientWidth); if (next > 0) setWidth(next); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const height = 76;
  const left = 26;
  const plotWidth = width - left - 4;
  const pad = 3;
  const gradientId = `trend-fill-${useId().replace(/:/g, '')}`;
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [announce, setAnnounce] = useState(false);

  const values = useMemo(() => series.map(day => keys.reduce((sum, key) => sum + count(day[key]), 0)), [series, keys]);
  const geometry = chartGeometry(values, plotWidth, height, pad);
  const n = values.length;
  const color = filter ? SEVERITY[filter].color : TOTAL_COLOR;
  const interactive = n > 0 && empty === null;

  // A new range, refresh or filter is a different series: forget the pinned day.
  useEffect(() => { setHover(null); setPinned(null); }, [series, keys]);

  const step = n > 1 ? (plotWidth - pad * 2) / (n - 1) : 0;
  const band = n > 0 ? (plotWidth - pad * 2) / n : 0;
  const xOf = (index: number): number => (mode === 'bars' ? pad + band * (index + 0.5) : n > 1 ? pad + index * step : plotWidth / 2);
  const yOf = (value: number): number => pad + (height - pad * 2) * (1 - value / geometry.max);
  const indexAt = (x: number): number => {
    const raw = mode === 'bars' ? Math.floor((x - pad) / (band || 1)) : n > 1 ? Math.round((x - pad) / step) : 0;
    return Math.min(n - 1, Math.max(0, raw));
  };

  const pointerIndex = (event: {clientX: number}): number | null => {
    const svg = svgRef.current;
    if (!svg || n === 0) return null;
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * width - left;
    return indexAt(x);
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const current = hover ?? pinned ?? n - 1;
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = Math.max(0, current - 1);
    else if (event.key === 'ArrowRight') next = Math.min(n - 1, current + 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = n - 1;
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setPinned(pinned === current ? null : current);
      return;
    } else if (event.key === 'Escape') {
      setPinned(null);
      setHover(null);
      return;
    }
    if (next !== null) {
      event.preventDefault();
      setAnnounce(true);
      setHover(next);
    }
  };

  const shown = interactive ? hover ?? pinned : null;
  const ticks = [geometry.max, geometry.max / 2, 0];
  const labelAt = (index: number) => (series[index] ? formatDay(series[index].day) : '');
  // As many evenly spaced date labels as fit (about one per 72px), always including the first and last day.
  const labelIndexes = useMemo(() => {
    if (n === 0) return [];
    if (n === 1) return [0];
    const slots = Math.max(2, Math.min(n, Math.floor(plotWidth / 72) + 1));
    return Array.from(new Set(Array.from({length: slots}, (_, i) => Math.round((i * (n - 1)) / (slots - 1)))));
  }, [n, plotWidth]);
  const summary = n === 0 ? 'No alert data' : `Alerts per day over the last ${range} days${filter ? ` (${SEVERITY[filter].label} only)` : ''}: ${values.join(', ')}. Use the arrow keys to read each day; Enter pins a day.`;
  const shownX = shown !== null ? left + xOf(shown) : 0;
  const shownPercent = (shownX / width) * 100;
  const shownDay = shown !== null ? series[shown] : null;
  const previous = shown !== null && shown > 0 ? values[shown - 1] : null;
  const delta = shown !== null && previous !== null ? values[shown] - previous : null;
  const readout = shownDay ? `${formatDay(shownDay.day)}: ${keys.map(key => `${SEVERITY[key].label} ${count(shownDay[key])}`).join(', ')}${filter ? '' : `, total ${values[shown as number]}`}` : '';

  return (
    <div ref={boxRef} className="relative mt-1">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height + 14}`}
        role="img"
        aria-label={summary}
        tabIndex={interactive ? 0 : -1}
        className={`h-[90px] w-full touch-none rounded outline-none focus-visible:ring-1 focus-visible:ring-violet-400 ${interactive ? 'cursor-crosshair' : ''}`}
        onPointerMove={interactive ? event => { setAnnounce(false); setHover(pointerIndex(event)); } : undefined}
        onPointerLeave={interactive ? () => setHover(null) : undefined}
        onClick={interactive ? event => { const index = pointerIndex(event); if (index !== null) setPinned(pinned === index ? null : index); } : undefined}
        onKeyDown={onKeyDown}
        onBlur={() => { setHover(null); setAnnounce(false); }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".5" />
            <stop offset="1" stopColor={color} stopOpacity=".03" />
          </linearGradient>
        </defs>
        {ticks.map((tick, index) => {
          const y = yOf(tick);
          return (
            <g key={index}>
              <line x1={left} x2={width} y1={y} y2={y} stroke={GRID} strokeWidth="0.6" />
              <text x={left - 5} y={y + 3.5} textAnchor="end" fontSize="10" fill={AXIS_TEXT}>{Number.isInteger(tick) ? tick : tick.toFixed(1)}</text>
            </g>
          );
        })}
        <g transform={`translate(${left} 0)`}>
          {mode === 'line' ? (
            <>
              {geometry.area ? <path d={geometry.area} fill={`url(#${gradientId})`} className="motion-safe:transition-opacity" opacity={shown !== null ? 0.7 : 1} /> : null}
              {geometry.line ? <path d={geometry.line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /> : null}
              {n > 0 && n <= 16 ? geometry.points.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="2.6" fill={color} opacity={shown !== null && shown !== index ? 0.5 : 1} />) : null}
            </>
          ) : (
            series.map((day, index) => {
              const barWidth = Math.min(band * 0.68, 22);
              const x = xOf(index) - barWidth / 2;
              let total = 0;
              const dim = shown !== null && shown !== index;
              return (
                <g key={day.day} opacity={dim ? 0.4 : 1} className="motion-safe:transition-opacity">
                  {keys.map(key => {
                    const value = count(day[key]);
                    if (value <= 0) return null;
                    const y0 = yOf(total);
                    const y1 = yOf(total + value);
                    const rect = <rect key={key} x={x} y={y1} width={barWidth} height={Math.max(y0 - y1 - (total > 0 ? 0.8 : 0), 0.6)} rx="0.8" fill={SEVERITY[key].color} />;
                    total += value;
                    return rect;
                  })}
                </g>
              );
            })
          )}
          {shown !== null ? (
            <g pointerEvents="none">
              <line x1={xOf(shown)} x2={xOf(shown)} y1={pad} y2={height - pad} stroke="#e2e8f0" strokeOpacity=".55" strokeWidth="0.8" strokeDasharray={pinned === shown ? undefined : '2 2'} />
              {mode === 'line' ? <circle cx={xOf(shown)} cy={yOf(values[shown])} r="3.6" fill={color} stroke={SURFACE} strokeWidth="1.6" /> : null}
            </g>
          ) : null}
        </g>
        {n > 0 ? (
          <g fontSize="10" fill={AXIS_TEXT}>
            {labelIndexes.map((index, position) => (
              <text
                key={index}
                x={left + xOf(index)}
                y={height + 11}
                textAnchor={mode === 'bars' || labelIndexes.length === 1 ? 'middle' : position === 0 ? 'start' : position === labelIndexes.length - 1 ? 'end' : 'middle'}>
                {labelAt(index)}
              </text>
            ))}
          </g>
        ) : null}
      </svg>

      {shownDay ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 z-20 min-w-[128px] rounded-lg border border-[#244a6e] bg-[#0b2138]/95 px-2 py-1.5 text-[11px] shadow-xl backdrop-blur-sm"
          style={{left: `${shownPercent}%`, transform: shownPercent < 55 ? 'translateX(10px)' : 'translateX(calc(-100% - 10px))'}}>
          <p className="mb-0.5 flex items-center gap-1 text-[10px] text-slate-400">
            {formatDay(shownDay.day)}
            {pinned === shown ? <Pin className="h-2.5 w-2.5" /> : null}
          </p>
          {keys.map(key => (
            <p key={key} className="flex items-center gap-1.5">
              <span className="h-0.5 w-2.5 shrink-0 rounded-full" style={{backgroundColor: SEVERITY[key].color}} />
              <span className="text-slate-400">{SEVERITY[key].label}</span>
              <strong className="ml-auto pl-2 tabular-nums text-white">{count(shownDay[key])}</strong>
            </p>
          ))}
          {filter ? null : (
            <p className="mt-0.5 flex items-center gap-1.5 border-t border-white/10 pt-0.5">
              <span className="text-slate-300">Total</span>
              <strong className="ml-auto pl-2 tabular-nums text-white">{values[shown as number]}</strong>
            </p>
          )}
          {delta !== null ? (
            <p className={`mt-0.5 text-[10px] ${delta > 0 ? 'text-rose-300' : delta < 0 ? 'text-emerald-300' : 'text-slate-400'}`}>
              {delta > 0 ? `↑ ${delta}` : delta < 0 ? `↓ ${Math.abs(delta)}` : 'No change'} vs previous day
            </p>
          ) : null}
        </div>
      ) : null}
      <p aria-live="polite" className="sr-only">{announce ? readout : ''}</p>
      {empty ? <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-xs text-slate-400">{empty}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------- severity distribution

export function SeverityPanel({total, items, available, filter, onFilter}: {
  total: number;
  items: ReadonlyArray<{key: Severity; label: string; color: string; count: number; percent: number}>;
  available: boolean;
  filter: Severity | null;
  onFilter: (severity: Severity | null) => void;
}): React.JSX.Element {
  const [hover, setHover] = useState<Severity | null>(null);
  const drawn = useDrawn();
  const radius = 43;
  const circumference = 2 * Math.PI * radius;
  const arcs = donutArcs(items.map(item => ({key: item.key, color: item.color, count: item.count})), radius);
  const focusKey = hover ?? filter;
  const focus = focusKey ? items.find(item => item.key === focusKey) ?? null : null;
  const toggle = (key: Severity) => onFilter(filter === key ? null : key);
  const label = available ? `${total} events: ${items.map(item => `${item.label} ${item.count}`).join(', ')}` : 'Event data is unavailable';

  return (
    <div className="mt-1 flex items-center gap-3">
      <div className="relative h-[104px] w-[104px] shrink-0">
        <svg viewBox="0 0 120 120" role="img" aria-label={label} className="h-full w-full -rotate-90 overflow-visible">
          <circle cx="60" cy="60" r={radius} fill="none" stroke={TRACK} strokeWidth="12" />
          {arcs.map(arc => {
            const on = focusKey === arc.key;
            return (
              <circle
                key={arc.key}
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke={arc.color}
                strokeWidth={on ? 16 : 12}
                strokeDasharray={`${drawn ? arc.length : 0} ${circumference}`}
                strokeDashoffset={-arc.offset}
                opacity={focusKey && !on ? 0.3 : 1}
                className="cursor-pointer motion-safe:transition-[stroke-dasharray,stroke-width,opacity] motion-safe:duration-500 motion-safe:ease-out"
                onPointerEnter={() => setHover(arc.key as Severity)}
                onPointerLeave={() => setHover(null)}
                onClick={() => toggle(arc.key as Severity)}
              />
            );
          })}
        </svg>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          {focus && available ? (
            <>
              <span className={`${centreSize(centreFigure(focus.count))} font-bold leading-none tabular-nums`}>{centreFigure(focus.count)}</span>
              <span className="mt-0.5 text-[10px] font-semibold text-slate-200">{focus.label}</span>
              <span className="text-[10px] text-slate-400">{focus.percent}%</span>
            </>
          ) : (
            <>
              <span className={`${centreSize(available ? centreFigure(total) : '—')} font-bold leading-none tabular-nums`} title={available ? total.toLocaleString('en-US') : undefined}>{available ? centreFigure(total) : '—'}</span>
              <span className="mt-0.5 text-[10px] text-slate-300">Events</span>
            </>
          )}
        </div>
      </div>
      <ul className="w-full min-w-0 max-w-[13rem] flex-1 space-y-px text-xs">
        {items.map(item => {
          const selected = filter === item.key;
          return (
            <li key={item.key}>
              <button
                type="button"
                aria-pressed={selected}
                disabled={!available || item.count === 0}
                title={selected ? 'Show all severities' : `Show only ${item.label.toLowerCase()} alerts in the trend and recent events`}
                onClick={() => toggle(item.key)}
                onPointerEnter={() => setHover(item.key)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(item.key)}
                onBlur={() => setHover(null)}
                className={`grid w-full grid-cols-[1fr_2.25rem_2.25rem] items-center gap-x-1.5 rounded-md px-1.5 py-px text-left text-xs! font-normal! transition-colors disabled:cursor-default disabled:opacity-60 ${selected ? 'bg-white/10 ring-1 ring-white/20' : focusKey === item.key ? 'bg-white/[.06]' : 'enabled:hover:bg-white/[.06]'}`}>
                <span className="flex items-center justify-end gap-1.5 text-right text-slate-200">
                  {item.label}
                  <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{backgroundColor: item.color}} />
                </span>
                <span className="text-right font-semibold tabular-nums text-slate-100">{available ? item.count.toLocaleString('en-US') : '—'}</span>
                <span className="text-right tabular-nums text-slate-400">{available ? `${item.percent}%` : ''}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- KPI tile charts

/** Width of an element in CSS pixels, kept current as the layout changes. */
function useMeasuredWidth<T extends HTMLElement>(fallback: number): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => { const next = Math.round(element.clientWidth); if (next > 0) setWidth(next); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * A tile-sized live chart: a line (with a soft area) or daily bars. Hover or arrow keys read each day; the tooltip leads with the
 * value. The latest point is marked, because the tile's headline number is "now".
 */
export function KpiSpark({points, kind, color, format, caption}: {
  points: ReadonlyArray<{label: string; value: number}>;
  kind: 'line' | 'bars';
  color: string;
  format: (value: number) => string;
  caption: string;
}): React.JSX.Element {
  const [boxRef, width] = useMeasuredWidth<HTMLDivElement>(120);
  const svgRef = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const gradientId = `kpi-spark-${useId().replace(/:/g, '')}`;
  const drawn = useDrawn();
  const height = 40;
  const pad = 3;
  const n = points.length;
  const values = points.map(point => point.value);
  const min = kind === 'bars' ? 0 : Math.min(...values);
  const max = Math.max(...values);
  // Lines use the data's own range so a slow climb is still visible; a flat series sits mid-height. Bars always start at zero.
  const span = max - min || 1;
  const yOf = (value: number) => (max === min && kind === 'line' ? height / 2 : pad + (height - pad * 2) * (1 - (value - min) / span));
  const band = n > 0 ? (width - pad * 2) / n : 0;
  const xOf = (index: number) => (kind === 'bars' ? pad + band * (index + 0.5) : n > 1 ? pad + (index * (width - pad * 2)) / (n - 1) : width / 2);
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${xOf(index).toFixed(1)} ${yOf(point.value).toFixed(1)}`).join(' ');
  const area = n > 0 ? `${line} L${xOf(n - 1).toFixed(1)} ${height} L${xOf(0).toFixed(1)} ${height} Z` : '';
  const shown = active;
  const last = n - 1;

  const indexAt = (clientX: number): number => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || n === 0) return 0;
    const x = clientX - rect.left;
    const raw = kind === 'bars' ? Math.floor((x - pad) / (band || 1)) : Math.round(((x - pad) / Math.max(width - pad * 2, 1)) * (n - 1));
    return Math.min(n - 1, Math.max(0, raw));
  };
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (n === 0) return;
    const current = active ?? last;
    if (event.key === 'ArrowLeft') { event.preventDefault(); setActive(Math.max(0, current - 1)); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); setActive(Math.min(last, current + 1)); }
    else if (event.key === 'Home') { event.preventDefault(); setActive(0); }
    else if (event.key === 'End') { event.preventDefault(); setActive(last); }
    else if (event.key === 'Escape') setActive(null);
  };

  const tipLeft = shown !== null ? xOf(shown) : 0;
  const first = points[0];
  const change = n > 1 ? values[last] - values[0] : 0;
  const label = n === 0 ? `${caption}: no data` : `${caption}. From ${format(first.value)} on ${first.label} to ${format(values[last])} on ${points[last].label}. Use the arrow keys to read each day.`;

  return (
    <div ref={boxRef} className="relative h-10 w-full min-w-0">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={label}
        tabIndex={n > 0 ? 0 : -1}
        className="h-10 w-full touch-none overflow-visible rounded outline-none focus-visible:ring-1 focus-visible:ring-violet-400"
        onPointerMove={n > 0 ? event => setActive(indexAt(event.clientX)) : undefined}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".35" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
          <clipPath id={`${gradientId}-reveal`}>
            <rect x="0" y="-4" height={height + 8} width={drawn ? width : 0} className="motion-safe:transition-[width] motion-safe:duration-700 motion-safe:ease-out" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${gradientId}-reveal)`}>
          {kind === 'line' ? (
            <>
              {area ? <path d={area} fill={`url(#${gradientId})`} /> : null}
              {line ? <path d={line} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" /> : null}
            </>
          ) : (
            points.map((point, index) => {
              const barWidth = Math.max(Math.min(band - 1.5, 10), 1);
              const y = yOf(point.value);
              return (
                <rect
                  key={index}
                  x={xOf(index) - barWidth / 2}
                  y={point.value > 0 ? y : height - pad - 1}
                  width={barWidth}
                  height={point.value > 0 ? Math.max(height - pad - y, 1.5) : 1}
                  rx="1"
                  fill={color}
                  opacity={point.value > 0 ? (shown !== null && shown !== index ? 0.4 : 0.9) : 0.25}
                />
              );
            })
          )}
        </g>
        {n > 0 && kind === 'line' ? <circle cx={xOf(last)} cy={yOf(values[last])} r="2.6" fill={color} stroke={SURFACE} strokeWidth="1.2" /> : null}
        {shown !== null ? (
          <g pointerEvents="none">
            <line x1={xOf(shown)} x2={xOf(shown)} y1="0" y2={height} stroke="#e2e8f0" strokeOpacity=".45" strokeWidth="1" strokeDasharray="2 2" />
            {kind === 'line' ? <circle cx={xOf(shown)} cy={yOf(values[shown])} r="3.2" fill={color} stroke={SURFACE} strokeWidth="1.4" /> : null}
          </g>
        ) : null}
      </svg>
      {shown !== null ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-full z-30 mb-1 whitespace-nowrap rounded-md border border-[#244a6e] bg-[#0b2138]/95 px-2 py-1 text-[11px] shadow-xl backdrop-blur-sm"
          style={{left: tipLeft, transform: tipLeft > width * 0.6 ? 'translateX(-100%)' : tipLeft < width * 0.4 ? 'none' : 'translateX(-50%)'}}>
          <strong className="tabular-nums text-white">{format(values[shown])}</strong>
          <span className="ml-1.5 text-slate-400">{points[shown].label}</span>
        </div>
      ) : n > 1 ? (
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-0.5 right-0 text-[9px] font-semibold tabular-nums text-slate-400">
          {change === 0 ? 'flat' : `${change > 0 ? '+' : '−'}${format(Math.abs(change))}`}
        </span>
      ) : null}
      <p aria-live="polite" className="sr-only">{shown !== null ? `${points[shown].label}: ${format(values[shown])}` : ''}</p>
    </div>
  );
}

/** A live meter with one segment per item (lit = on); past 24 items it becomes a two-part proportion bar. */
export function KpiMeter({segments, onLabel, offLabel, caption}: {segments: ReadonlyArray<{label: string; on: boolean}>; onLabel: string; offLabel: string; caption: string}): React.JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  const drawn = useDrawn();
  const on = segments.filter(segment => segment.on).length;
  const percent = segments.length > 0 ? Math.round((on / segments.length) * 100) : 0;
  const individual = segments.length <= 24;
  const focus = active !== null ? segments[active] : null;
  return (
    <div className="relative flex h-10 w-full min-w-0 flex-col justify-center gap-1" role="img" aria-label={`${caption} (${percent}%).`}>
      <div className="flex h-2.5 w-full gap-0.5" onPointerLeave={() => setActive(null)}>
        {individual ? (
          segments.map((segment, index) => (
            <span
              key={index}
              onPointerEnter={() => setActive(index)}
              className={`h-full flex-1 rounded-sm motion-safe:transition-[opacity,transform] motion-safe:duration-500 ${segment.on ? 'bg-emerald-400' : 'bg-amber-400/70'} ${active !== null && active !== index ? 'opacity-40' : ''} ${active === index ? 'scale-y-125' : ''}`}
              style={{opacity: drawn ? undefined : 0, transitionDelay: drawn ? `${index * 40}ms` : '0ms'}}
            />
          ))
        ) : (
          <>
            <span className="h-full rounded-l-sm bg-emerald-400 motion-safe:transition-[width] motion-safe:duration-700" style={{width: drawn ? `${percent}%` : '0%'}} />
            <span className="h-full flex-1 rounded-r-sm bg-amber-400/70" />
          </>
        )}
      </div>
      <p className="flex items-center justify-between gap-2 text-[10px] leading-none text-slate-400">
        {focus ? (
          <span className="truncate"><strong className={focus.on ? 'text-emerald-300' : 'text-amber-300'}>{focus.on ? onLabel : offLabel}</strong> · {focus.label}</span>
        ) : (
          <>
            <span className="flex items-center gap-1"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />{onLabel} {on}</span>
            <span className="flex items-center gap-1"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-400/70" />{offLabel} {segments.length - on}</span>
          </>
        )}
      </p>
    </div>
  );
}
