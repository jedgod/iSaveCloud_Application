'use client';

/**
 * The live chart strip along the bottom of each Staff Management summary tile.
 *  - split:  one bar divided into parts (roles, invite status); widths follow the counts.
 *  - bars:   small columns, one per category (activity recency, team sizes).
 *  - people: one segment per staff account, lit when the condition holds (suspended, MFA on).
 * Hover, or focus the strip and use the arrow keys, to read a part; the caption line under the marks says what it is.
 */
import {useEffect, useState} from 'react';
import type {KeyboardEvent} from 'react';
import type {StatChart} from './staff-data';

function useDrawn(): boolean {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return drawn;
}

const plural = (value: number, unit: [string, string]) => `${value.toLocaleString('en-US')} ${value === 1 ? unit[0] : unit[1]}`;

export default function StatTileChart({chart, label}: {chart: StatChart; label: string}): React.JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  const drawn = useDrawn();

  const count = chart.kind === 'people' ? chart.people.length : chart.parts.length;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (count === 0) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); setActive(value => (value === null ? 0 : (value + 1) % count)); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); setActive(value => (value === null ? count - 1 : (value - 1 + count) % count)); }
    else if (event.key === 'Escape') setActive(null);
  };

  let marks: React.ReactNode;
  let caption: React.ReactNode;
  let summary: string;

  if (chart.kind === 'people') {
    const lit = chart.people.filter(person => person.on).length;
    const focus = active !== null ? chart.people[active] : null;
    summary = `${label}: ${lit} ${chart.on.label.toLowerCase()}, ${chart.people.length - lit} ${chart.off.label.toLowerCase()}.`;
    const individual = chart.people.length <= 30;
    marks = chart.people.length === 0 ? (
      <span className="h-2 w-full rounded-sm bg-slate-700/50" />
    ) : individual ? (
      chart.people.map((person, index) => (
        <span
          key={index}
          onPointerEnter={() => setActive(index)}
          className={`h-2 min-w-[3px] flex-1 rounded-sm motion-safe:transition-[opacity,transform] motion-safe:duration-500 ${active !== null && active !== index ? 'opacity-35' : ''} ${active === index ? 'scale-y-150' : ''}`}
          style={{backgroundColor: person.on ? chart.on.color : chart.off.color, opacity: drawn ? undefined : 0, transitionDelay: drawn ? `${index * 35}ms` : '0ms'}}
        />
      ))
    ) : (
      <>
        <span className="h-2 rounded-l-sm motion-safe:transition-[width] motion-safe:duration-700" style={{width: drawn ? `${(lit / chart.people.length) * 100}%` : '0%', backgroundColor: chart.on.color}} />
        <span className="h-2 flex-1 rounded-r-sm" style={{backgroundColor: chart.off.color}} />
      </>
    );
    caption = focus ? (
      <span className="truncate"><strong style={{color: focus.on ? chart.on.color : chart.off.color}}>{focus.on ? chart.on.label : chart.off.label}</strong> · {focus.label}</span>
    ) : chart.people.length === 0 ? (
      <span>No staff accounts</span>
    ) : (
      <>
        <Key color={chart.on.color} text={`${chart.on.label} ${lit}`} />
        <Key color={chart.off.color} text={`${chart.off.label} ${chart.people.length - lit}`} />
      </>
    );
  } else {
    const total = chart.parts.reduce((sum, part) => sum + part.value, 0);
    const focus = active !== null ? chart.parts[active] : null;
    summary = `${label}, ${chart.caption.toLowerCase()}: ${chart.parts.map(part => `${part.label} ${part.value}`).join(', ')}.`;
    const percent = (value: number) => (total > 0 ? Math.round((value / total) * 100) : 0);

    if (chart.kind === 'split') {
      const visible = chart.parts.map((part, index) => ({part, index})).filter(item => item.part.value > 0);
      marks = total === 0 ? (
        <span className="h-2 w-full rounded-sm bg-slate-700/50" />
      ) : (
        visible.map(({part, index}) => (
          <span
            key={part.key}
            onPointerEnter={() => setActive(index)}
            className={`h-2 rounded-sm motion-safe:transition-[width,opacity,transform] motion-safe:duration-700 motion-safe:ease-out ${active !== null && active !== index ? 'opacity-35' : ''} ${active === index ? 'scale-y-150' : ''}`}
            style={{width: drawn ? `${(part.value / total) * 100}%` : '0%', backgroundColor: part.color}}
          />
        ))
      );
    } else {
      const max = Math.max(1, ...chart.parts.map(part => part.value));
      marks = (
        <span className="flex h-full w-full items-end gap-[3px]">
          {chart.parts.map((part, index) => (
            <span key={part.key} onPointerEnter={() => setActive(index)} className="flex h-full min-w-[4px] flex-1 items-end">
              <span
                className={`w-full rounded-t-[2px] motion-safe:transition-[height,opacity] motion-safe:duration-700 motion-safe:ease-out ${active !== null && active !== index ? 'opacity-35' : ''}`}
                style={{height: drawn ? (part.value > 0 ? `${Math.max((part.value / max) * 100, 12)}%` : '2px') : '0%', backgroundColor: part.value > 0 ? part.color : '#334155'}}
              />
            </span>
          ))}
        </span>
      );
    }

    caption = focus ? (
      <span className="flex min-w-0 items-center gap-1">
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full" style={{backgroundColor: focus.color}} />
        <span className="truncate">{focus.label}</span>
        <strong className="ml-auto shrink-0 pl-1 tabular-nums text-white">{focus.value.toLocaleString('en-US')}</strong>
        {total > 0 ? <span className="shrink-0 tabular-nums">({percent(focus.value)}%)</span> : null}
      </span>
    ) : total === 0 ? (
      <span>{chart.caption}: none yet</span>
    ) : (
      <span className="flex w-full items-center justify-between gap-2">
        <span className="truncate">{chart.caption}</span>
        <span className="shrink-0 tabular-nums">{plural(total, chart.unit)}</span>
      </span>
    );
  }

  return (
    <div
      role="img"
      aria-label={`${summary} Use the arrow keys to read each part.`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      onPointerLeave={() => setActive(null)}
      className="mt-auto w-full rounded pt-1.5 outline-none focus-visible:ring-1 focus-visible:ring-violet-400">
      <div className="flex h-5 w-full items-end gap-0.5">{marks}</div>
      <p className="mt-1 flex h-3 items-center gap-2 text-[10px] leading-none text-slate-400">{caption}</p>
      <span aria-live="polite" className="sr-only">
        {active !== null
          ? chart.kind === 'people'
            ? `${chart.people[active]?.label}: ${chart.people[active]?.on ? chart.on.label : chart.off.label}`
            : `${chart.parts[active]?.label}: ${chart.parts[active]?.value}`
          : ''}
      </span>
    </div>
  );
}

function Key({color, text}: {color: string; text: string}): React.JSX.Element {
  return (
    <span className="flex items-center gap-1 whitespace-nowrap">
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{backgroundColor: color}} />
      {text}
    </span>
  );
}
